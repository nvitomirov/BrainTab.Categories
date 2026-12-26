import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { rmSync } from 'node:fs';
import { browserArguments, createPilotCertificates } from './pilot-tls.mjs';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { composeFiles } from './e2e-compose.mjs';
import { serviceTimeline } from './e2e-logs.mjs';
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
  const capture = command === 'port' || command === 'logs' || command === 'ps';
  const result = spawnSync('docker', ['compose', '-p', project, ...composeFiles(process.env.E2E_APP_ROOT),
    command, ...args], { env, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit' });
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
  const pilot = process.env.PILOT_BROWSERS === 'true';
  const directory = pilot ? createPilotCertificates() : undefined;
  try {
    const args = process.argv.slice(2);
    const child = directory
      ? spawn('docker', browserArguments(compose('ps', '-q', 'web'), process.cwd(), directory,
        createRequire(import.meta.url)('@playwright/test/package.json').version, args), { stdio: 'inherit' })
      : spawn(process.execPath, [cli, 'test', ...args], {
        stdio: 'inherit', env: { ...process.env, E2E_URL: url },
      });
    const [status] = await once(child, 'exit');
    process.exitCode = status ?? 1;
  } finally {
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
} catch (error) {
  process.exitCode = 1;
  throw error;
} finally {
  try {
    if (process.exitCode) {
      const logs = compose('logs', '--timestamps', '--no-color', '--tail', '150', 'api', 'web', 'migrate');
      console.error('Service log timeline (UTC):', serviceTimeline(logs).join('\n'));
    }
  } catch {
    console.error('Service logs unavailable for ' + project);
  } finally {
    compose('down', '--volumes');
  }
}
