'use strict';

const { resolveQueryEmbedding, toVectorLiteral } = require('./embeddings');

const RRF_K = 60;
const FUZZY_SIMILARITY_THRESHOLD = 0.4;
const SEMANTIC_SCORE_THRESHOLD = 0.2;
const MIN_RRF_SCORE_FOR_SINGLE_BRANCH = 1 / (RRF_K + 8);

function clampLimit(limit) {
  if (!Number.isFinite(limit)) {
    return 10;
  }

  return Math.min(Math.max(Math.trunc(limit), 1), 50);
}

function buildFilterClause(filters, baseParams) {
  const clauses = [];
  const params = [...baseParams];

  for (const [key, rawValue] of Object.entries(filters)) {
    if (rawValue === undefined || rawValue === null || rawValue === '') {
      continue;
    }

    if (key.endsWith('_min')) {
      const field = key.slice(0, -4);
      params.push(field, Number(rawValue));
      clauses.push(`COALESCE((metadata ->> $${params.length - 1})::numeric, 0) >= $${params.length}::numeric`);
      continue;
    }

    if (key.endsWith('_max')) {
      const field = key.slice(0, -4);
      params.push(field, Number(rawValue));
      clauses.push(`COALESCE((metadata ->> $${params.length - 1})::numeric, 0) <= $${params.length}::numeric`);
      continue;
    }

    if (key === 'tags') {
      const tagValues = Array.isArray(rawValue) ? rawValue : [rawValue];
      params.push(JSON.stringify(tagValues));
      clauses.push(`metadata->'tags' @> $${params.length}::jsonb`);
      continue;
    }

    params.push(key, String(rawValue));
    clauses.push(`LOWER(COALESCE(metadata ->> $${params.length - 1}, '')) = LOWER($${params.length})`);
  }

  if (!clauses.length) {
    return {
      clause: '',
      params,
    };
  }

  return {
    clause: ` AND ${clauses.join(' AND ')}`,
    params,
  };
}

function buildExcludeClause(excludeFilters, baseParams) {
  const clauses = [];
  const params = [...baseParams];

  for (const [key, rawValue] of Object.entries(excludeFilters)) {
    if (!rawValue || (Array.isArray(rawValue) && !rawValue.length)) {
      continue;
    }

    if (key === 'title_contains') {
      for (const term of rawValue) {
        params.push(`%${String(term).toLowerCase()}%`);
        clauses.push(`LOWER(title) NOT LIKE $${params.length}`);
        params.push(`%${String(term).toLowerCase()}%`);
        clauses.push(`LOWER(COALESCE(body, '')) NOT LIKE $${params.length}`);
      }
      continue;
    }

    const values = Array.isArray(rawValue) ? rawValue : [rawValue];

    for (const value of values) {
      params.push(key, String(value));
      clauses.push(`LOWER(COALESCE(metadata ->> $${params.length - 1}, '')) <> LOWER($${params.length})`);
    }
  }

  if (!clauses.length) {
    return {
      clause: '',
      params,
    };
  }

  return {
    clause: ` AND ${clauses.join(' AND ')}`,
    params,
  };
}

async function runKeywordSearch(app, projectId, query, filters, excludeFilters, limit) {
  const filtered = buildFilterClause(filters, [projectId, query, limit]);
  const excluded = buildExcludeClause(excludeFilters, filtered.params);
  const result = await app.db.query(
    `
      SELECT
        source_id,
        title,
        body,
        metadata,
        created_at,
        ts_rank_cd(search_text, plainto_tsquery('english', $2)) AS keyword_score
      FROM search_entities
      WHERE project_id = $1
        AND search_text @@ plainto_tsquery('english', $2)
        ${filtered.clause}
        ${excluded.clause}
      ORDER BY keyword_score DESC, created_at DESC
      LIMIT $3
    `,
    excluded.params,
  );

  return result.rows;
}

async function runFuzzySearch(app, projectId, query, filters, excludeFilters, limit) {
  const filtered = buildFilterClause(filters, [projectId, query, limit]);
  const excluded = buildExcludeClause(excludeFilters, filtered.params);

  const client = await app.db.connect();
  try {
    await client.query('BEGIN');
    // SET LOCAL scopes the GUC to this transaction only — safe with connection pooling
    await client.query(`SET LOCAL pg_trgm.word_similarity_threshold = ${FUZZY_SIMILARITY_THRESHOLD}`);
    const result = await client.query(
      `
        SELECT
          source_id,
          title,
          body,
          metadata,
          created_at,
          GREATEST(
            word_similarity($2, title),
            word_similarity($2, COALESCE(body, ''))
          ) AS fuzzy_score
        FROM search_entities
        WHERE project_id = $1
          AND ($2 <% title OR $2 <% COALESCE(body, ''))
          ${filtered.clause}
          ${excluded.clause}
        ORDER BY fuzzy_score DESC, created_at DESC
        LIMIT $3
      `,
      excluded.params,
    );
    await client.query('COMMIT');
    return result.rows;
  } finally {
    client.release();
  }
}

async function runSemanticSearch(app, projectId, queryEmbedding, filters, excludeFilters, limit) {
  if (!queryEmbedding) {
    return [];
  }

  const vector = toVectorLiteral(queryEmbedding);
  const filtered = buildFilterClause(filters, [projectId, vector, limit]);
  const excluded = buildExcludeClause(excludeFilters, filtered.params);
  const result = await app.db.query(
    `
      SELECT
        source_id,
        title,
        body,
        metadata,
        created_at,
        1 - (embedding <=> $2::vector) AS semantic_score
      FROM search_entities
      WHERE project_id = $1
        AND embedding IS NOT NULL
        AND 1 - (embedding <=> $2::vector) >= ${SEMANTIC_SCORE_THRESHOLD}
        ${filtered.clause}
        ${excluded.clause}
      ORDER BY embedding <=> $2::vector ASC, created_at DESC
      LIMIT $3
    `,
    excluded.params,
  );

  return result.rows;
}

