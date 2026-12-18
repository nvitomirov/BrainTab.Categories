import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const manifest = 'release-manifest.json';
const backendFile = 'src/VERSION.backend';
const web = 'src/BrainTab.Categories.Web/';
const packageFile = web + 'package.json';
const lockFile = web + 'package-lock.json';
const targets = ['release', 'backend', 'frontend'];
const levels = ['none', 'patch', 'minor', 'breaking'];

function parse(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(version)) {
    throw new Error(`Expected a stable X.Y.Z version, received ${JSON.stringify(version)}`);
  }
  return version.split('.').map(BigInt);
}

export function compareVersions(a, b) {
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  return 0;
}

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object');
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`Unknown field: ${key}`);
  }
}

function validate(tuple) {
  fields(tuple, targets);
  for (const key of targets) parse(tuple[key]);
  return tuple;
}

function bump(version, impact, promote) {
  const [major, minor, patch] = parse(version);
  if (promote) {
    if (major !== 0n) throw new Error('Only 0.x versions can be promoted to 1.0.0');
    return '1.0.0';
  }
  if (impact === 'breaking' && major > 0n) return `${major + 1n}.0.0`;
  if (impact === 'minor' || impact === 'breaking') return `${major}.${minor + 1n}.0`;
  if (impact === 'patch') return `${major}.${minor}.${patch + 1n}`;
  return version;
}

// Only reviewed full reverts of earlier changes in this release can cancel an impact.
function activeChanges(changes) {
  const seen = new Set();
  const active = new Map();
  for (const change of changes) {
    fields(change, ['id', 'backend', 'frontend', 'product', 'reverts']);
    const { id } = change;
    if (typeof id !== 'string' || !id.trim() || id.trim() !== id || seen.has(id)) {
      throw new Error('Each change needs a distinct non-empty id');
    }
    seen.add(id);
    if (Object.hasOwn(change, 'reverts')) {
      if (Object.keys(change).length !== 2 || !active.delete(change.reverts)) {
        throw new Error(`Invalid or ambiguous revert: ${id}`);
      }
      continue;
    }
    if (Object.keys(change).length === 1) throw new Error(`Missing impact: ${id}`);
    for (const [key, value] of Object.entries(change)) {
      if (key !== 'id' && !levels.includes(value)) throw new Error(`Invalid ${key} impact: ${id}`);
    }
    active.set(id, change);
  }
  return active.values();
}

export function calculate(input) {
  fields(input, ['baseline', 'changes', 'promote']);
  const { baseline, changes, promote = [] } = input;
  validate(baseline);
  if (!Array.isArray(changes)) throw new Error('Expected a changes array');
  if (!Array.isArray(promote) || new Set(promote).size !== promote.length ||
      promote.some(key => !targets.includes(key))) throw new Error('Invalid promotion targets');

  const rank = { backend: 0, frontend: 0, product: 0 };
  for (const change of activeChanges(changes)) {
    for (const key of Object.keys(rank)) rank[key] = Math.max(rank[key], levels.indexOf(change[key]));
  }
  const componentPromotion = promote.includes('backend') || promote.includes('frontend');
  const product = Math.max(rank.product, rank.backend, rank.frontend, componentPromotion ? levels.indexOf('breaking') : 0);
  return {
    release: bump(baseline.release, levels[product], promote.includes('release')),
    backend: bump(baseline.backend, levels[rank.backend], promote.includes('backend')),
    frontend: bump(baseline.frontend, levels[rank.frontend], promote.includes('frontend')),
  };
}

// JSON.parse silently keeps the last duplicate. Inspect object keys before trusting a version.
function readJson(path) {
  const raw = readFileSync(path, 'utf8');
  const data = JSON.parse(raw);
  const scopes = [];
  for (const [token] of raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      if (scopes.at(-1).has(key)) throw new Error(`Duplicate key ${key} in ${path}`);
      scopes.at(-1).add(key);
    }
  }
  return data;
}

function inputs(root) {
  const versions = validate(readJson(join(root, manifest)));
  const backend = readFileSync(join(root, backendFile), 'utf8').replace(/\r?\n$/, '');
  const pkg = readJson(join(root, packageFile));
  const lock = readJson(join(root, lockFile));
  if (versions.backend !== backend) throw new Error(`${backendFile} disagrees with ${manifest}`);
  if (versions.frontend !== pkg.version) throw new Error(`${packageFile} disagrees with ${manifest}`);
  if (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) {
    throw new Error(`Both root versions in ${lockFile} must match ${packageFile}`);
  }
  return { versions, pkg, lock };
}

export function check(root) {
  return inputs(root).versions;
}

export function prepare(root, input, write = false) {
  const { versions, pkg, lock } = inputs(root);
  const next = calculate(input);
  const matches = tuple => targets.every(key => tuple[key] === versions[key]);
  if (matches(next)) return next;
  if (!matches(input.baseline)) throw new Error('Checkout differs from both baseline and candidate');

  if (write) {
    const save = (file, data) => {
      const path = join(root, file);
      const newline = readFileSync(path, 'utf8').includes('\r\n') ? '\r\n' : '\n';
      const value = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
      writeFileSync(path, value.replaceAll('\n', newline) + newline);
    };
    if (versions.backend !== next.backend) save(backendFile, next.backend);
    if (versions.frontend !== next.frontend) {
      pkg.version = lock.version = lock.packages[''].version = next.frontend;
      save(packageFile, pkg);
      save(lockFile, lock);
    }
    save(manifest, next);
  }
  return next;
}

if (import.meta.main) {
  try {
    const [command, path, flag, ...extra] = process.argv.slice(2);
    const root = process.cwd();
    if (command === 'check' && path === undefined) {
      console.log(JSON.stringify(check(root)));
    } else if (command === 'prepare' && path && (flag === undefined || flag === '--write') && !extra.length) {
      console.log(JSON.stringify(prepare(root, readJson(path), flag === '--write')));
    } else {
      throw new Error('Usage: node scripts/version.mjs check | prepare <changes.json> [--write]');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
