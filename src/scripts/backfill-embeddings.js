'use strict';

const buildApp = require('../app');
const { loadConfig } = require('../config');
const { fetchEmbedding, toVectorLiteral } = require('../lib/embeddings');

function readOption(name) {
  const prefix = `--${name}=`;
  const argument = process.argv.find((value) => value.startsWith(prefix));

  if (!argument) {
    return null;
  }

  return argument.slice(prefix.length).trim();
}

function requireOption(name) {
  const value = readOption(name);

  if (!value) {
    throw new Error(`Missing required argument: --${name}=...`);
  }

  return value;
}

async function backfillEmbeddings() {
  const config = loadConfig();

  if (config.embeddingProvider !== 'huggingface' || !config.hfToken) {
    throw new Error('HF_TOKEN is required for Hugging Face embedding backfill.');
  }

  const app = await buildApp(config);
  const projectId = requireOption('project-id');
  const force = process.argv.includes('--force');
  const limit = Number.parseInt(readOption('limit') || '50', 10);
  const query = force
    ? `
        SELECT id, project_id, title, body
        FROM search_entities
        WHERE project_id = $1
        ORDER BY created_at ASC
        LIMIT $2
      `
    : `
        SELECT id, project_id, title, body
        FROM search_entities
        WHERE project_id = $1
          AND embedding IS NULL
        ORDER BY created_at ASC
        LIMIT $2
      `;

  try {
    const result = await app.db.query(query, [projectId, limit]);

    for (const row of result.rows) {
      const input = [row.title, row.body].filter(Boolean).join('\n\n');
      const embedding = await fetchEmbedding(config, input);

      await app.db.query(
        `
          UPDATE search_entities
          SET embedding = $3::vector
          WHERE id = $1
            AND project_id = $2
        `,
        [row.id, row.project_id, toVectorLiteral(embedding)],
      );

      console.log(`Updated embedding for source row ${row.id}`);
    }

    console.log(`Embedding backfill complete. Updated ${result.rows.length} rows.`);
  } finally {
    await app.close();
  }
}

backfillEmbeddings().catch((error) => {
  console.error('Embedding backfill failed.');
  console.error(error);
  process.exit(1);
});