function fuseResults(keywordRows, fuzzyRows, semanticRows) {
  const fused = new Map();

  keywordRows.forEach((row, index) => {
    const existing = fused.get(row.source_id) || {
      source_id: row.source_id,
      title: row.title,
      body: row.body,
      metadata: row.metadata,
      created_at: row.created_at,
      keyword_score: row.keyword_score ?? null,
      fuzzy_score: null,
      semantic_score: null,
      keyword_rank: null,
      fuzzy_rank: null,
      semantic_rank: null,
      rrf_score: 0,
    };

    existing.keyword_rank = index + 1;
    existing.created_at = row.created_at;
    existing.keyword_score = row.keyword_score ?? null;
    existing.rrf_score += 1 / (RRF_K + index + 1);
    fused.set(row.source_id, existing);
  });

  fuzzyRows.forEach((row, index) => {
    const existing = fused.get(row.source_id) || {
      source_id: row.source_id,
      title: row.title,
      body: row.body,
      metadata: row.metadata,
      created_at: row.created_at,
      keyword_score: null,
      fuzzy_score: row.fuzzy_score ?? null,
      semantic_score: null,
      keyword_rank: null,
      fuzzy_rank: null,
      semantic_rank: null,
      rrf_score: 0,
    };

    existing.fuzzy_rank = index + 1;
    existing.created_at = row.created_at;
    existing.fuzzy_score = row.fuzzy_score ?? null;
    existing.rrf_score += 1 / (RRF_K + index + 1);
    fused.set(row.source_id, existing);
  });

  semanticRows.forEach((row, index) => {
    const existing = fused.get(row.source_id) || {
      source_id: row.source_id,
      title: row.title,
      body: row.body,
      metadata: row.metadata,
      created_at: row.created_at,
      keyword_score: null,
      fuzzy_score: null,
      semantic_score: row.semantic_score ?? null,
      keyword_rank: null,
      fuzzy_rank: null,
      semantic_rank: null,
      rrf_score: 0,
    };

    existing.semantic_rank = index + 1;
    existing.created_at = row.created_at;
    existing.semantic_score = row.semantic_score ?? null;
    existing.rrf_score += 1 / (RRF_K + index + 1);
    fused.set(row.source_id, existing);
  });

  return [...fused.values()]
    .filter((item) => {
      const branchCount = [item.keyword_rank, item.fuzzy_rank, item.semantic_rank]
        .filter((value) => value !== null)
        .length;

      if (branchCount > 1) {
        return true;
      }

      if (item.keyword_rank !== null) {
        return true;
      }

      return item.rrf_score >= MIN_RRF_SCORE_FOR_SINGLE_BRANCH;
    })
    .sort((left, right) => right.rrf_score - left.rrf_score);
}

function sortItems(items, sort) {
  if (!sort || sort.field === 'relevance') {
    return items;
  }

  const sorted = [...items];

  if (sort.field === 'price') {
    sorted.sort((left, right) => {
      const leftPrice = Number(left.metadata?.price ?? Number.POSITIVE_INFINITY);
      const rightPrice = Number(right.metadata?.price ?? Number.POSITIVE_INFINITY);
      return sort.direction === 'asc' ? leftPrice - rightPrice : rightPrice - leftPrice;
    });
    return sorted;
  }

  if (sort.field === 'created_at') {
    sorted.sort((left, right) => {
      const leftTime = new Date(left.created_at).getTime();
      const rightTime = new Date(right.created_at).getTime();
      return sort.direction === 'asc' ? leftTime - rightTime : rightTime - leftTime;
    });
  }

  return sorted;
}

async function searchRecords({
  app,
  query,
  filters,
  excludeFilters,
  sort,
  limit,
  offset,
  projectId,
  queryEmbedding,
}) {
  const safeLimit = clampLimit(limit);
  const safeOffset = Number.isFinite(offset) ? Math.max(Math.trunc(offset), 0) : 0;
  const candidateLimit = Math.max((safeLimit + safeOffset) * 3, 20);
  const embedding = await resolveQueryEmbedding(app.config, query, queryEmbedding);

  const [keywordRows, fuzzyRows, semanticRows] = await Promise.all([
    runKeywordSearch(app, projectId, query, filters, excludeFilters, candidateLimit),
    runFuzzySearch(app, projectId, query, filters, excludeFilters, Math.min(candidateLimit, 40)),
    runSemanticSearch(app, projectId, embedding, filters, excludeFilters, candidateLimit),
  ]);

  const fusedItems = fuseResults(keywordRows, fuzzyRows, semanticRows);
  const sortedItems = sortItems(fusedItems, sort);
  const items = sortedItems.slice(safeOffset, safeOffset + safeLimit);
  const activeBranches = [];

  if (keywordRows.length) {
    activeBranches.push('keyword');
  }

  if (fuzzyRows.length) {
    activeBranches.push('fuzzy');
  }

  if (semanticRows.length) {
    activeBranches.push('semantic');
  }

  return {
    mode: activeBranches.length > 1 ? 'hybrid_rrf' : (keywordRows.length ? 'keyword_only' : 'filtered'),
    branches: activeBranches,
    items,
  };
}

module.exports = {
  searchRecords,
};
