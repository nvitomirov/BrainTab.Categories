import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('encrypted database backups restore correctly and fail closed', { timeout: 360_000 }, async t => {
  const image = process.env.BRAINTAB_BACKUP_TEST_IMAGE || 'categories-backup:test';
  const prefix = 'categories-backup-' + crypto.randomUUID().slice(0, 8);
  const db = prefix + '-db';
  const socket = prefix + '-socket';
  const output = prefix + '-output';
  const keys = prefix + '-keys';
  const password = crypto.randomUUID();
  const revision = 'a'.repeat(40);
  const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 60_000, stdio: 'pipe' });
  const mounts = ['-v', `${socket}:/var/run/postgresql:ro`, '-v', `${output}:/backup`];
  let recipient;
  const backup = (folder, key = recipient, database = 'postgres') => spawnSync('docker', [
    'run', '--rm', '--user', '1000:1000', ...mounts,
    '-e', `PGPASSWORD=${password}`, '-e', `DEPLOY_REVISION=${revision}`,
    '-e', `SUPABASE_PG_CONNECTION=host=/var/run/postgresql dbname=${database} user=postgres`,
    '-e', `BACKUP_AGE_RECIPIENT=${key}`, '-e', `BACKUP_DIRECTORY=/backup/${folder}`, image,
  ], { encoding: 'utf8', timeout: 60_000 });
  const inspectOutput = command => docker('run', '--rm', '-v', `${output}:/backup:ro`, '--entrypoint', 'bash', image, '-c', command);
  try {
    for (const volume of [socket, output, keys]) docker('volume', 'create', volume);
    docker('run', '-d', '--name', db, '-v', `${socket}:/var/run/postgresql`,
      '-e', `POSTGRES_PASSWORD=${password}`, 'postgres:17-alpine');
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        docker('exec', db, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres');
        ready = true;
        break;
      } catch { await new Promise(resolve => setTimeout(resolve, 500)); }
    }
    assert.ok(ready, 'Disposable PostgreSQL did not start');
    docker('exec', db, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c',
      "CREATE TABLE public.backup_probe(payload text); INSERT INTO public.backup_probe VALUES ('backup-test-row');");
    recipient = docker('run', '--rm', '-v', `${keys}:/keys`, '--entrypoint', 'bash', image, '-c',
      'age-keygen -o /keys/identity.txt && age-keygen -y /keys/identity.txt').trim();
    docker('run', '--rm', '-v', `${output}:/backup`, '--entrypoint', 'chown', image, '1000:1000', '/backup');

    await t.test('publishes only ciphertext, checksum and release metadata and restores synthetic rows', () => {
      const result = backup('valid');
      assert.equal(result.status, 0, result.stderr);
      const files = inspectOutput('find /backup/valid -maxdepth 1 -type f -printf "%f\\n"').trim().split('\n').sort();
      assert.deepEqual(files, ['backup-info.txt', 'categories.dump.age', 'categories.dump.age.sha256']);
      const header = inspectOutput('head -c 22 /backup/valid/categories.dump.age');
      assert.match(header, /^age-encryption.org\/v1/);
      assert.match(inspectOutput('cat /backup/valid/backup-info.txt'), new RegExp(`revision=${revision}`));
      docker('exec', db, 'createdb', '-U', 'postgres', 'restored');
      const restored = docker('run', '--rm', ...mounts, '-v', `${keys}:/keys:ro`,
        '-e', `PGPASSWORD=${password}`, '--entrypoint', 'bash', image, '-c',
        'set -euo pipefail; cd /backup/valid; sha256sum --check categories.dump.age.sha256 >/dev/null; ' +
        'age --decrypt -i /keys/identity.txt categories.dump.age | ' +
        'pg_restore --exit-on-error --clean --if-exists --no-owner --no-privileges -h /var/run/postgresql -U postgres -d restored; ' +
        'psql -h /var/run/postgresql -U postgres -d restored -Atc "SELECT payload FROM public.backup_probe"');
      assert.equal(restored.trim(), 'backup-test-row');
    });

    await t.test('rejects missing and invalid recipients before producing a final archive', () => {
      for (const [folder, key] of [['missing-key', ''], ['invalid-key', 'not-an-age-recipient']]) {
        const result = backup(folder, key);
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, folder === 'missing-key' ? /BACKUP_AGE_RECIPIENT/ : /age:/);
        inspectOutput(`test ! -e /backup/${folder}/categories.dump.age`);
      }
    });

    await t.test('backs up a new empty project before its first migration', () => {
      docker('exec', db, 'createdb', '-U', 'postgres', 'empty_initial');
      const result = backup('empty-initial', recipient, 'empty_initial');
      assert.equal(result.status, 0, result.stderr);
      inspectOutput('test -s /backup/empty-initial/categories.dump.age');
    });

    await t.test('a failed database export cannot publish an encrypted partial dump', () => {
      const result = backup('failed-export', recipient, 'missing_database');
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /missing_database/);
      inspectOutput('test ! -e /backup/failed-export/categories.dump.age');
      inspectOutput('test -z "$(find /backup/failed-export -mindepth 1 -print -quit)"');
    });

    await t.test('a different private key cannot decrypt the archive', () => {
      docker('run', '--rm', '-v', `${keys}:/keys`, '--entrypoint', 'age-keygen', image, '-o', '/keys/wrong-key.txt');
      const result = spawnSync('docker', ['run', '--rm', '-v', `${keys}:/keys:ro`, '-v', `${output}:/backup:ro`,
        '--entrypoint', 'age', image, '--decrypt', '-i', '/keys/wrong-key.txt', '/backup/valid/categories.dump.age'],
      { encoding: 'utf8', timeout: 30_000 });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /no identity matched|failed to decrypt/i);
    });

    await t.test('the recovery drill verifies a migrated application snapshot and cleans up', async t => {
      const dir = mkdtempSync(join(tmpdir(), 'categories-drill-'));
      const dump = join(dir, 'categories.dump.age');
      const checksum = dump + '.sha256';
      const identity = join(dir, 'identity.txt');
      const helperId = docker('image', 'inspect', '--format', '{{.Id}}', image).trim();
      const args = (key, id) => ['scripts/restore-database.mjs', dir, key, 'test', id];
      const drill = (key = identity, id = helperId) => {
        const result = spawnSync(process.execPath, args(key, id),
          { encoding: 'utf8', timeout: 90_000, env: { ...process.env, DATABASE_URL: 'invalid-target',
            BRAINTAB_BACKUP_TEST_IMAGE: 'untrusted:must-not-run' } });
        assert.ifError(result.error);
        assert.doesNotMatch(result.stdout + result.stderr, /AGE-SECRET-KEY|private-test-player|identity\.txt/);
        const filter = 'label=categories.drill=' + result.pid;
        assert.equal(docker('ps', '-aq', '--filter', filter).trim(), '');
        assert.equal(docker('volume', 'ls', '-q', '--filter', filter).trim(), '');
        return result;
      };
      const rejects = (pattern, key) => {
        const result = drill(key);
        assert.equal(result.status, 1);
        assert.match(result.stderr, pattern);
        assert.equal(result.stdout, '');
      };
      const copyBackup = folder => docker('cp', prefix + '-files:/backup/' + folder + '/.', dir);
      try {
        docker('create', '--name', prefix + '-files', '-v', keys + ':/keys:ro', '-v', output + ':/backup:ro', image);
        for (const key of ['identity.txt', 'wrong-key.txt']) docker('cp', prefix + '-files:/keys/' + key, dir);
        copyBackup('valid');
        await t.test('requires a locally verified immutable helper before mounting the identity', () => {
          for (const id of ['categories-backup:test', 'sha256:' + '0'.repeat(64)]) {
            const result = drill(identity, id);
            assert.equal(result.status, 1);
            assert.match(result.stderr, /helper image/);
          }
        });
        for (const signal of ['SIGINT', 'SIGTERM']) {
          await t.test(signal + ' removes the running database and socket volume', async () => {
            // Windows child.kill() unconditionally terminates Node. Deliver the same
            // event through stdin there and exercise real OS signals on Linux CI.
            const windows = process.platform === 'win32';
            const preload = windows ? ['--import', 'data:text/javascript,' + encodeURIComponent(
              "process.stdin.once('data', data => { process.stdin.pause(); process.emit(data.toString()); });")] : [];
            const child = spawn(process.execPath, [...preload, ...args(identity, helperId)],
              { timeout: 60_000, stdio: 'pipe' });
            const closed = once(child, 'close');
            const filter = 'label=categories.drill=' + child.pid;
            const resources = () => docker('ps', '-aq', '--filter', filter).trim();
            const volumes = () => docker('volume', 'ls', '-q', '--filter', filter).trim();
            try {
              let running;
              for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt++) {
                running = docker('ps', '-q', '--filter', filter, '--filter', 'ancestor=postgres:17-alpine').trim();
                if (running) break;
                await delay(100);
              }
              assert.ok(running, 'the database must have started before interruption');
              if (windows) child.stdin.end(signal);
              else child.kill(signal);
              const [code] = await closed;
              assert.equal(resources(), '');
              assert.equal(volumes(), '');
              assert.equal(code, signal === 'SIGINT' ? 130 : 143);
            } finally {
              if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
              await closed;
              const ids = resources();
              if (ids) docker('rm', '-fv', ...ids.split(/\s+/));
              const names = volumes();
              if (names) docker('volume', 'rm', ...names.split(/\s+/));
            }
          });
        }
        const bytes = readFileSync(dump);
        writeFileSync(dump, bytes.subarray(0, -20));
        rejects(/SHA-256/);
        writeFileSync(checksum, createHash('sha256').update(readFileSync(dump)).digest('hex') + '  categories.dump.age\n');
        rejects(/decrypt|archive/);
        copyBackup('valid');
        rejects(/decrypt/, join(dir, 'wrong-key.txt'));
        rejects(/migration/);

        // AddRoundLetter ends with raw SQL without a terminator. EF executes separate
        // commands, but psql needs a boundary before the migration history insert.
        const sql = docker('run', '--rm', '--network', 'none', 'categories-recovery:test', 'fixture-sql')
          .replace(/DROP DEFAULT\s+(?=INSERT INTO "__EFMigrationsHistory")/g, 'DROP DEFAULT;\n');
        const execute = input => execFileSync('docker', ['exec', '-i', db, 'psql', '-U', 'postgres',
          '-v', 'ON_ERROR_STOP=1'], { input, stdio: 'pipe' });
        execute(sql + "\nINSERT INTO participants(id, nickname) VALUES (gen_random_uuid(), 'private-test-player');");
        assert.equal(backup('migrated').status, 0);
        copyBackup('migrated');
        const result = drill();
        assert.equal(result.status, 0, result.stderr);
        const report = JSON.parse(result.stdout);
        assert.equal(report.targetRevision, revision);
        assert.equal(report.postgresMajor, 17);
        assert.equal(report.applicationRead, true);
        assert.equal(report.cleanup, true);
        assert.ok(report.recoverySeconds > 0);
        assert.ok(Date.parse(report.exportCompletedUtc));

        execute('DELETE FROM "__EFMigrationsHistory" WHERE "MigrationId" = (SELECT min("MigrationId") FROM "__EFMigrationsHistory");');
        assert.equal(backup('incompatible').status, 0);
        copyBackup('incompatible');
        rejects(/migration/);
      } finally {
        try { docker('rm', '-v', prefix + '-files'); } finally { rmSync(dir, { recursive: true, force: true }); }
      }
    });
  } finally {
    try { docker('rm', '-fv', db); } catch { /* Only this test's container. */ }
    for (const volume of [socket, output, keys]) {
      try { docker('volume', 'rm', volume); } catch { /* Only this test's disposable data and keys. */ }
    }
  }
});
