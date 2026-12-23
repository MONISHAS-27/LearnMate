const { spawn } = require('node:child_process');
const { constants } = require('node:os');
const { resolve } = require('node:path');

const root = resolve(__dirname, '..');
const args = ['--env-file-if-exists=.env'];
const nodeOptions = [process.env.NODE_OPTIONS];

if (process.versions.node.startsWith('22.12.')) {
  nodeOptions.push('--experimental-sqlite');
}
if (process.allowedNodeEnvironmentFlags.has('--use-env-proxy')) {
  nodeOptions.push('--use-env-proxy');
}

if (process.argv[2] === '--watch') {
  args.push('node_modules/tsx/dist/cli.mjs', 'watch', '--tsconfig', 'apps/api/tsconfig.json', 'apps/api/src/main.ts');
} else {
  args.push('apps/api/dist/main.js');
}

const api = spawn(process.execPath, args, {
  cwd: root,
  env: { ...process.env, NODE_OPTIONS: nodeOptions.filter(Boolean).join(' ') },
  stdio: 'inherit',
});
api.on('error', (error) => {
  console.error('Unable to start the StudieBerry API:', error.message);
  process.exitCode = 1;
});
api.on('exit', (code, signal) => {
  process.exitCode = code ?? 128 + constants.signals[signal];
});

process.on('SIGINT', () => api.kill('SIGINT'));
process.on('SIGTERM', () => api.kill('SIGTERM'));
