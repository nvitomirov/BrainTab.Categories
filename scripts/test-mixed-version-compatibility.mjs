import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isReady } from './deploy-render.mjs';
import {
  compatibilityRecoveryScenarios,
  compatibilityRunPlan,
  observeBrowserRecovery,
} from './mixed-version-compatibility.mjs';
import {
  cleanupGame,
  eventually,
  prepareCompatibilityGame,
  verifyCompatibilityGame,
} from './smoke-render.mjs';

const sourceRevision = process.env.COMPAT_SOURCE_REVISION;
const targetRevision = process.env.DEPLOY_REVISION;
const sourceRoot = resolve(process.env.COMPAT_SOURCE_ROOT ?? '');
const plan = compatibilityRunPlan({ sourceRevision, targetRevision });
const prefix = 'categories-compat-' + crypto.randomUUID().slice(0, 8);
const postgres = prefix + '-db';
const sourceApi = prefix + '-source-api';
const targetApi = prefix + '-target-api';
const assets = prefix + '-assets';
const password = crypto.randomUUID();
const scratch = mkdtempSync(join(tmpdir(), prefix + '-'));
const oldWeb = join(scratch, 'wwwroot');
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 180_000 });
const packageRequire = createRequire(new URL('../src/BrainTab.Categories.Web/package.json', import.meta.url));
const { chromium } = packageRequire('@playwright/test');
const { HubConnectionBuilder, LogLevel } = packageRequire('@microsoft/signalr');
let state;
let origin;
let previousClient;

function runMigration(image) {
  docker('run', '--rm', '--network', prefix,
    '-e', 'BRAINTAB_POSTGRESQL=Host=postgres;Database=postgres;Username=postgres',
    '-e', `BRAINTAB_POSTGRES_PASSWORD=${password}`, image, 'migrate');
}

function applyBootstrap() {
  const sql = 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;\n' +
    readFileSync(new URL('../deploy/supabase/bootstrap.sql', import.meta.url), 'utf8') +
    `\nALTER ROLE categories_app PASSWORD '${password}';`;
  execFileSync('docker', ['exec', '-i', postgres, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, stdio: ['pipe', 'pipe', 'pipe'], timeout: 30_000 });
}

async function startApi(name, image, revision, webRoot, publishedPort) {
  const mount = webRoot ? ['--mount', `type=bind,src=${webRoot},dst=/app/wwwroot,readonly`] : [];
  docker('run', '-d', '--name', name, '--network', prefix, '--memory', '512m', '--cpus', '0.5',
    '-p', publishedPort ? `127.0.0.1:${publishedPort}:8080` : '127.0.0.1::8080',
    '-e', 'BRAINTAB_POSTGRESQL=Host=postgres;Database=postgres;Username=categories_app;Maximum Pool Size=10',
    '-e', `BRAINTAB_POSTGRES_PASSWORD=${password}`, ...mount, image);
  const url = 'http://' + docker('port', name, '8080/tcp').trim();
  await eventually(() => isReady(url, revision));
  return url;
}


