'use strict';

const fs = require('fs/promises');
const path = require('path');
const buildApp = require('../app');
const { loadConfig } = require('../config');

const migrationsDirectory = path.join(__dirname, '../../migrations');

async function ensureMigrationsTable(app) {
  await app.db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id BIGSERIAL PRIMARY KEY,
      filename TEXT NOT NULL UNIQUE,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function getAppliedMigrations(app) {
  const result = await app.db.query('SELECT filename FROM schema_migrations');
  return new Set(result.rows.map((row) => row.filename));
}

async function runMigration(app, filename) {
  const fullPath = path.join(migrationsDirectory, filename);
  const sql = await fs.readFile(fullPath, 'utf8');

  await app.db.query('BEGIN');

  try {
    await app.db.query(sql);
    await app.db.query(
      'INSERT INTO schema_migrations (filename) VALUES ($1)',
      [filename],
    );
    await app.db.query('COMMIT');
    console.log(`Applied migration: ${filename}`);
  } catch (error) {
    await app.db.query('ROLLBACK');
    throw error;
  }
}

async function migrate() {
  const config = loadConfig();
  const app = await buildApp(config);

  try {
    await ensureMigrationsTable(app);

    const appliedMigrations = await getAppliedMigrations(app);
    const filenames = (await fs.readdir(migrationsDirectory))
      .filter((filename) => filename.endsWith('.sql'))
      .sort();

    for (const filename of filenames) {
      if (appliedMigrations.has(filename)) {
        console.log(`Skipping migration: ${filename}`);
        continue;
      }

      await runMigration(app, filename);
    }

    console.log('Database migrations are up to date.');
  } finally {
    await app.close();
  }
}

migrate().catch((error) => {
  console.error('Migration run failed.');
  console.error(error);
  process.exit(1);
});
