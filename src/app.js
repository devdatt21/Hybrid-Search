'use strict';

const path = require('node:path');
const Fastify = require('fastify');
const { buildQueryIntent } = require('./lib/query-parser');
const { searchRecords } = require('./lib/search');
const { registerAuth } = require('./plugins/auth');
const { registerDatabase } = require('./plugins/db');
const { generateSecretKey, generatePublishedKey, hashApiKey } = require('./lib/api-keys');
const { ingestRecords, deleteRecord } = require('./lib/ingest');

async function buildApp(config) {
  const app = Fastify({
    logger: true,
  });

  app.decorate('config', config);

  await registerDatabase(app, config);
  await registerAuth(app);

  await app.register(require('@fastify/rate-limit'), {
    max: 60,
    timeWindow: '1 minute',
    keyGenerator: (request) => request.project?.project_id ?? request.ip,
  });

  await app.register(require('@fastify/cors'), {
    origin: true,          // reflect request Origin back — domain restriction is handled by auth
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-API-Key'],
  });

  await app.register(require('@fastify/static'), {
    root: path.join(__dirname, '../public'),
    prefix: '/static/',
  });

  app.get('/health', async () => {
    return {
      status: 'ok',
      service: 'ai-search-engine',
      database: 'connected',
    };
  });

  app.get('/', async () => {
    return {
      message: 'AI search engine API is ready.',
    };
  });

  app.get(
    '/projects/current',
    { preHandler: app.authenticateProject },
    async (request) => {
      return { project: request.project };
    },
  );

  // Manage allowed domains for the published key (secret key required)
  app.post(
    '/projects/domains',
    { preHandler: app.authenticateProject },
    async (request, reply) => {
      if (request.project.keyType !== 'secret') {
        reply.code(403);
        return { error: 'Secret key required to manage domains' };
      }

      const { action, domain } = request.body ?? {};

      if (!['add', 'remove'].includes(action)) {
        reply.code(400);
        return { error: 'action must be "add" or "remove"' };
      }

      if (!domain || typeof domain !== 'string') {
        reply.code(400);
        return { error: 'domain is required' };
      }

      const sqlFn = action === 'add' ? 'array_append' : 'array_remove';
      const result = await app.db.query(
        `UPDATE projects
         SET allowed_domains = ${sqlFn}(allowed_domains, $2), updated_at = NOW()
         WHERE project_id = $1
         RETURNING allowed_domains`,
        [request.project.project_id, domain],
      );

      return { allowed_domains: result.rows[0].allowed_domains };
    },
  );

  // Rotate secret or published key via API (secret key required)
  app.post(
    '/projects/rotate-key',
    { preHandler: app.authenticateProject },
    async (request, reply) => {
      if (request.project.keyType !== 'secret') {
        reply.code(403);
        return { error: 'Secret key required to rotate keys' };
      }

      const keyType = request.body?.keyType;
      if (keyType !== 'secret' && keyType !== 'published') {
        reply.code(400);
        return { error: 'keyType must be "secret" or "published"' };
      }

      const newKey = keyType === 'published' ? generatePublishedKey() : generateSecretKey();
      const newKeyHash = hashApiKey(newKey);
      const column = keyType === 'published' ? 'published_key_hash' : 'secret_key_hash';

      await app.db.query(
        `UPDATE projects SET ${column} = $2, updated_at = NOW() WHERE project_id = $1`,
        [request.project.project_id, newKeyHash],
      );

      return { keyType, key: newKey };
    },
  );

  // Ingest products into the search index (secret key required)
  app.post(
    '/ingest',
    { preHandler: app.authenticateProject },
    async (request, reply) => {
      if (request.project.keyType !== 'secret') {
        reply.code(403);
        return { error: 'Secret key required to ingest records' };
      }

      const records = request.body?.records;
      if (!Array.isArray(records) || records.length === 0) {
        reply.code(400);
        return { error: 'records must be a non-empty array' };
      }

      try {
        const { ingested, failed } = await ingestRecords(app, request.project.project_id, records);
        return {
          total: records.length,
          ingested: ingested.length,
          failed: failed.length,
          ingested_ids: ingested,
          errors: failed,
        };
      } catch (err) {
        reply.code(400);
        return { error: err.message };
      }
    },
  );

  app.get(
    '/autocomplete',
    { preHandler: app.authenticateProject },
    async (request, reply) => {
      const q = typeof request.query?.q === 'string' ? request.query.q.trim() : '';

      if (!q) {
        reply.code(400);
        return { error: 'q is required' };
      }

      const result = await app.db.query(
        `SELECT suggestion
         FROM search_suggestions
         WHERE project_id = $1
           AND suggestion ILIKE $2
         ORDER BY weight DESC, suggestion ASC
         LIMIT 10`,
        [request.project.project_id, `${q}%`],
      );

      return { suggestions: result.rows.map((r) => r.suggestion) };
    },
  );

  app.delete(
    '/ingest/:source_id',
    { preHandler: app.authenticateProject },
    async (request, reply) => {
      if (request.project.keyType !== 'secret') {
        reply.code(403);
        return { error: 'Secret key required to delete records' };
      }

      const { source_id } = request.params;
      const deleted = await deleteRecord(app, request.project.project_id, source_id);

      if (!deleted) {
        reply.code(404);
        return { error: 'Record not found' };
      }

      return { deleted: source_id };
    },
  );

  app.post(
    '/search',
    { preHandler: app.authenticateProject },
    async (request, reply) => {
      const query = typeof request.body?.query === 'string' ? request.body.query.trim() : '';

      if (!query) {
        reply.code(400);
        return { error: 'query is required' };
      }

      const intent = buildQueryIntent({
        query,
        filters: request.body?.filters,
        exclude_filters: request.body?.exclude_filters,
        sort: request.body?.sort,
        limit: request.body?.limit,
        offset: request.body?.offset,
      });

      const results = await searchRecords({
        app,
        query: intent.query,
        filters: intent.filters,
        excludeFilters: intent.exclude_filters,
        sort: intent.sort,
        limit: intent.limit,
        offset: intent.offset,
        projectId: request.project.project_id,
        queryEmbedding: request.body?.query_embedding,
      });

      return {
        query: intent.query,
        original_query: intent.original_query,
        project_id: request.project.project_id,
        filters: intent.filters,
        exclude_filters: intent.exclude_filters,
        sort: intent.sort,
        limit: intent.limit,
        offset: intent.offset,
        confidence: intent.confidence,
        notes: intent.notes,
        mode: results.mode,
        branches: results.branches,
        results: results.items,
      };
    },
  );

  return app;
}

module.exports = buildApp;
