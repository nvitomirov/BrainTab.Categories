import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isReady } from './deploy-render.mjs';
import { cleanupGame, eventually, smokeGame, verifyBuildTuple, verifyPersistedGame, verifyStaticSite } from './smoke-render.mjs';

const image = process.env.BRAINTAB_TEST_IMAGE || 'categories-render:test';
const revision = process.env.DEPLOY_REVISION || 'a'.repeat(40);
const prefix = 'categories-render-' + crypto.randomUUID().slice(0, 8);
const postgres = prefix + '-db';
const api = prefix + '-api';
const customApi = prefix + '-custom-api';
const password = crypto.randomUUID();
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120_000 });
let origin;
let state;

async function startApi(name, ...options) {
  docker('run', '-d', '--name', name, '--network', prefix, '--memory', '512m', '--cpus', '0.5',
    '-p', '127.0.0.1::8080', '-e', 'BRAINTAB_POSTGRESQL=Host=postgres;Database=postgres;Username=categories_app;Maximum Pool Size=10',
    '-e', `BRAINTAB_POSTGRES_PASSWORD=${password}`, ...options, image);
  const url = 'http://' + docker('port', name, '8080/tcp').trim();
  await eventually(() => isReady(url, revision));
  return url;
}

async function verifyLanguage(url, headers, expected) {
  const response = await fetch(url, { headers });
  assert.equal(response.status, 200);
  assert.ok((await response.text()).includes(`data-default-language="${expected}"`),
    `Expected ${expected} for ${JSON.stringify(headers)}`);
}

try {
  const ca = docker('run', '--rm', '--entrypoint', 'sha256sum', image, '/app/supabase-ca.crt');
  assert.equal(ca.split(' ')[0], '700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7',
    'The application user must be able to read the verified Supabase root certificate');
  console.log('Starting an isolated PostgreSQL database for the deployment image.');
  docker('network', 'create', prefix);
  docker('run', '-d', '--name', postgres, '--network', prefix, '--network-alias', 'postgres',
    '-e', `POSTGRES_PASSWORD=${password}`, 'postgres:17-alpine');
  await eventually(() => {
    try { docker('exec', postgres, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'); return true; } catch { return false; }
  });
  const connection = 'Host=postgres;Database=postgres;Username=postgres';
  const migration = ['run', '--rm', '--network', prefix, '-e', `BRAINTAB_POSTGRESQL=${connection}`,
    '-e', `BRAINTAB_POSTGRES_PASSWORD=${password}`, image, 'migrate'];
  docker(...migration);
  docker(...migration);
  const sql = 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;\n' +
    readFileSync(new URL('../deploy/supabase/bootstrap.sql', import.meta.url), 'utf8') +
    `\nALTER ROLE categories_app PASSWORD '${password}';`;
  execFileSync('docker', ['exec', '-i', postgres, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, stdio: ['pipe', 'pipe', 'pipe'], timeout: 30_000 });
  const user = docker('image', 'inspect', image, '--format', '{{.Config.User}}').trim();
  assert.ok(user && user !== 'root' && user !== '0', 'Deployment image must run as a non-root user');
  origin = await startApi(api);
  await verifyStaticSite(origin, revision);
  await verifyBuildTuple(origin);
  const headers = { 'CF-IPCountry': 'RS', 'CloudFront-Viewer-Country': 'DE' };
  await verifyLanguage(origin, headers, 'sr-Latn');
  console.log('Checking two independent sessions, round transitions and live notifications.');
  state = await smokeGame(origin);
  console.log('Restarting the API and checking persisted identities and room state.');
  docker('restart', api);
  origin = 'http://' + docker('port', api, '8080/tcp').trim();
  await eventually(() => isReady(origin, revision));
  await verifyBuildTuple(origin);
  await verifyPersistedGame(origin, state);
  console.log('Checking a different country header with the same image.');
  const customOrigin = await startApi(customApi, '-e', 'Deployment__CountryHeader=CloudFront-Viewer-Country');
  await verifyLanguage(customOrigin, headers, 'en');
  await verifyLanguage(customOrigin, { 'CloudFront-Viewer-Country': 'rs' }, 'sr-Latn');
  await verifyLanguage(customOrigin, { 'CF-IPCountry': 'RS' }, 'en');
  console.log('Deployment image passed with 512 MB RAM, including restart and session persistence.');
} catch (error) {
  try { console.error(docker('logs', '--tail', '30', api)); } catch { /* The container may not exist yet. */ }
  throw error;
} finally {
  if (state && origin) await cleanupGame(origin, state);
  for (const container of [customApi, api, postgres]) {
    try { docker('rm', '-f', container); } catch { /* Remove only this run's named containers. */ }
  }
  try { docker('network', 'rm', prefix); } catch { /* Already removed or never created. */ }
}
