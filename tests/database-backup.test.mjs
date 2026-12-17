import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import test from 'node:test';

test('encrypted database backups restore correctly and fail closed', { timeout: 180_000 }, async t => {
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
  } finally {
    try { docker('rm', '-f', db); } catch { /* Only this test's container. */ }
    for (const volume of [socket, output, keys]) {
      try { docker('volume', 'rm', volume); } catch { /* Only this test's disposable data and keys. */ }
    }
  }
});
