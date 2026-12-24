const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { constants } = require('node:os');
const { Client } = require('pg');

function runPlaywright(databaseUrl) {
  const child = spawn(process.execPath, [
    require.resolve('@playwright/test/cli'),
    'test',
    ...process.argv.slice(2),
  ], {
    env: { ...process.env, STUDIEBERRY_E2E_DATABASE_URL: databaseUrl },
    stdio: 'inherit',
  });
  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve(code ?? 128 + constants.signals[signal]));
  }).finally(() => {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  });
}

async function main() {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) return runPlaywright('');

  const schema = 'studieberry_e2e_' + randomUUID().replaceAll('-', '');
  const databaseUrl = new URL(connectionString);
  databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
  const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    await client.query(`CREATE SCHEMA ${schema}`);
    try {
      return await runPlaywright(databaseUrl.href);
    } finally {
      await client.query(`DROP SCHEMA ${schema} CASCADE`);
    }
  } finally {
    await client.end();
  }
}

main().then((code) => {
  process.exitCode = code;
}).catch((error) => {
  const code = typeof error.code === 'string' ? ` (${error.code})` : '';
  console.error(`Could not run StudieBerry browser tests${code}. Check the test PostgreSQL connection and schema permissions.`);
  process.exitCode = 1;
});
