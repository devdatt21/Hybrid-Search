'use strict';

const { Pool } = require('pg');

async function registerDatabase(app, config) {
  const pool = new Pool({
    connectionString: config.databaseUrl,
  });

  await pool.query('SELECT 1');

  app.decorate('db', pool);

  app.addHook('onClose', async () => {
    await pool.end();
  });
}

module.exports = {
  registerDatabase,
};
