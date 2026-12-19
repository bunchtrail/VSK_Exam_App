// src/exams/cvExam.js
const fs = require('fs/promises');
const path = require('path');
const { normalizeWhitespace } = require('../textUtils');

// Кандидаты пути к датасету: рядом с ботом (server: /opt/exam-bot/data/),
// либо на три уровня выше src/exams (локально в репозитории: app/).
const DATA_FILE_CANDIDATES = [
  path.resolve(__dirname, '..', '..', 'data', 'cv-exam-anti-bias-data.js'),
  path.resolve(__dirname, '..', '..', '..', 'cv-exam-anti-bias-data.js'),
];

async function loadQuestions() {
  let raw = null;
  let lastErr = null;
  for (const candidate of DATA_FILE_CANDIDATES) {
    try {
      raw = await fs.readFile(candidate, 'utf8');
      break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (raw === null) {
    throw new Error(
      `cv-exam-anti-bias-data.js не найден ни по одному из путей: ${DATA_FILE_CANDIDATES.join('; ')}` +
        (lastErr ? ` (${lastErr.message})` : '')
    );
  }
  const match = raw.match(/window\.__CV_EXAM_ANTI_BIAS\s*=\s*(\{[\s\S]*\});?\s*$/);

  if (!match) {
    throw new Error(
      'Не удалось извлечь данные вопросов из cv-exam-anti-bias-data.js. Проверьте формат файла.'
    );
  }

  let jsonText = match[1];
  if (jsonText.endsWith(';')) jsonText = jsonText.slice(0, -1);

  const parsed = JSON.parse(jsonText);
  const questions = Array.isArray(parsed.questions) ? parsed.questions : [];

  return questions
    .map(transformQuestion)
    .filter((q) => q && q.prompt);
}

function transformQuestion(raw) {
  const kind = raw?.interaction?.kind || 'unknown';
  const prompt = normalizeWhitespace(raw?.prompt || '');
  const topic = normalizeWhitespace(raw?.topic || 'Без темы');
  const explanation = normalizeWhitespace(
    raw?.explanation || raw?.solution?.explanation || ''
  );

  const options = extractOptions(raw);
  const { answers, answerSummary, answerTokens } = extractAnswers(raw, options);

  const imagePath = extractImagePath(raw);

  return {
    uid: raw?.uid || String(raw?.index || raw?.source_number || ''),
    topic,
    prompt,
    kind,
    options,
    answers,
    answerSummary,
    answerTokens,
    explanation,
    weight: Number(raw?.weight || 0),
    sourceNumber: raw?.source_number,
    imagePath,
    hasImage: Boolean(imagePath),
  };
}

function extractOptions(raw) {
  const items =
    raw?.interaction?.options && Array.isArray(raw.interaction.options)
      ? raw.interaction.options
      : [];

  return items
    .map((opt, index) => {
      const text = normalizeWhitespace(opt?.text || opt?.label || '');
      return { id: String(opt?.id ?? opt?.choice_id ?? index + 1), text };
    })
    .filter((opt) => Boolean(opt.text));
}

function extractAnswers(raw, options = []) {
  const kind = raw?.interaction?.kind || 'unknown';
  const optionMap = new Map(options.map((opt) => [opt.id, opt.text]));
  options.forEach((opt, index) => optionMap.set(String(index + 1), opt.text));

  const answers = [];
  const answerTokens = new Set();

  const addAnswer = (value) => {
    const normalized = normalizeWhitespace(value);
    if (!normalized) return;
    if (!answers.includes(normalized)) answers.push(normalized);

    normalized
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .forEach((t) => answerTokens.add(t));
  };

  if (kind === 'multi_choice') {
    let correct =
      raw?.solution?.normalized?.correct_options || raw?.solution?.correct;

    if (typeof correct === 'string') correct = correct.split(/\s|[,;]/).filter(Boolean);

    if (Array.isArray(correct)) {
      correct.forEach((id) => {
        const key = String(id);
        const text =
          optionMap.get(key) ||
          optionMap.get(key.replace(/^0+/, '')) ||
          optionMap.get(String(Number(key)));
        if (text) addAnswer(text);
      });
    }
  } else if (kind === 'weighted_choice') {
    const weights = Array.isArray(raw?.solution?.normalized?.weights)
      ? raw.solution.normalized.weights
      : [];

    let maxScore = -Infinity;
    weights.forEach((item) => {
      if (typeof item?.score === 'number' && item.score > maxScore) maxScore = item.score;
    });

    weights
      .filter((item) => typeof item?.score === 'number' && item.score === maxScore)
      .forEach((item) => {
        const key = String(item.choice_id);
        const text =
          optionMap.get(key) ||
          optionMap.get(key.replace(/^0+/, '')) ||
          optionMap.get(String(Number(key)));
        if (text) addAnswer(text);
      });
  } else if (kind === 'multi_select' || kind === 'checkbox') {
    let correct = raw?.solution?.normalized?.correct || [];
    if (typeof correct === 'string') correct = correct.split(/\s|[,;]/).filter(Boolean);
    correct.forEach((id) => {
      const key = String(id);
      const text =
        optionMap.get(key) ||
        optionMap.get(key.replace(/^0+/, '')) ||
        optionMap.get(String(Number(key)));
      if (text) addAnswer(text);
    });
  } else if (kind === 'text') {
    const accepted =
      raw?.interaction?.accepted_answers ||
      raw?.solution?.normalized?.accepted_answers ||
      raw?.solution?.accepted_answers;

    if (Array.isArray(accepted)) accepted.forEach(addAnswer);
  } else if (kind === 'ordering') {
    const sequence =
      raw?.solution?.normalized?.sequence ||
      raw?.solution?.normalized?.correct_order ||
      raw?.sequence;

    if (Array.isArray(sequence)) {
      sequence.forEach((item, index) => {
        const key = String(item);
        const mapped =
          optionMap.get(key) ||
          optionMap.get(key.replace(/^0+/, '')) ||
          optionMap.get(String(Number(key)));
        addAnswer(`${index + 1}. ${mapped || item}`);
      });
    }
  } else if (kind === 'matching') {
    const pairs =
      raw?.solution?.normalized?.pairs ||
      raw?.interaction?.pairs ||
      raw?.solution?.pairs;

    if (Array.isArray(pairs)) {
      pairs.forEach((pair) => {
        if (pair?.left && pair?.right) addAnswer(`${pair.left} — ${pair.right}`);
      });
    }
  }

  if (!answers.length) {
    const rawSolution =
      raw?.solution?.raw || raw?.solution?.normalized?.raw || raw?.answer;
    if (rawSolution) addAnswer(rawSolution);
  }

  return { answers, answerSummary: answers.join('\n'), answerTokens };
}

function extractImagePath(raw) {
  const candidates = [];
  if (raw?.assets?.image) candidates.push(raw.assets.image);
  if (raw?.interaction?.image) candidates.push(raw.interaction.image);
  if (raw?.image) candidates.push(raw.image);

  for (const c of candidates) {
    if (Array.isArray(c)) {
      const found = c.find(Boolean);
      if (found) return normalizeWhitespace(String(found));
    } else if (c) {
      return normalizeWhitespace(String(c));
    }
  }
  return '';
}

module.exports = {
  id: 'cv-anti-bias',
  title: 'Компьютерное зрение (анти-подсказка)',
  loadQuestions,
};
