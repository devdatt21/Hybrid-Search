'use strict';

const dotenv = require('dotenv');

dotenv.config({ quiet: true });

function requireEnv(name) {
  const value = process.env[name];

  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value.trim();
}

function loadConfig() {
  return {
    host: process.env.HOST || '0.0.0.0',
    port: Number(process.env.PORT) || 3000,
    databaseUrl: requireEnv('DATABASE_URL'),
    hfToken: process.env.HF_TOKEN?.trim() || null,
    embeddingProvider: process.env.EMBEDDING_PROVIDER?.trim() || 'huggingface',
    embeddingModel: process.env.EMBEDDING_MODEL?.trim() || 'sentence-transformers/all-MiniLM-L6-v2',
    embeddingDimensions: Number(process.env.EMBEDDING_DIMENSIONS) || 384,
  };
}

module.exports = {
  loadConfig,
};