async function openPreviousClient(url, game) {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const browserOrigin = new URL(url);
  browserOrigin.hostname = 'localhost';
  const cookie = game.host.cookie.split(';', 1)[0];
  const separator = cookie.indexOf('=');
  assert.ok(separator > 0, 'The synthetic player session must contain a browser cookie.');
  await context.addCookies([{
    name: cookie.slice(0, separator),
    value: cookie.slice(separator + 1),
    url: browserOrigin.origin.replace(/^http:/, 'https:'),
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
  }]);
  await context.addInitScript(tab => sessionStorage.setItem('gameTab', tab), game.host.tab);
  await context.route('**/api/**', async route => {
    const request = route.request();
    const target = new URL(request.url());
    target.hostname = '127.0.0.1';
    const headers = { ...request.headers(), cookie: game.host.cookie };
    delete headers.host;
    delete headers['content-length'];
    try {
      const response = await fetch(target, {
        method: request.method(),
        headers,
        body: request.postData() ?? undefined,
        redirect: 'manual',
      });
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
    } catch {
      await route.fulfill({ status: 503, body: 'API switching' });
    }
  });
  const page = await context.newPage();
  const recovery = observeBrowserRecovery(page);
  await page.goto(new URL(`/room/${game.code}`, browserOrigin).href, { waitUntil: 'domcontentloaded' });
  await recovery.waitForCount(1);
  const snapshot = await page.evaluate(async code => {
    const response = await fetch('/api/rooms/' + code);
    return response.ok ? response.json() : null;
  }, game.code);
  assert.equal(snapshot?.round?.myAnswers?.[0]?.answer, game.answer);
  assert.equal(snapshot?.round?.endsAt, game.deadline);
  const firstAnswer = page.getByRole('textbox').first();
  await firstAnswer.waitFor();
  assert.equal(await firstAnswer.inputValue(), game.answer,
    'The previous client must render the saved private answer before the switch.');
  return {
    browser,
    page,
    recovery,
    navigationCount: await page.evaluate(() => performance.getEntriesByType('navigation').length),
  };
}

async function verifyOpenPreviousClient(client, game) {
  await client.recovery.waitForCount(2);
  let snapshot;
  await eventually(async () => {
    snapshot = await client.page.evaluate(async code => {
      const response = await fetch('/api/rooms/' + code).catch(() => null);
      return response?.ok ? response.json() : null;
    }, game.code);
    return snapshot?.round?.myAnswers?.[0]?.answer === game.answer;
  });
  assert.equal(snapshot.round.endsAt, game.deadline);
  assert.equal(await client.page.getByRole('textbox').first().inputValue(), game.answer,
    'The recovered previous client must keep the private answer visible.');
  assert.equal(await client.page.evaluate(() => performance.getEntriesByType('navigation').length),
    client.navigationCount, 'The previous browser page must not reload during the API switch.');
}


