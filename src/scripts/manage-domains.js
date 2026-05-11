'use strict';

const buildApp = require('../app');
const { loadConfig } = require('../config');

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

async function manageDomains() {
  const config = loadConfig();
  const app = await buildApp(config);
  const projectId = requireOption('project-id');
  const action = requireOption('action'); // add | remove | list

  if (!['add', 'remove', 'list'].includes(action)) {
    throw new Error('--action must be "add", "remove", or "list"');
  }

  try {
    if (action === 'list') {
      const result = await app.db.query(
        `SELECT allowed_domains FROM projects WHERE project_id = $1`,
        [projectId],
      );
      if (!result.rowCount) throw new Error(`Project not found: ${projectId}`);
      const domains = result.rows[0].allowed_domains;
      if (domains.length === 0) {
        console.log('No domain restrictions — published key allows all origins.');
      } else {
        console.log('Allowed domains:');
        domains.forEach((d) => console.log(`  ${d}`));
      }
      return;
    }

    const domain = requireOption('domain');

    const sqlFn = action === 'add' ? 'array_append' : 'array_remove';
    const result = await app.db.query(
      `UPDATE projects
       SET allowed_domains = ${sqlFn}(allowed_domains, $2), updated_at = NOW()
       WHERE project_id = $1
       RETURNING allowed_domains`,
      [projectId, domain],
    );

    if (!result.rowCount) throw new Error(`Project not found: ${projectId}`);

    const domains = result.rows[0].allowed_domains;
    console.log(`Domain "${domain}" ${action === 'add' ? 'added' : 'removed'} successfully.`);
    console.log(`Current allowed domains: ${domains.length ? domains.join(', ') : '(none — allows all origins)'}`);
  } finally {
    await app.close();
  }
}

manageDomains().catch((error) => {
  console.error('Domain management failed.');
  console.error(error);
  process.exit(1);
});
