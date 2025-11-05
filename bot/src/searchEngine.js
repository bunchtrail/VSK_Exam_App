const {
  normalizeForSearch,
  removeStopwords,
  charNGrams,
  levenshteinDistance,
} = require('./textUtils');

/**
 * Быстрый и точный поиск:
 * - кандидаты по символьным 2/3-граммам + токенам;
 * - ранжирование BM25 с полевыми бустами;
 * - сильные подстрочные бусты по ключевым полям (prompt/answers/options/topic/explanation).
 */
function buildSearchEngine(questions, opts = {}) {
  const cfg = {
    limitDefault: 3,
    ngram: 3,
    maxCandidates: 400,
    bm25: { k1: 1.2, b: 0.75 },
    fieldBoosts: {
      prompt: 5,
      answers: 4,
      options: 3,
      topic: 2,
      explanation: 1,
    },
    ...opts,
  };

  const documents = questions.map((question, index) => prepareDocument(question, index));
  const N = documents.length;

  // Индексы
  const tokenIndex = new Map(); // token -> Set(docId)
  const df = new Map(); // token -> document frequency
  const gramIndex = new Map(); // n-gram -> Set(docId)

  let totalTokenCount = 0;

  for (const doc of documents) {
    totalTokenCount += doc.tokenCount;

    for (const token of doc.tokenSet) {
      if (!tokenIndex.has(token)) tokenIndex.set(token, new Set());
      tokenIndex.get(token).add(doc.index);
    }

    for (const gram of doc.charGrams) {
      if (!gramIndex.has(gram)) gramIndex.set(gram, new Set());
      gramIndex.get(gram).add(doc.index);
    }
  }

  for (const [token, set] of tokenIndex) {
    df.set(token, set.size);
  }
  const avgdl = N ? totalTokenCount / N : 0;

  function search(rawQuery, limit = cfg.limitDefault) {
    const q = normalizeForSearch(rawQuery);
    if (!q) return [];

    const qTokens = removeStopwords(q.split(' ').filter((word) => word.length > 1));
    const n = q.length <= 4 ? 2 : cfg.ngram;
    const qGramsArr = charNGrams(q, n);
    const qGrams = new Set(qGramsArr);

    // 1) Сбор кандидатов
    const candidateSet = new Set();

    for (const token of qTokens) {
      const set = tokenIndex.get(token);
      if (set) set.forEach((id) => candidateSet.add(id));
    }
    for (const gram of qGrams) {
      const set = gramIndex.get(gram);
      if (set) set.forEach((id) => candidateSet.add(id));
    }

    if (candidateSet.size === 0) {
      // Полный перебор — безопасный запасной вариант на малых данных
      documents.forEach((doc) => candidateSet.add(doc.index));
    }

    let candidates = Array.from(candidateSet);

    // Если кандидатов слишком много, сузим по пересечению n-грамм (быстро и надёжно)
    if (candidates.length > cfg.maxCandidates) {
      candidates = candidates
        .map((id) => {
          const intersection = countCharGramIntersection(qGrams, documents[id].charGrams);
          return { id, intersection };
        })
        .sort((a, b) => b.intersection - a.intersection)
        .slice(0, cfg.maxCandidates)
        .map((candidate) => candidate.id);
    }

    // 2) Ранжирование
    const scored = [];
    for (const id of candidates) {
      const doc = documents[id];
      const score = scoreDocument(doc, q, qTokens, qGrams, {
        N,
        df,
        avgdl,
        cfg,
      });
      if (score > 0) scored.push({ question: doc.question, score });
    }
    scored.sort((a, b) => b.score - a.score);

    return scored.slice(0, limit);
  }

  return { search };
}

/* ---------- Вспомогательные ---------- */

