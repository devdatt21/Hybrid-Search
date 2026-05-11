'use strict';

const { loadConfig } = require('../config');
const buildApp = require('../app');
const { generateSecretKey, generatePublishedKey, hashApiKey } = require('../lib/api-keys');
const { ensurePartition } = require('../lib/ingest');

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

async function createProject() {
  const config = loadConfig();
  const app = await buildApp(config);
  const projectId = requireOption('project-id');
  const name = requireOption('name');

  // Optional comma-separated list of allowed domains for the published key
  // e.g. --allowed-domains=mystore.com,staging.mystore.com
  const allowedDomainsRaw = readOption('allowed-domains');
  const allowedDomains = allowedDomainsRaw
    ? allowedDomainsRaw.split(',').map((d) => d.trim()).filter(Boolean)
    : [];

  const secretKey = generateSecretKey();
  const publishedKey = generatePublishedKey();
  const secretKeyHash = hashApiKey(secretKey);
  const publishedKeyHash = hashApiKey(publishedKey);

  try {
    const result = await app.db.query(
      `INSERT INTO projects (project_id, name, secret_key_hash, published_key_hash, allowed_domains)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING project_id, name, status, allowed_domains, created_at`,
      [projectId, name, secretKeyHash, publishedKeyHash, allowedDomains],
    );

    await ensurePartition(app.db, projectId);

    const row = result.rows[0];
    console.log('Project created successfully.');
    console.log(`project_id:      ${row.project_id}`);
    console.log(`name:            ${row.name}`);
    console.log(`status:          ${row.status}`);
    console.log(`allowed_domains: ${row.allowed_domains.length ? row.allowed_domains.join(', ') : '(none — published key allows all origins)'}`);
    console.log('');
    console.log(`secret_key:      ${secretKey}`);
    console.log(`published_key:   ${publishedKey}`);
    console.log('');
    console.log('Keep the secret_key on your server only. The published_key is safe for browser/mobile use.');
  } finally {
    await app.close();
  }
}

createProject().catch((error) => {
  console.error('Project creation failed.');
  console.error(error);
  process.exit(1);
});
