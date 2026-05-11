'use strict';

const { hashApiKey, getKeyType } = require('../lib/api-keys');

async function lookupBySecretKey(db, apiKeyHash) {
  const result = await db.query(
    `SELECT project_id, name, status, allowed_domains
     FROM projects WHERE secret_key_hash = $1 LIMIT 1`,
    [apiKeyHash],
  );
  return result.rows[0];
}

async function lookupByPublishedKey(db, apiKeyHash) {
  const result = await db.query(
    `SELECT project_id, name, status, allowed_domains
     FROM projects WHERE published_key_hash = $1 LIMIT 1`,
    [apiKeyHash],
  );
  return result.rows[0];
}

function assertProjectActive(project, reply) {
  if (!project) {
    reply.code(401);
    throw new Error('Invalid API key');
  }
  if (project.status !== 'active') {
    reply.code(403);
    throw new Error('Project is not active');
  }
}

function assertOriginAllowed(project, request, reply) {
  if (!project.allowed_domains || project.allowed_domains.length === 0) return;

  const origin = request.headers['origin'];
  if (!origin) {
    reply.code(403);
    throw new Error('Origin header required for published key');
  }

  let hostname;
  try {
    hostname = new URL(origin).hostname;
  } catch {
    reply.code(403);
    throw new Error('Invalid Origin header');
  }

  if (!project.allowed_domains.includes(hostname)) {
    reply.code(403);
    throw new Error('Origin not allowed');
  }
}

async function registerAuth(app) {
  app.decorateRequest('project', null);

  app.decorate('authenticateProject', async function authenticateProject(request, reply) {
    const apiKey = request.headers['x-api-key'];

    if (!apiKey || typeof apiKey !== 'string') {
      reply.code(401);
      throw new Error('Missing X-API-Key header');
    }

    const keyType = getKeyType(apiKey);
    const apiKeyHash = hashApiKey(apiKey);

    if (keyType === 'published') {
      const project = await lookupByPublishedKey(app.db, apiKeyHash);
      assertProjectActive(project, reply);
      assertOriginAllowed(project, request, reply);
      request.project = { ...project, keyType };
    } else {
      // 'secret' or legacy 'unknown' — no domain check
      const project = await lookupBySecretKey(app.db, apiKeyHash);
      assertProjectActive(project, reply);
      request.project = { ...project, keyType };
    }
  });
}

module.exports = {
  registerAuth,
};
