import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const project = 'braintab-categories-e2e-' + randomBytes(6).toString('hex');
const env = {
  ...process.env,
  COMPOSE_DISABLE_ENV_FILE: '1',
  COMPOSE_PROJECT_NAME: project,
  POSTGRES_VOLUME_EXTERNAL: 'false',
  POSTGRES_VOLUME_NAME: project + '_postgres-data',
  POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
};

function compose(command, ...args) {
  const capture = command === 'port' || command === 'logs';
  const result = spawnSync('docker', ['compose', '-p', project, '-f', '../../docker/compose.yaml',
    '-f', '../../docker/compose.e2e.yaml', command, ...args], { env, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Docker Compose ' + command + ' failed for ' + project);
  return result.stdout?.trim();
}

// The Web health check only probes static files. A fresh client must also reach the API.
async function waitForProfile(url) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await globalThis.fetch(url + '/api/profile', {
      redirect: 'manual', signal: globalThis.AbortSignal.timeout(2000),
    }).catch(() => null);
    await response?.body?.cancel();
    if (response?.status === 401) return;
    await delay(1000);
  }
  throw new Error('The isolated Web proxy did not return HTTP 401 for the anonymous profile.');
}

console.log('Disposable Compose project: ' + project);
try {
  compose('up', '--build', '--wait', '--wait-timeout', '150', 'web');
  const address = compose('port', 'web', '80');
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error('Unexpected Web binding');
  const url = 'http://' + address;
  await waitForProfile(url);
  const result = spawnSync(process.execPath, [cli, 'test', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, E2E_URL: url } });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} catch (error) {
  process.exitCode = 1;
  throw error;
} finally {
  try {
    if (process.exitCode) {
      // Allow only service names, timestamps and severity. Never publish raw log lines.
      const logs = compose('logs', '--timestamps', '--no-color', '--tail', '150', 'api', 'web', 'migrate');
      const safe = logs.split('\n').flatMap(line => {
        const match = /^(api|web|migrate)-\d+\s+\| (\d{4}-[\dT:.Z-]+) (warn|fail|crit|info|error|fatal)\b/i.exec(line);
        return match ? [match.slice(1).join(' ')] : [];
      });
      console.error('Service log timeline (UTC):', safe.join('\n'));
    }
  } finally {
    compose('down', '--volumes');
  }
}