async function rawCommand(url, path, actor, body) {
  return fetch(new URL(path, url), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: actor.cookie,
      'X-Game-Tab': actor.tab,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
}

async function verifyRecoveryMatrix(url, game, evidence) {
  const scenarios = compatibilityRecoveryScenarios();
  const receiptCount = docker('exec', postgres, 'psql', '-U', 'postgres', '-At', '-c',
    `SELECT count(*) FROM room_command_receipts WHERE participant_id = '${evidence.lostResponse.participantId}' AND command_id = '${evidence.lostResponse.commandId}';`).trim();
  assert.equal(receiptCount, '1',
    'A repeated command after a lost response must persist exactly one receipt.');

  const previousTab = { ...game.guest };
  const replacement = { ...game.guest, tab: crypto.randomUUID() };
  const hub = new HubConnectionBuilder().withUrl(new URL('/hubs/game', url).href,
    { headers: { Cookie: replacement.cookie } }).configureLogging(LogLevel.None).build();
  try {
    await hub.start();
    assert.equal((await hub.invoke('TakeOver', game.code, replacement.tab)).subscribed, true);
    const displaced = await rawCommand(url, evidence.replacedTab.path, previousTab, evidence.replacedTab.body);
    assert.equal(displaced.status, 409, 'The displaced tab must not mutate the game.');
    const accepted = await rawCommand(url, evidence.replacedTab.path, replacement, evidence.replacedTab.body);
    assert.equal(accepted.status, 200, 'The replacement tab must retain command access.');

    docker('exec', postgres, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c',
      `UPDATE participant_sessions SET expires_at = now() - interval '1 second' WHERE participant_id = '${replacement.profileId}';`);
    const expired = await rawCommand(url, evidence.replacedTab.path, replacement,
      { ...evidence.replacedTab.body, commandId: crypto.randomUUID() });
    assert.equal(expired.status, 401, 'An expired session must not mutate the game.');
  } finally {
    await hub.stop().catch(() => {});
  }
  return scenarios.map(({ name, expected }) => ({ name, expected, actual: 'passed' }));
}


try {
  assert.ok(sourceRoot && sourceRoot !== resolve(''), 'COMPAT_SOURCE_ROOT must identify the extracted previous release.');
  console.log(`Building previous release ${sourceRevision} and reusing candidate ${targetRevision}.`);
  docker('build', '--build-arg', `BUILD_REVISION=${sourceRevision}`,
    '-f', join(sourceRoot, 'docker/render/Dockerfile'), '-t', plan.sourceImage, sourceRoot);
  docker('tag', process.env.BRAINTAB_TEST_IMAGE || 'categories-render:test', plan.targetImage);

  docker('network', 'create', prefix);
  docker('run', '-d', '--name', postgres, '--network', prefix, '--network-alias', 'postgres',
    '-e', `POSTGRES_PASSWORD=${password}`, 'postgres:17-alpine');
  await eventually(() => {
    try {
      docker('exec', postgres, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres');
      return true;
    } catch {
      return false;
    }
  });

  console.log('Creating representative state with the previous API and browser bundle.');
  runMigration(plan.sourceImage);
  applyBootstrap();
  origin = await startApi(sourceApi, plan.sourceImage, sourceRevision);
  state = await prepareCompatibilityGame(origin);

  console.log('Applying only the candidate migrations to the populated disposable database.');
  docker('stop', sourceApi);
  runMigration(plan.targetImage);
  const migrationId = docker('exec', postgres, 'psql', '-U', 'postgres', '-At', '-c',
    'SELECT "MigrationId" FROM "__EFMigrationsHistory" ORDER BY "MigrationId" DESC LIMIT 1;').trim();
  assert.ok(migrationId, 'The candidate database must record its latest EF migration.');

  console.log('Checking the previous API on the candidate schema.');
  docker('rm', sourceApi);
  origin = await startApi(sourceApi, plan.sourceImage, sourceRevision);
  await verifyCompatibilityGame(origin, state);
  previousClient = await openPreviousClient(origin, state);
  const switchPort = new URL(origin).port;
  docker('stop', sourceApi);

  console.log('Mounting the previous immutable browser bundle over the candidate API image.');
  docker('create', '--name', assets, plan.sourceImage);
  docker('cp', `${assets}:/app/wwwroot/.`, oldWeb);
  docker('rm', assets);
  const expectedHome = readFileSync(join(oldWeb, 'index.html'), 'utf8');
  origin = await startApi(targetApi, plan.targetImage, targetRevision, oldWeb, switchPort);
  assert.equal(await (await fetch(new URL('/', origin))).text(), expectedHome,
    'The candidate API must serve the exact previous browser entry point.');
  await verifyOpenPreviousClient(previousClient, state);
  const compatibilityEvidence = await verifyCompatibilityGame(origin, state, { castVote: true });
  await eventually(async () => await previousClient.page.getByRole('textbox').count() === 0);
  assert.equal(await previousClient.page.evaluate(() => performance.getEntriesByType('navigation').length),
    previousClient.navigationCount, 'The previous client must render the review without a reload.');
  const recoveryScenarios = await verifyRecoveryMatrix(origin, state, compatibilityEvidence);

  console.log(JSON.stringify({
    sourceRevision,
    targetRevision,
    latestMigration: migrationId,
    checks: ['previous API after candidate migration', 'previous client assets and session after candidate API'],
    recoveryScenarios,
  }));
} catch (error) {
  for (const name of [targetApi, sourceApi]) {
    try { console.error(docker('logs', '--tail', '50', name)); } catch { /* Container may not exist. */ }
  }
  throw error;
} finally {
  await previousClient?.browser.close();
  if (state && origin) await cleanupGame(origin, state);
  for (const container of [targetApi, sourceApi, assets, postgres]) {
    try { docker('rm', '-f', container); } catch { /* Remove only this run's containers. */ }
  }
  try { docker('network', 'rm', prefix); } catch { /* Already removed or never created. */ }
  rmSync(scratch, { recursive: true, force: true });
}
