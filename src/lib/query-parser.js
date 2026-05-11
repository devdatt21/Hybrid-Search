'use strict';

const ALLOWED_FILTER_KEYS = new Set([
  'brand',
  'category',
  'color',
  'currency',
  'price_min',
  'price_max',
  'is_active',
  'type',
  'in_stock',
  'material',
  'size',
  'voltage',
  'condition',
  'tags',
]);

const ALLOWED_EXCLUDE_FILTER_KEYS = new Set([
  'brand',
  'category',
  'title_contains',
  'tags',
]);

const ALLOWED_SORT_FIELDS = new Set([
  'relevance',
  'price',
  'created_at',
]);

const ALLOWED_SORT_DIRECTIONS = new Set([
  'asc',
  'desc',
]);

const PRICE_RANGE_PATTERNS = [
  /\bbetween\s+(?:around\s+)?(?:rs\.?|inr)?\s*(\d+(?:,\d+)*)\s+(?:to|and|-)\s+(?:rs\.?|inr)?\s*(\d+(?:,\d+)*)\b/gi,
  /\b(?:in\s+range\s+of|range|from|range\s+btw|btw|b\/w)\s+(?:around\s+)?(?:rs\.?|inr)?\s*(\d+(?:,\d+)*)\s*(?:to|and|-)\s*(?:rs\.?|inr)?\s*(\d+(?:,\d+)*)\b/gi,
  /\baround\s+(?:rs\.?|inr)?\s*(\d+(?:,\d+)*)\s*(?:to|and|-)\s*(?:rs\.?|inr)?\s*(\d+(?:,\d+)*)\b/gi,
  /\b(?:around\s+)?(?:rs\.?|inr)?\s*(\d+(?:,\d+)*)\s*-\s*(?:rs\.?|inr)?\s*(\d+(?:,\d+)*)\b/gi,
];

const PRICE_PATTERNS = [
  {
    key: 'price_max',
    regex: /\b(?:under|below|less than|upto|up to|maximum|max)\s*(?:rs\.?|inr)?\s*(\d+(?:,\d+)*)\b/gi,
  },
  {
    key: 'price_min',
    regex: /\b(?:above|over|greater than|more than|minimum|min)\s*(?:rs\.?|inr)?\s*(\d+(?:,\d+)*)\b/gi,
  },
];

const TEXT_FILTER_PATTERNS = [
  {
    key: 'brand',
    regex: /\bbrand\s+([a-z0-9][a-z0-9&\-\s]*)/i,
  },
  {
    key: 'category',
    regex: /\bcategory\s+([a-z0-9][a-z0-9&\-\s]*)/i,
  },
  {
    key: 'color',
    regex: /\b(?:color|colour)\s+([a-z0-9][a-z0-9&\-\s]*)/i,
  },
];

const EXCLUDE_PATTERNS = [
  /\b(?:not|except|without)\s+([a-z0-9][a-z0-9&\-\s]*)/gi,
];

const SORT_PATTERNS = [
  {
    sort: { field: 'price', direction: 'asc' },
    regex: /\b(?:cheapest|lowest price|low to high|price low to high)\b/i,
  },
  {
    sort: { field: 'price', direction: 'desc' },
    regex: /\b(?:most expensive|highest price|high to low|price high to low)\b/i,
  },
  {
    sort: { field: 'created_at', direction: 'desc' },
    regex: /\b(?:newest|latest|recent|recently added)\b/i,
  },
];

const COLOR_TERMS = [
  'red',
  'blue',
  'green',
  'black',
  'white',
  'yellow',
  'orange',
  'purple',
  'pink',
  'brown',
  'grey',
  'gray',
  'silver',
  'gold',
];

function normalizeNumber(rawValue) {
  return Number.parseFloat(String(rawValue).replace(/,/g, ''));
}

function cleanupQuery(text) {
  return text
    .replace(/\s+/g, ' ')
    .replace(/\b(?:with|for|show|me|products?|items?|which|that|should|be|want|i|need|please|but|is|priced|price|around|and)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeString(value) {
  return String(value).trim();
}

function normalizeExcludePhrase(value) {
  return normalizeString(value)
    .split(/\b(?:cheapest|lowest|highest|newest|latest|recent|first|price|low to high|high to low)\b/i)[0]
    .trim();
}

function sanitizeFilterValue(key, value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  if (key.endsWith('_min') || key.endsWith('_max')) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  }

  if (typeof value === 'boolean') {
    return value;
  }

  return normalizeString(value);
}

function sanitizeFilters(input) {
  const sanitized = {};

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return sanitized;
  }

  for (const [key, value] of Object.entries(input)) {
    if (!ALLOWED_FILTER_KEYS.has(key)) {
      continue;
    }

    const sanitizedValue = sanitizeFilterValue(key, value);

    if (sanitizedValue === null) {
      continue;
    }

    sanitized[key] = sanitizedValue;
  }

  if (
    sanitized.price_min !== undefined
    && sanitized.price_max !== undefined
    && sanitized.price_min > sanitized.price_max
  ) {
    [sanitized.price_min, sanitized.price_max] = [sanitized.price_max, sanitized.price_min];
  }

  return sanitized;
}

