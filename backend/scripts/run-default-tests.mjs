import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = JSON.parse(readFileSync(path.join(backendRoot, 'scripts/default-backend-tests.json'), 'utf8'));
const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=1', ...files], {
  cwd: backendRoot,
  stdio: 'inherit',
  env: process.env,
});
process.exit(result.status ?? 1);
