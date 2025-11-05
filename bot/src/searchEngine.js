const { normalizeForSearch, tokenize, levenshteinDistance } = require('./textUtils');

function buildSearchEngine(questions) {
  const documents = questions.map((question, index) => prepareDocument(question, index));
  const invertedIndex = new Map();
  const prefixIndex = new Map();

  documents.forEach((doc) => {
    doc.tokens.forEach((token) => {
      if (!invertedIndex.has(token)) {
        invertedIndex.set(token, new Set());
      }
      invertedIndex.get(token).add(doc.index);
    });

    doc.prefixes.forEach((prefix) => {
      if (!prefixIndex.has(prefix)) {
        prefixIndex.set(prefix, new Set());
      }
      prefixIndex.get(prefix).add(doc.index);
    });
  });

  function search(rawQuery, limit = 3) {
    const normalizedQuery = normalizeForSearch(rawQuery);
    if (!normalizedQuery) {
      return [];
    }

    const queryTokens = tokenize(normalizedQuery);
    const candidates = collectCandidates(queryTokens, documents, invertedIndex, prefixIndex);

    const scored = [];
    candidates.forEach((docIndex) => {
      const doc = documents[docIndex];
      const score = scoreDocument(doc, normalizedQuery, queryTokens);
      if (score > 0) {
        scored.push({ question: doc.question, score });
      }
    });

    scored.sort((a, b) => b.score - a.score);

    return scored.slice(0, limit);
  }

  return { search };
}

function prepareDocument(question, index) {
  const searchField = normalizeForSearch(
    [
      question.prompt,
      question.topic,
      question.answerSummary,
      (question.options || []).map((opt) => opt.text).join(' '),
      question.explanation,
    ].join(' ')
  );

  const tokens = tokenize(searchField);
  const prefixes = new Set();

  tokens.forEach((token) => {
    if (!token) {
      return;
    }
    if (token.length >= 1) {
      prefixes.add(token.slice(0, 1));
    }
    if (token.length >= 2) {
      prefixes.add(token.slice(0, 2));
    }
    if (token.length >= 3) {
      prefixes.add(token.slice(0, 3));
    }
  });

  const answerNormalized = normalizeForSearch(question.answerSummary);

  return {
    index,
    question: {
      ...question,
      answerNormalized,
    },
    searchField,
    tokens,
    tokenSet: new Set(tokens),
    prefixes,
  };
}

function collectCandidates(queryTokens, documents, invertedIndex, prefixIndex) {
  const candidates = new Set();

  queryTokens.forEach((token) => {
    const exact = invertedIndex.get(token);
    if (exact) {
      exact.forEach((id) => candidates.add(id));
    }

    const prefixKey = token.length >= 3 ? token.slice(0, 3) : token.slice(0, 2) || token.slice(0, 1);
    const prefixMatches = prefixIndex.get(prefixKey);
    if (prefixMatches) {
      prefixMatches.forEach((id) => candidates.add(id));
    }
  });

  if (!candidates.size) {
    documents.forEach((doc) => candidates.add(doc.index));
  }

  return candidates;
}

function scoreDocument(doc, normalizedQuery, queryTokens) {
  let score = 0;

  if (doc.searchField.includes(normalizedQuery)) {
    score += 40 + Math.min(normalizedQuery.length, 40);
  }

  if (doc.question.answerNormalized && doc.question.answerNormalized.includes(normalizedQuery)) {
    score += 30;
  }

  queryTokens.forEach((token) => {
    if (doc.tokenSet.has(token)) {
      score += 14;
      return;
    }

    const prefixKey = token.length >= 3 ? token.slice(0, 3) : token.slice(0, 2) || token.slice(0, 1);
    const hasPrefixMatch = prefixKey ? doc.prefixes.has(prefixKey) : false;
    if (hasPrefixMatch) {
      score += 8;
      return;
    }

    const bestDistance = findClosestDistance(token, doc.tokens);
    if (bestDistance <= 2) {
      score += 6 - bestDistance * 2;
    }
  });

  // Slight boost for shorter answer lists when tie-breaking
  if (doc.question.answers.length === 1) {
    score += 2;
  }

  if (Number.isFinite(doc.question.weight)) {
    score += Math.min(Math.max(doc.question.weight, 0), 10);
  }

  return score;
}

function findClosestDistance(token, candidates) {
  let min = Infinity;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const distance = levenshteinDistance(token, candidate, 2);
    if (distance < min) {
      min = distance;
      if (min === 0) {
        break;
      }
    }
  }
  return min;
}

module.exports = {
  buildSearchEngine,
};
