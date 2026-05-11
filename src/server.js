'use strict';

const buildApp = require('./app');
const { loadConfig } = require('./config');

const start = async () => {
  const config = loadConfig();
  const app = await buildApp(config);

  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
};

start();