function prepareDocument(question, index) {
  const fields = {
    prompt: normalizeForSearch(question.prompt || ''),
    topic: normalizeForSearch(question.topic || ''),
    options: normalizeForSearch((question.options || []).map((opt) => opt.text).join(' ')),
    answers: normalizeForSearch(question.answerSummary || ''),
    explanation: normalizeForSearch(question.explanation || ''),
  };

  const searchField = [
    fields.prompt,
    fields.topic,
    fields.options,
    fields.answers,
    fields.explanation,
  ]
    .filter(Boolean)
    .join(' ');

  const words = searchField.split(' ').filter((word) => word.length > 1);
  const tokens = removeStopwords(words);
  const tokenFreq = new Map();
  for (const token of tokens) {
    tokenFreq.set(token, (tokenFreq.get(token) || 0) + 1);
  }

  const charGrams = new Set(charNGrams(searchField, 3));
  // Для коротких запросов полезны и биграммы
  charNGrams(searchField, 2).forEach((gram) => charGrams.add(gram));

  return {
    index,
    question: { ...question, answerNormalized: fields.answers },
    fields,
    searchField,
    tokenFreq,
    tokenSet: new Set(tokenFreq.keys()),
    tokenCount: tokens.length,
    charGrams,
  };
}

function scoreDocument(doc, q, qTokens, qGrams, ctx) {
  const { N, df, avgdl, cfg } = ctx;
  let score = 0;

  // 1) Подстрочные бусты — сильный приоритет прямого вхождения
  if (doc.fields.prompt.includes(q)) score += 120 + Math.min(q.length, 60);
  if (doc.fields.answers.includes(q)) score += 90;
  if (doc.fields.options.includes(q)) score += 70;
  if (doc.fields.topic.includes(q)) score += 50;
  if (doc.fields.explanation.includes(q)) score += 40;

  // 2) BM25 по токенам
  score +=
    bm25Score(doc, qTokens, { N, df, avgdl, k1: cfg.bm25.k1, b: cfg.bm25.b }) * 10;

  // 3) n‑граммная схожесть (Джаккар) — даёт устойчивость к «обрезкам» и опечаткам
  const intersection = countCharGramIntersection(qGrams, doc.charGrams);
  const union = qGrams.size + doc.charGrams.size - intersection;
  if (union > 0) {
    const jaccard = intersection / union;
    score += jaccard * 60; // вес подобран так, чтобы не перебить точные совпадения
  }

  // 4) Лёгкая поддержка опечаток по токенам (до 2 правок)
  for (const token of qTokens) {
    if (doc.tokenSet.has(token)) continue;
    const best = findClosestDistance(token, doc.tokenSet);
    if (best <= 2) score += 4 - best; // +3 за 1 ошибку, +2 за 2 ошибки
  }

  // 5) Тонкая развязка при равенстве: меньше вариантов ответа — немного лучше
  if (doc.question.answers.length === 1) score += 2;
  const weight = Number.isFinite(doc.question.weight)
    ? Math.max(0, Math.min(10, doc.question.weight))
    : 0;
  score += weight;

  return score;
}

function bm25Score(doc, qTokens, { N, df, avgdl, k1, b }) {
  let total = 0;
  for (const token of qTokens) {
    const dfToken = df.get(token) || 0;
    if (!dfToken) continue;
    const idf = Math.log(1 + (N - dfToken + 0.5) / (dfToken + 0.5));
    const tf = doc.tokenFreq.get(token) || 0;
    const denominator = tf + k1 * (1 - b + b * (doc.tokenCount / (avgdl || 1)));
    total += idf * ((tf * (k1 + 1)) / (denominator || 1));
  }
  return total;
}

function countCharGramIntersection(aSet, bSet) {
  let count = 0;
  for (const gram of aSet) {
    if (bSet.has(gram)) count += 1;
  }
  return count;
}

function findClosestDistance(token, tokenSet) {
  let min = Infinity;
  for (const cand of tokenSet) {
    const distance = levenshteinDistance(token, cand, 2);
    if (distance < min) {
      min = distance;
      if (min === 0) break;
    }
  }
  return min;
}

module.exports = {
  buildSearchEngine,
};
