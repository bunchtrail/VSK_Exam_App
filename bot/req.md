Коротко: чтобы бот уверенно находил **точный вопрос даже по «обрезанным» кускам текста**, добавьте к текущему токенному поиску:

1. **Символьный n‑граммный индекс (2–3‑граммы)** — он отлично ловит подстроки _внутри_ слова и опечатки.
2. **Ранжирование BM25 с бустами полей** — точнее, чем простые счётчики совпадений.
3. **Нормализацию запроса**: стоп‑слова, «ё→е», унификация дефисов, базовая морфология (опционально).
4. **Фразовые/подстрочные бусты по полям** — сильный приоритет совпадения целой подстроки в `prompt` и ответах.
5. **Двухэтапное извлечение кандидатов**: сначала n‑граммы+токены → затем точное ранжирование BM25.

Ниже — минимальные правки «в лоб», которые дадут заметный прирост качества и стабильности на «обрывах» слов. Это drop‑in замены ваших файлов с обратной совместимостью.

---

## Что именно улучшает точность на «обрезках»

- **n‑граммы (символьные 2–3‑граммы)**: запрос `"...расыва"` всё ещё найдёт `отбрасывание`, потому что общий набор 3‑грамм пересекается сильно, даже если префиксы не совпадают.
- **BM25 с весами полей**: `prompt` и `answers` получают больший вес, чем `explanation`, чтобы длинные комментарии не «топили» релевантность.
- **Подстрочные бусты по полям**: прямое включение `includes(normalizedQuery)` в `prompt/answers/...` резко поднимает ровно тот вопрос, где встречается целиком ваш фрагмент.
- **Стоп‑слова**: «какой/что/как/из/для/при…» не размывают сигнал.
- **Ограничение кандидатов**: если кандидатов слишком много, оставляем топ по пересечению n‑грамм — быстро и стабильно.

---

## Изменения в коде

### 1) `textUtils.js` — добавим n‑граммы и фильтр стоп‑слов

> **Замена/дополнение** существующего файла: оставляем старые функции как есть, добавляем новые экспортируемые.

```js
// bot/src/textUtils.js
const WHITESPACE_REGEX = /\s+/g;
const PUNCTUATION_REGEX = /[^\p{L}\p{N}\s]/gu;

function normalizeWhitespace(value) {
  return String(value || '')
    .replace(WHITESPACE_REGEX, ' ')
    .trim();
}

function normalizeForSearch(value) {
  return normalizeWhitespace(value)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[‐‑‒–—−]/g, '-') // разные тире/дефисы -> дефис
    .replace(PUNCTUATION_REGEX, ' ')
    .replace(WHITESPACE_REGEX, ' ')
    .trim();
}

function tokenize(value) {
  if (!value) return [];
  const unique = new Set();
  value
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length > 1)
    .forEach((t) => unique.add(t));
  return Array.from(unique);
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function levenshteinDistance(a, b, maxDistance = Infinity) {
  const strA = a || '';
  const strB = b || '';
  if (strA === strB) return 0;
  if (!strA.length || !strB.length) return Math.max(strA.length, strB.length);

  const lenA = strA.length;
  const lenB = strB.length;
  if (Math.abs(lenA - lenB) > maxDistance) return maxDistance + 1;

  let previous = new Array(lenB + 1);
  let current = new Array(lenB + 1);
  for (let j = 0; j <= lenB; j += 1) previous[j] = j;

  for (let i = 1; i <= lenA; i += 1) {
    current[0] = i;
    let smallest = current[0];
    for (let j = 1; j <= lenB; j += 1) {
      const cost = strA[i - 1] === strB[j - 1] ? 0 : 1;
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost
      );
      if (current[j] < smallest) smallest = current[j];
    }
    if (smallest > maxDistance) return maxDistance + 1;
    const temp = previous;
    previous = current;
    current = temp;
  }
  return previous[lenB];
}

/** Базовый список русских стоп-слов (краткий, можно расширять при желании) */
const STOPWORDS_RU = new Set([
  'и',
  'в',
  'во',
  'не',
  'что',
  'он',
  'она',
  'они',
  'оно',
  'как',
  'а',
  'то',
  'это',
  'эти',
  'эта',
  'тот',
  'те',
  'на',
  'я',
  'с',
  'со',
  'но',
  'да',
  'к',
  'ко',
  'у',
  'же',
  'вы',
  'за',
  'бы',
  'по',
  'ее',
  'его',
  'их',
  'мне',
  'меня',
  'мы',
  'нас',
  'вам',
  'вас',
  'тут',
  'там',
  'при',
  'для',
  'без',
  'из',
  'от',
  'до',
  'про',
  'или',
  'ли',
  'ещё',
  'еще',
  'уже',
  'ничего',
  'всё',
  'все',
  'так',
  'такой',
  'такие',
  'какой',
  'какая',
  'какие',
  'какое',
]);

function removeStopwords(tokens) {
  return tokens.filter((t) => t && !STOPWORDS_RU.has(t));
}

/** Генерация символьных n-грамм с маркерами границ */
function charNGrams(value, n = 3) {
  const s = normalizeForSearch(value);
  if (!s) return [];
  const padded = `#${s}#`;
  const grams = new Set();
  for (let i = 0; i <= padded.length - n; i += 1) {
    grams.add(padded.slice(i, i + n));
  }
  return Array.from(grams);
}

