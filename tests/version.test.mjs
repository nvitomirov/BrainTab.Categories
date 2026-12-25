import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { check, prepare, compareVersions, calculate } from '../scripts/version.mjs';

const script = fileURLToPath(new URL('../scripts/version.mjs', import.meta.url));
const manifest = 'release-manifest.json';
const backend = 'src/VERSION.backend';
const web = 'src/BrainTab.Categories.Web/';
const pkg = web + 'package.json';
const lock = web + 'package-lock.json';
const tuple = (release, backend, frontend) => ({ release, backend, frontend });
const initial = tuple('0.1.0', '0.1.0', '0.1.0');

test('the checkout has one consistent product, backend and frontend tuple', () => {
  const { release, backend: be, frontend } = JSON.parse(readFileSync(manifest));
  assert.equal(readFileSync(backend, 'utf8').trim(), be);
  assert.equal(JSON.parse(readFileSync(pkg)).version, frontend);
  const npm = JSON.parse(readFileSync(lock));
  assert.equal(npm.version, frontend);
  assert.equal(npm.packages[''].version, frontend);
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [script, 'check'])), tuple(release, be, frontend));
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'categories-versions-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, web), { recursive: true });
  const put = (file, value) => writeFileSync(join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
  const get = file => readFileSync(join(root, file), 'utf8');
  put(manifest, initial);
  put(backend, '0.1.0\r\n');
  put(pkg, { version: '0.1.0', scripts: { test: 'test' } });
  put(lock, { version: '0.1.0', packages: { '': { version: '0.1.0' }, 'node_modules/x': { version: '0.1.0' } } });
  return { root, put, get, snapshot: () => [manifest, backend, pkg, lock].map(get) };
}

test('strict stable versions and numeric ordering', () => {
  for (const bad of ['v0.1.0', '01.2.3', '1.0', '-1.0.0', '1.0.0-rc.1', '1.0.0+meta', '1.0.0\n', null, 1]) {
    assert.throws(() => compareVersions(bad, '0.1.0'));
  }
  assert.ok(compareVersions('0.10.0', '0.9.11') > 0);
  assert.ok(compareVersions('1.0.9', '1.0.10') < 0);
  assert.equal(compareVersions('1.1.1', '1.1.1'), 0);
});

test('reject missing, malformed, duplicate or drifting inputs before writing', t => {
  const { root, put, snapshot } = fixture(t);
  for (const [path, bad] of [
    [manifest, { ...initial, release: undefined }], [manifest, { ...initial, backend: '0.2.0' }],
    [manifest, '{"release":"0.1.0","release":"0.1.0","backend":"0.1.0","frontend":"0.1.0"}'],
    [backend, '0.1.0\n0.1.0'], [pkg, '{"version":"0.1.0","version":"0.1.0"}'],
    [pkg, { version: '0.1.1' }], [lock, '{'], [lock, { version: '0.1.0' }],
    [lock, { version: '0.1.1', packages: { '': { version: '0.1.0' } } }],
    [lock, { version: '0.1.0', packages: { '': { version: '0.1.1' } } }],
  ]) {
    const original = readFileSync(join(root, path), 'utf8');
    put(path, bad);
    const before = snapshot();
    assert.throws(() => prepare(root, { baseline: initial, changes: [{ id: 'fix', backend: 'patch' }] }, true));
    assert.deepEqual(snapshot(), before);
    put(path, original);
  }
  rmSync(join(root, backend));
  assert.throws(() => check(root), /VERSION.backend/);
});

test('all six release rows, including mixed and packaging-only changes', t => {
  let baseline = check(fixture(t).root);
  assert.deepEqual(baseline, initial);
  for (const [impact, expected] of [
    [{ frontend: 'patch' }, tuple('0.1.1', '0.1.0', '0.1.1')],
    [{ backend: 'patch' }, tuple('0.1.2', '0.1.1', '0.1.1')],
    [{ frontend: 'minor' }, tuple('0.2.0', '0.1.1', '0.2.0')],
    [{ backend: 'minor', frontend: 'patch' }, tuple('0.3.0', '0.2.0', '0.2.1')],
    [{ product: 'patch' }, tuple('0.3.1', '0.2.0', '0.2.1')],
  ]) {
    baseline = calculate({ baseline, changes: [{ id: 'change', ...impact }] });
    assert.deepEqual(baseline, expected);
  }
});

