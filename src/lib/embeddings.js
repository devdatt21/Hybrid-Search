'use strict';

const embeddingCache = new Map();
const CACHE_TTL_MS = 60 * 60 * 1000;

function assertEmbeddingLength(embedding, expectedLength) {
  if (!Array.isArray(embedding) || embedding.length !== expectedLength) {
    throw new Error(`Embedding must be an array of ${expectedLength} numbers.`);
  }
}

function toVectorLiteral(values) {
  return `[${values.join(',')}]`;
}

function extractEmbedding(payload) {
  if (Array.isArray(payload) && Array.isArray(payload[0])) {
    return payload[0];
  }

  if (Array.isArray(payload)) {
    return payload;
  }

  return null;
}

async function fetchEmbedding(config, input) {
  if (config.embeddingProvider !== 'huggingface' || !config.hfToken) {
    return null;
  }

  const cached = embeddingCache.get(input);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.embedding;
  }

  const response = await fetch(
    `https://router.huggingface.co/hf-inference/models/${config.embeddingModel}/pipeline/feature-extraction`,
    {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.hfToken}`,
    },
    body: JSON.stringify({
      inputs: input,
      normalize: true,
    }),
    },
  );

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Embedding request failed: ${response.status} ${errorBody}`);
  }

  const payload = await response.json();
  const embedding = extractEmbedding(payload);

  assertEmbeddingLength(embedding, config.embeddingDimensions);
  embeddingCache.set(input, { embedding, expiresAt: Date.now() + CACHE_TTL_MS });
  return embedding;
}

async function resolveQueryEmbedding(config, query, queryEmbedding) {
  if (queryEmbedding !== undefined && queryEmbedding !== null) {
    assertEmbeddingLength(queryEmbedding, config.embeddingDimensions);
    return queryEmbedding;
  }

  return fetchEmbedding(config, query);
}

module.exports = {
  fetchEmbedding,
  resolveQueryEmbedding,
  toVectorLiteral,
};
