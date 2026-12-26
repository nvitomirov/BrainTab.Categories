import process from 'node:process';
import { startPilotTls } from './pilot-tls.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';

// Share only the loopback of the disposable Web service. No Docker socket,
// host network, retained browser profile or runner credentials.
const relay = await startPilotTls(80, '/pilot');
try {
  const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
  const child = spawn(process.execPath, [cli, 'test', ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, E2E_URL: 'http://127.0.0.1', PILOT_HTTPS: relay.url },
  });
  const [status] = await once(child, 'exit');
  process.exitCode = status ?? 1;
} finally {
  relay.close();
}