test('highest impact once, docs and reviewed full reverts', () => {
  const run = (...changes) => calculate({ baseline: initial, changes });
  const fix = { id: 'fix', backend: 'patch' };
  const feature = { id: 'feature', backend: 'minor' };
  const revert = { id: 'undo', reverts: 'feature' };
  assert.deepEqual(run({ id: 'docs', product: 'none' }), initial);
  assert.deepEqual(run(feature, revert), initial);
  assert.deepEqual(run(fix, feature, { ...fix, id: 'another' }, revert), tuple('0.1.1', '0.1.1', '0.1.0'));
  assert.deepEqual(run(feature, fix), tuple('0.2.0', '0.2.0', '0.1.0'));
  for (const bad of [[fix, fix], [revert], [feature, revert, { ...revert, id: 'twice' }],
    [{ id: 'x' }], [{ id: 'x', frontend: 'major' }], [{ id: 'x', backnd: 'patch' }]]) {
    assert.throws(() => run(...bad));
  }
});

test('breaking changes follow each contract and promotion requires explicit targets', () => {
  const changes = [{ id: 'api', backend: 'breaking', frontend: 'breaking' }];
  assert.deepEqual(calculate({ baseline: initial, changes }), tuple('0.2.0', '0.2.0', '0.2.0'));
  const baseline = tuple('1.2.3', '0.5.2', '2.5.0');
  assert.deepEqual(calculate({ baseline, changes }), tuple('2.0.0', '0.6.0', '3.0.0'));
  assert.deepEqual(calculate({ baseline: initial, changes: [], promote: ['release', 'backend'] }),
    tuple('1.0.0', '1.0.0', '0.1.0'));
  assert.throws(() => calculate({ baseline, changes, promote: ['release'] }));
});

test('CLI previews by default, writes deterministically and preserves npm dependencies', t => {
  const { root, get, put, snapshot } = fixture(t);
  const input = { baseline: initial, changes: [{ id: 'ui', frontend: 'minor' }] };
  put('changes.json', input);
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [script, 'prepare', 'changes.json', ...args], { cwd: root }));
  const before = snapshot();
  const expected = tuple('0.2.0', '0.1.0', '0.2.0');
  assert.deepEqual(run(), expected);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(run('--write'), expected);
  assert.deepEqual(check(root), expected);
  assert.equal(get(backend), before[1]);
  assert.equal(JSON.parse(get(lock)).packages['node_modules/x'].version, '0.1.0');
  const after = snapshot();
  run('--write');
  assert.deepEqual(snapshot(), after);
  assert.throws(() => prepare(root, { ...input, baseline: tuple('0.0.1','0.0.1','0.0.1') }, true));
});

test('a backend-only preparation leaves both npm files byte-identical', t => {
  const { root, snapshot } = fixture(t);
  const before = snapshot();
  prepare(root, { baseline: initial, changes: [{ id: 'api', backend: 'minor' }] }, true);
  assert.deepEqual(check(root), tuple('0.2.0', '0.2.0', '0.1.0'));
  assert.deepEqual(snapshot().slice(2), before.slice(2));
});


test('phase 2 wires the release tuple and revision into both build outputs', () => {
  const props = readFileSync('src/Directory.Build.props', 'utf8');
  assert.match(props, /VERSION\.backend/);
  assert.match(props, /InformationalVersion/);

  const vite = readFileSync('src/BrainTab.Categories.Web/vite.config.ts', 'utf8');
  assert.match(vite, /VITE_APP_VERSION/);
  assert.match(vite, /VITE_RELEASE_VERSION/);
  assert.match(vite, /VITE_BUILD_REVISION/);

  const api = readFileSync('src/BrainTab.Categories.Api/Program.cs', 'utf8');
  for (const field of ['releaseVersion', 'backendVersion', 'frontendVersion', 'revision']) {
    assert.match(api, new RegExp(field, 'i'));
  }
});
