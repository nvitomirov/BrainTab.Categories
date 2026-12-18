import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createReadStream, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const prefix = 'categories-drill-' + randomUUID();
const socket = prefix + '-socket';
const label = 'categories.drill=' + process.pid;
const isolated = ['--pull=never', '--network=none', '--log-driver=none', '--label', label];
const timeout = 300_000;
const execute = promisify(execFile);
const controller = new AbortController();
const { signal } = controller;
process.on('SIGINT', () => controller.abort('SIGINT'));
process.on('SIGTERM', () => controller.abort('SIGTERM'));

async function docker(args, options = {}) {
  const result = execute('docker', args, { timeout, signal: options.signal });
  result.child.stdin.on('error', () => result.child.kill());
  result.child.stdin.end(options.input);
  return (await result).stdout.trim();
}

// Let Docker finish registering resources before cleanup. Long-running clients
// can then be interrupted without racing a container that is still being created.
async function runClient(name, args) {
  signal.throwIfAborted();
  await docker(['create', ...isolated, '--rm', '--name', name, ...args]);
  signal.throwIfAborted();
  return docker(['start', '--attach', name], { signal });
}

function externalFile(path) {
  const file = realpathSync(path);
  const fromRoot = relative(root, file);
  if ((!isAbsolute(fromRoot) && !fromRoot.startsWith('..' + sep)) ||
      file.includes(',') || !statSync(file).isFile()) throw new Error('Invalid private input');
  return file;
}

async function verify(folder) {
  const dump = externalFile(join(folder, 'categories.dump.age'));
  const read = name => readFileSync(externalFile(join(folder, name)), 'utf8').trim();
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(dump, { signal })) hash.update(chunk);
  if (read('categories.dump.age.sha256') !== hash.digest('hex') + '  categories.dump.age')
    throw new Error('Checksum mismatch');
  const info = /^revision=([a-f0-9]{40})\r?\ncreated_utc=(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)\r?\nschema=public\r?\nformat=pg_dump-custom$/
    .exec(read('backup-info.txt'));
  if (!info || !Number.isFinite(Date.parse(info[2]))) throw new Error('Invalid metadata');
  return { dump, targetRevision: info[1], exportCompletedUtc: info[2] };
}

async function cleanup() {
  // A timed-out Docker client can leave its container behind.
  const containers = await docker(['ps', '-aq', '--filter', 'name=^/' + prefix + '($|-)', '--filter', 'label=' + label]);
  if (containers) await docker(['rm', '-fv', ...containers.split(/\s+/)]);
  if (await docker(['volume', 'ls', '-q', '--filter', 'name=^' + socket + '$', '--filter', 'label=' + label]))
    await docker(['volume', 'rm', socket]);
}

let stage = 'arguments (expected backup directory, identity file, application revision and helper image ID)';
let startedDocker = false;
async function drill(folder, identity, revision, helperImage, ...extra) {
  const start = performance.now();
  if (!folder || !identity || extra.length || !/^(test|[a-f0-9]{40})$/.test(revision)) throw new Error();
  stage = 'trusted helper image verification';
  if (!/^sha256:[a-f0-9]{64}$/.test(helperImage) ||
      await docker(['image', 'inspect', '--format', '{{.Id}}', helperImage], { signal }) !== helperImage)
    throw new Error();
  stage = 'SHA-256 or backup metadata verification';
  const { dump, targetRevision, exportCompletedUtc } = await verify(folder);
  stage = 'offline identity file check';
  const key = externalFile(identity);
  const helper = ['--read-only',
    '--mount', 'type=bind,src=' + key + ',dst=/identity,readonly',
    '--mount', 'type=bind,src=' + dump + ',dst=/encrypted,readonly'];
  startedDocker = true;
  stage = 'decryption or archive inspection';
  // Consume the remaining bytes after the table of contents to catch truncation.
  const major = await runClient(prefix + '-inspect', [...helper, '--entrypoint', 'bash', helperImage, '-euo', 'pipefail', '-c',
    'age -d -i /identity /encrypted | { pg_restore --list | sed -n "s/^;.*Dumped from database version: \\([0-9]*\\).*/\\1/p"; cat >/dev/null; }']);
  stage = 'PostgreSQL version check';
  if (major !== '17') throw new Error();
  stage = 'isolated PostgreSQL startup';
  signal.throwIfAborted();
  await docker(['volume', 'create', '--label', label, socket]);
  signal.throwIfAborted();
  await docker(['run', ...isolated, '-d', '--name', prefix, '--tmpfs', '/var/lib/postgresql/data:rw,size=1g',
    '-v', socket + ':/var/run/postgresql', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:17-alpine']);
  for (let i = 0; ; i++) {
    try {
      await docker(['exec', prefix, 'pg_isready', '-U', 'postgres', '-h', '127.0.0.1'], { signal });
      break;
    } catch (error) {
      if (i >= 60) throw error;
      await delay(500, undefined, { signal });
    }
  }
  stage = 'public schema restore';
  // Keep the binary pipe inside Linux. Only the client sees the read-only identity.
  await runClient(prefix + '-restore', [...helper, '-v', socket + ':/var/run/postgresql:ro',
    '--entrypoint', 'bash', helperImage, '-euo', 'pipefail', '-c',
    'age -d -i /identity /encrypted | pg_restore -h /var/run/postgresql -U postgres -d postgres ' +
    '--schema=public --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction']);
  stage = 'migration history and runtime grants';
  const sql = readFileSync(join(root, 'deploy/supabase/bootstrap.sql'), 'utf8');
  const input =
    'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;\n' + sql +
    '\nSET ROLE categories_app;\n' +
    "SELECT NOT has_schema_privilege('public', 'CREATE') AND " +
    "has_table_privilege('public.\"__EFMigrationsHistory\"', 'SELECT') AND " +
    "NOT has_table_privilege('public.\"__EFMigrationsHistory\"', 'INSERT, UPDATE, DELETE');";
  const access = await docker(['exec', '-i', prefix, 'psql', '-XqAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input, signal });
  if (access !== 't') throw new Error();
  stage = 'migration compatibility or application read (requires application data)';
  const lastMigration = await runClient(prefix + '-probe', [
    '-v', socket + ':/var/run/postgresql:ro', 'categories-recovery:' + revision]);
  if (!/^\d{14}_[a-z0-9_]+$/i.test(lastMigration)) throw new Error();
  return { targetRevision, exportCompletedUtc, postgresMajor: Number(major), applicationRevision: revision,
    lastMigration, applicationRead: true, recoverySeconds: Math.ceil(performance.now() - start) / 1000 };
}

let report;
try {
  report = await drill(...process.argv.slice(2));
} catch {
  // Subprocess errors can contain connection details, file paths or restored rows.
  if (!signal.aborted) console.error('Recovery failed at ' + stage + '.');
  process.exitCode = 1;
} finally {
  if (startedDocker) {
    try { await cleanup(); } catch {
      console.error('Check Docker resources for ' + prefix + ' after cleanup failure.');
      process.exitCode = 1;
    }
  }
}
if (signal.aborted) {
  console.error('Recovery interrupted by ' + signal.reason + '.');
  process.exitCode = signal.reason === 'SIGINT' ? 130 : 143;
}
if (!process.exitCode) console.log(JSON.stringify({ ...report, cleanup: true }));
