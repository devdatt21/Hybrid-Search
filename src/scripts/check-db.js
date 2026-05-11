'use strict';

const buildApp = require('../app');
const { loadConfig } = require('../config');

async function checkDatabase() {
  const config = loadConfig();
  const app = await buildApp(config);

  try {
    const result = await app.db.query('SELECT NOW() AS now');
    console.log('Database connection OK:', result.rows[0].now.toISOString());
  } finally {
    await app.close();
  }
}

checkDatabase().catch((error) => {
  console.error('Database connection failed.');
  console.error(error);
  process.exit(1);
});