function sanitizeExcludeFilters(input) {
  const sanitized = {};

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return sanitized;
  }

  for (const [key, value] of Object.entries(input)) {
    if (!ALLOWED_EXCLUDE_FILTER_KEYS.has(key)) {
      continue;
    }

    if (Array.isArray(value)) {
      const items = value
        .map((item) => normalizeString(item))
        .filter(Boolean);

      if (items.length) {
        sanitized[key] = items;
      }

      continue;
    }

    const normalizedValue = normalizeString(value);

    if (!normalizedValue) {
      continue;
    }

    sanitized[key] = [normalizedValue];
  }

  return sanitized;
}

function sanitizeSort(sort) {
  if (!sort || typeof sort !== 'object' || Array.isArray(sort)) {
    return {
      field: 'relevance',
      direction: 'desc',
    };
  }

  const field = normalizeString(sort.field || 'relevance').toLowerCase();
  const direction = normalizeString(sort.direction || 'desc').toLowerCase();

  return {
    field: ALLOWED_SORT_FIELDS.has(field) ? field : 'relevance',
    direction: ALLOWED_SORT_DIRECTIONS.has(direction) ? direction : 'desc',
  };
}

function clampInteger(value, defaultValue, minValue, maxValue) {
  const numeric = Number.parseInt(value ?? defaultValue, 10);

  if (!Number.isFinite(numeric)) {
    return defaultValue;
  }

  return Math.min(Math.max(numeric, minValue), maxValue);
}

function parseSearchQuery(input) {
  let workingQuery = input;
  const filters = {};
  const excludeFilters = {};
  let sort = {
    field: 'relevance',
    direction: 'desc',
  };

  for (const pattern of PRICE_RANGE_PATTERNS) {
    workingQuery = workingQuery.replace(pattern, (_, minValue, maxValue) => {
      const parsedMin = normalizeNumber(minValue);
      const parsedMax = normalizeNumber(maxValue);

      filters.price_min = Math.min(parsedMin, parsedMax);
      filters.price_max = Math.max(parsedMin, parsedMax);

      return ' ';
    });
  }

  for (const pattern of PRICE_PATTERNS) {
    workingQuery = workingQuery.replace(pattern.regex, (_, value) => {
      filters[pattern.key] = normalizeNumber(value);
      return ' ';
    });
  }

  for (const pattern of TEXT_FILTER_PATTERNS) {
    const match = workingQuery.match(pattern.regex);

    if (!match) {
      continue;
    }

    filters[pattern.key] = match[1].trim();
    workingQuery = workingQuery.replace(match[0], ' ');
  }

  for (const color of COLOR_TERMS) {
    const regex = new RegExp(`\\b${color}\\b`, 'i');

    if (!regex.test(workingQuery) || filters.color) {
      continue;
    }

    filters.color = color;
    workingQuery = workingQuery.replace(regex, ' ');
  }

  for (const pattern of SORT_PATTERNS) {
    if (!pattern.regex.test(workingQuery)) {
      continue;
    }

    sort = pattern.sort;
    workingQuery = workingQuery.replace(pattern.regex, ' ');
  }

  for (const pattern of EXCLUDE_PATTERNS) {
    workingQuery = workingQuery.replace(pattern, (_, value) => {
      const normalizedValue = normalizeExcludePhrase(value);

      if (!normalizedValue) {
        return ' ';
      }

      excludeFilters.title_contains = excludeFilters.title_contains || [];
      excludeFilters.title_contains.push(normalizedValue);

      return ' ';
    });
  }

  const cleanedQuery = cleanupQuery(workingQuery);

  return {
    query: cleanedQuery || input.trim(),
    filters: sanitizeFilters(filters),
    exclude_filters: sanitizeExcludeFilters(excludeFilters),
    sort: sanitizeSort(sort),
  };
}

function buildQueryIntent({ query, filters, exclude_filters, sort, limit, offset }) {
  const originalQuery = normalizeString(query || '');
  const parsed = parseSearchQuery(originalQuery);
  const mergedFilters = sanitizeFilters({
    ...parsed.filters,
    ...filters,
  });
  const mergedExcludeFilters = sanitizeExcludeFilters({
    ...parsed.exclude_filters,
    ...exclude_filters,
  });
  const normalizedSort = sanitizeSort(sort || parsed.sort);
  const cleanedQuery = cleanupQuery(parsed.query || originalQuery) || originalQuery;
  const notes = [];

  if (Object.keys(parsed.filters).length) {
    notes.push('Extracted structured filters from natural-language query.');
  }

  if (Object.keys(parsed.exclude_filters).length) {
    notes.push('Extracted exclusion filters from natural-language query.');
  }

  if (parsed.sort.field !== 'relevance') {
    notes.push('Extracted sort preference from natural-language query.');
  }

  return {
    query: cleanedQuery,
    filters: mergedFilters,
    exclude_filters: mergedExcludeFilters,
    sort: normalizedSort,
    limit: clampInteger(limit, 10, 1, 50),
    offset: clampInteger(offset, 0, 0, 500),
    must_have: [],
    should_have: [],
    original_query: originalQuery,
    confidence: 0.7,
    notes,
  };
}

module.exports = {
  ALLOWED_EXCLUDE_FILTER_KEYS,
  ALLOWED_FILTER_KEYS,
  ALLOWED_SORT_DIRECTIONS,
  ALLOWED_SORT_FIELDS,
  buildQueryIntent,
  parseSearchQuery,
  sanitizeExcludeFilters,
  sanitizeFilters,
  sanitizeSort,
};
