'use strict';

const buildApp = require('../app');
const { loadConfig } = require('../config');
const { generateSecretKey, generatePublishedKey, hashApiKey } = require('../lib/api-keys');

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

async function rotateProjectKey() {
  const config = loadConfig();
  const app = await buildApp(config);
  const projectId = requireOption('project-id');

  // --key-type=secret (default) | published
  const keyType = readOption('key-type') || 'secret';
  if (keyType !== 'secret' && keyType !== 'published') {
    throw new Error('--key-type must be "secret" or "published"');
  }

  const newKey = keyType === 'published' ? generatePublishedKey() : generateSecretKey();
  const newKeyHash = hashApiKey(newKey);
  const column = keyType === 'published' ? 'published_key_hash' : 'secret_key_hash';

  try {
    const result = await app.db.query(
      `UPDATE projects
       SET ${column} = $2, updated_at = NOW()
       WHERE project_id = $1
       RETURNING project_id, name, status, updated_at`,
      [projectId, newKeyHash],
    );

    if (!result.rowCount) {
      throw new Error(`Project not found: ${projectId}`);
    }

    const row = result.rows[0];
    console.log(`Project ${keyType} key rotated successfully.`);
    console.log(`project_id:  ${row.project_id}`);
    console.log(`name:        ${row.name}`);
    console.log(`status:      ${row.status}`);
    console.log(`updated_at:  ${row.updated_at.toISOString()}`);
    console.log(`${keyType}_key: ${newKey}`);
  } finally {
    await app.close();
  }
}

rotateProjectKey().catch((error) => {
  console.error('Project key rotation failed.');
  console.error(error);
  process.exit(1);
});