module.exports = {
  normalizeWhitespace,
  normalizeForSearch,
  tokenize,
  escapeHtml,
  levenshteinDistance,
  removeStopwords,
  charNGrams,
};
```

---

### 2) `searchEngine.js` — двухэтапный поиск: n‑граммы + BM25 с бустами полей

> **Полная замена** файла. Логика совместима с остальным кодом.

```js
// bot/src/searchEngine.js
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

  const documents = questions.map((q, idx) => prepareDocument(q, idx));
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

    const qTokens = removeStopwords(q.split(' ').filter((w) => w.length > 1));
    const n = q.length <= 4 ? 2 : cfg.ngram;
    const qGramsArr = charNGrams(q, n);
    const qGrams = new Set(qGramsArr);

    // 1) Сбор кандидатов
    const candidateSet = new Set();

    for (const t of qTokens) {
      const set = tokenIndex.get(t);
      if (set) set.forEach((id) => candidateSet.add(id));
    }
    for (const g of qGrams) {
      const set = gramIndex.get(g);
      if (set) set.forEach((id) => candidateSet.add(id));
    }

    if (candidateSet.size === 0) {
      // Полный перебор — безопасный запасной вариант на малых данных
      documents.forEach((d) => candidateSet.add(d.index));
    }

    let candidates = Array.from(candidateSet);

    // Если кандидатов слишком много, сузим по пересечению n-грамм (быстро и надёжно)
    if (candidates.length > cfg.maxCandidates) {
      candidates = candidates
        .map((id) => {
          const inter = countCharGramIntersection(
            qGrams,
            documents[id].charGrams
          );
          return { id, inter };
        })
        .sort((a, b) => b.inter - a.inter)
        .slice(0, cfg.maxCandidates)
        .map((x) => x.id);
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
    options: normalizeForSearch(
      (question.options || []).map((o) => o.text).join(' ')
    ),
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

  const words = searchField.split(' ').filter((w) => w.length > 1);
  const tokens = removeStopwords(words);
  const tokenFreq = new Map();
  for (const t of tokens) tokenFreq.set(t, (tokenFreq.get(t) || 0) + 1);

  const charGrams = new Set(charNGrams(searchField, 3));
  // Для коротких запросов полезны и биграммы
  charNGrams(searchField, 2).forEach((g) => charGrams.add(g));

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
    bm25Score(doc, qTokens, { N, df, avgdl, k1: cfg.bm25.k1, b: cfg.bm25.b }) *
    10;

  // 3) n‑граммная схожесть (Джаккар) — даёт устойчивость к «обрезкам» и опечаткам
  const inter = countCharGramIntersection(qGrams, doc.charGrams);
  const union = qGrams.size + doc.charGrams.size - inter;
  if (union > 0) {
    const j = inter / union;
    score += j * 60; // вес подобран так, чтобы не перебить точные совпадения
  }

  // 4) Лёгкая поддержка опечаток по токенам (до 2 правок)
  for (const t of qTokens) {
    if (doc.tokenSet.has(t)) continue;
    const best = findClosestDistance(t, doc.tokenSet);
    if (best <= 2) score += 4 - best; // +3 за 1 ошибку, +2 за 2 ошибки
  }

  // 5) Тонкая развязка при равенстве: меньше вариантов ответа — немного лучше
  if (doc.question.answers.length === 1) score += 2;
  const w = Number.isFinite(doc.question.weight)
    ? Math.max(0, Math.min(10, doc.question.weight))
    : 0;
  score += w;

  return score;
}

function bm25Score(doc, qTokens, { N, df, avgdl, k1, b }) {
  let s = 0;
  for (const t of qTokens) {
    const df_t = df.get(t) || 0;
    if (!df_t) continue;
    const idf = Math.log(1 + (N - df_t + 0.5) / (df_t + 0.5));
    const tf = doc.tokenFreq.get(t) || 0;
    const denom = tf + k1 * (1 - b + b * (doc.tokenCount / (avgdl || 1)));
    s += idf * ((tf * (k1 + 1)) / (denom || 1));
  }
  return s;
}

function countCharGramIntersection(aSet, bSet) {
  let count = 0;
  for (const g of aSet) if (bSet.has(g)) count += 1;
  return count;
}

function findClosestDistance(token, tokenSet) {
  let min = Infinity;
  for (const cand of tokenSet) {
    const d = levenshteinDistance(token, cand, 2);
    if (d < min) {
      min = d;
      if (min === 0) break;
    }
  }
  return min;
}

module.exports = {
  buildSearchEngine,
};
```

---

## Что ещё можно добавить (по желанию)

1. **Лемматизация (морфология)**
   Подключите `natural` и `PorterStemmerRu`, чтобы приводить слова к основе. Это уменьшит расхождения «множ. число / падеж / время».
   _Минимальная интеграция_: перед индексированием и для запросов прогонять слова через стеммер, а в индекс класть и исходную форму, и основу.

2. **Синонимы и каноникализация терминов домена**
   Небольшой словарь: `['суперэвм','супер-эвм','супер эвм','суперкомпьютер'] → 'суперэвм'`,
   `['пзу','постоянная память','rom'] → 'rom'`, и т. п. Прогоняйте это на этапе нормализации.

3. **Подсветка совпадений** в ответе
   В `formatters.js` можно выделять найденные фрагменты `<u>…</u>` или `<b>…</b>` (с осторожностью: не ломаем HTML‑экранирование).

4. **Порог уверенности**
   Если `(score1 - score2) < δ`, показывайте 5 альтернатив + совет сузить запрос.

5. **Кеш индекса**
   Если датасет вырастет, сериализуйте индексы на диск и грузите быстрее при старте.

---

## Как проверить, что стало лучше

- Подборка 20–30 реальных «обрывков» (середина слова, с опечатками, с лишними служебными словами).
- Для каждого — ожидаемый `uid`.
- Скрипт‑прогон (можно прямо в `src/index.js` временно) с метриками: Top‑1 accuracy, MRR@3, средняя позиция целевого вопроса.

---

Если хотите, могу подготовить маленький тестовый раннер и/или пример словаря синонимов под ваш набор вопросов.
