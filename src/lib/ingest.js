'use strict';

const { fetchEmbedding, toVectorLiteral } = require('./embeddings');

const MAX_BATCH_SIZE = 100;

// Builds a rich text string to embed — combines title, body, and key metadata
function buildEmbeddingText(record) {
  const parts = [record.title];
  if (record.body) parts.push(record.body);

  const meta = record.metadata || {};
  const metaText = ['brand', 'category', 'color', 'tags']
    .filter((k) => meta[k])
    .map((k) => String(meta[k]))
    .join(' ');
  if (metaText) parts.push(metaText);

  return parts.join(' ');
}

function validateRecord(record, index) {
  if (!record.source_id || typeof record.source_id !== 'string') {
    throw new Error(`Record[${index}]: missing required field "source_id"`);
  }
  if (!record.title || typeof record.title !== 'string') {
    throw new Error(`Record[${index}]: missing required field "title"`);
  }
}

// Creates the per-project partition in search_entities if it doesn't exist yet.
// Safe to call multiple times — IF NOT EXISTS makes it idempotent.
async function ensurePartition(db, projectId) {
  const suffix = projectId.replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const partitionName = `search_entities_${suffix}`;
  await db.query(
    `CREATE TABLE IF NOT EXISTS ${partitionName}
     PARTITION OF search_entities FOR VALUES IN ($1)`,
    [projectId],
  );
}

async function ingestRecords(app, projectId, records) {
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('records must be a non-empty array');
  }
  if (records.length > MAX_BATCH_SIZE) {
    throw new Error(`Maximum batch size is ${MAX_BATCH_SIZE} records. Got ${records.length}.`);
  }

  // Validate everything up front before touching the DB
  records.forEach((r, i) => validateRecord(r, i));

  // Create partition for this project if it doesn't exist yet
  await ensurePartition(app.db, projectId);

  const ingested = [];
  const failed = [];

  for (const record of records) {
    try {
      let embeddingValue = null;

      if (Array.isArray(record.embedding)) {
        // Caller provided a pre-computed embedding — use it directly
        embeddingValue = toVectorLiteral(record.embedding);
      } else {
        const text = buildEmbeddingText(record);
        const embedding = await fetchEmbedding(app.config, text);
        if (embedding) embeddingValue = toVectorLiteral(embedding);
      }

      await app.db.query(
        `INSERT INTO search_entities
           (project_id, source_id, entity_type, title, body, metadata, embedding)
         VALUES ($1, $2, $3, $4, $5, $6, $7::vector)
         ON CONFLICT (project_id, source_id) DO UPDATE SET
           entity_type = EXCLUDED.entity_type,
           title       = EXCLUDED.title,
           body        = EXCLUDED.body,
           metadata    = EXCLUDED.metadata,
           embedding   = EXCLUDED.embedding`,
        [
          projectId,
          record.source_id,
          record.entity_type || 'product',
          record.title,
          record.body ?? null,
          JSON.stringify(record.metadata ?? {}),
          embeddingValue,
        ],
      );

      ingested.push(record.source_id);
    } catch (err) {
      failed.push({ source_id: record.source_id, error: err.message });
    }
  }

  return { ingested, failed };
}

async function deleteRecord(app, projectId, sourceId) {
  const result = await app.db.query(
    `DELETE FROM search_entities WHERE project_id = $1 AND source_id = $2`,
    [projectId, sourceId],
  );
  return result.rowCount > 0;
}

module.exports = { ingestRecords, ensurePartition, deleteRecord };
