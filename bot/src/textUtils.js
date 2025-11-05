const WHITESPACE_REGEX = /\s+/g;
const PUNCTUATION_REGEX = /[^\p{L}\p{N}\s]/gu;

function normalizeWhitespace(value) {
  return String(value || '').replace(WHITESPACE_REGEX, ' ').trim();
}

function normalizeForSearch(value) {
  return normalizeWhitespace(value)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(PUNCTUATION_REGEX, ' ')
    .replace(WHITESPACE_REGEX, ' ')
    .trim();
}

function tokenize(value) {
  if (!value) {
    return [];
  }

  const unique = new Set();

  value
    .split(' ')
    .map((token) => token.trim())
    .filter((token) => token.length > 1)
    .forEach((token) => unique.add(token));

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

  if (strA === strB) {
    return 0;
  }

  if (!strA.length || !strB.length) {
    return Math.max(strA.length, strB.length);
  }

  const lenA = strA.length;
  const lenB = strB.length;

  if (Math.abs(lenA - lenB) > maxDistance) {
    return maxDistance + 1;
  }

  let previous = new Array(lenB + 1);
  let current = new Array(lenB + 1);

  for (let j = 0; j <= lenB; j += 1) {
    previous[j] = j;
  }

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
      if (current[j] < smallest) {
        smallest = current[j];
      }
    }

    if (smallest > maxDistance) {
      return maxDistance + 1;
    }

    const temp = previous;
    previous = current;
    current = temp;
  }

  return previous[lenB];
}

module.exports = {
  normalizeWhitespace,
  normalizeForSearch,
  tokenize,
  escapeHtml,
  levenshteinDistance,
};
