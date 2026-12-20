import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/validate-supabase-connections.mjs', import.meta.url));
const host = 'aws-0-eu-central-1.pooler.supabase.com';
const project = 'abcdefghijklmnopqrst';
const other = 'zyxwvutsrqponmlkjihg';
const pg = 'host=' + host + ' port=5432 dbname=postgres user=postgres.' + project +
  ' sslmode=verify-full connect_timeout=10';
const npgsql = 'Host=' + host + ';Port=5432;Database=postgres;Username=postgres.' + project +
  ';SSL Mode=VerifyFull;Maximum Pool Size=5;Timeout=10;Command Timeout=30';
const config = {
  SUPABASE_EXPECTED_PROJECT_REF: project,
  SUPABASE_EXPECTED_POOLER_HOST: host,
  SUPABASE_MIGRATION_PASSWORD: 'synthetic-password-!@#;',
  SUPABASE_PG_CONNECTION: pg,
  SUPABASE_MIGRATION_CONNECTION: npgsql,
};

// Exercise the actual workflow entry point. Exact output also guards against leaked inputs and parser errors.
function check(overrides, category) {
  const result = spawnSync(process.execPath, [script], {
    env: { ...config, ...overrides }, encoding: 'utf8', timeout: 5000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, category ? 1 : 0, result.stderr);
  assert.equal(result.stdout.trim(), category ? '' : 'Supabase deployment target validation passed.');
  assert.equal(result.stderr.trim(), category ? 'Supabase deployment target validation failed: ' + category : '');
}

test('accepts the documented pair, independent tuning, reordered keys and a trailing semicolon', () => {
  check({});
  check({
    SUPABASE_PG_CONNECTION: pg.split(' ').reverse().join('  ').replace('timeout=10', 'timeout=15'),
    SUPABASE_MIGRATION_CONNECTION: npgsql.split(';').reverse().join('; ') + ';',
  });
  check({
    SUPABASE_PG_CONNECTION: pg.split(' connect_timeout')[0],
    SUPABASE_MIGRATION_CONNECTION: npgsql.split(';Maximum')[0],
  });
});

test('requires all five inputs before backup', () => {
  for (const key of Object.keys(config)) {
    check({ [key]: undefined }, 'MISSING_CONFIGURATION');
    check({ [key]: '   ' }, 'MISSING_CONFIGURATION');
  }
});

test('accepts independent client timeouts within driver limits and rejects overflow', () => {
  check({
    SUPABASE_PG_CONNECTION: pg.replace('timeout=10', 'timeout=1200'),
    SUPABASE_MIGRATION_CONNECTION: npgsql.replace('Timeout=10', 'Timeout=1024').replace('Timeout=30', 'Timeout=1800'),
  });
  check({ SUPABASE_MIGRATION_CONNECTION: npgsql.replace('Timeout=10', 'Timeout=0') });
  check({ SUPABASE_MIGRATION_CONNECTION: npgsql.replace('Timeout=10', 'Timeout=1025') }, 'INVALID_CONNECTION_FORMAT');
  check({ SUPABASE_PG_CONNECTION: pg.replace('timeout=10', 'timeout=2147483648') }, 'INVALID_CONNECTION_FORMAT');
});

test('rejects two matching connections to the wrong project or pooler', () => {
  check({ SUPABASE_EXPECTED_PROJECT_REF: other }, 'PROJECT_MISMATCH');
  check({ SUPABASE_EXPECTED_POOLER_HOST: 'aws-1-eu-west-1.pooler.supabase.com' }, 'POOLER_MISMATCH');
  for (const invalid of ['db.' + project + '.supabase.co', host + '.example.org']) {
    check({
      SUPABASE_EXPECTED_POOLER_HOST: invalid,
      SUPABASE_PG_CONNECTION: pg.replace(host, invalid),
      SUPABASE_MIGRATION_CONNECTION: npgsql.replace(host, invalid),
    }, 'POOLER_MISMATCH');
  }
});

for (const [key, connection] of [['SUPABASE_PG_CONNECTION', pg], ['SUPABASE_MIGRATION_CONNECTION', npgsql]]) {
  test(key + ' must independently match the migration target', () => {
    for (const [from, to, category] of [
      [project, other, 'PROJECT_MISMATCH'],
      ['postgres.', 'categories_app.', 'ROLE_MISMATCH'],
      ['=postgres', '=another', 'DATABASE_MISMATCH'],
      [host, 'db.' + project + '.supabase.co', 'POOLER_MISMATCH'],
      [host, host + ',other.example.org', 'POOLER_MISMATCH'],
      ['5432', '6543', 'POOLER_MISMATCH'],
      [/verify-?full/i, 'Require', 'TLS_MISMATCH'],
      [/verify-?full/i, 'Disable', 'TLS_MISMATCH'],
      [/verify-?full/i, 'Prefer', 'TLS_MISMATCH'],
      [/[; ]ssl ?mode=[^; ]+/i, '', 'MISSING_CONFIGURATION'],
      [/[; ]port=5432/i, '', 'MISSING_CONFIGURATION'],
    ]) check({ [key]: connection.replace(from, to) }, category);
  });
}

test('rejects credentials, overrides and ambiguous syntax without printing diagnostics from the parser', () => {
  for (const [key, connection, separator, extras] of [
    ['SUPABASE_PG_CONNECTION', pg, ' ', ['hostaddr=127.0.0.1', 'service=prod', 'sslrootcert=other']],
    ['SUPABASE_MIGRATION_CONNECTION', npgsql, ';', ['Trust Server Certificate=true', 'Root Certificate=other', 'User ID=postgres']],
  ]) {
    const append = field => ({ [key]: connection + separator + field });
    check(append('password=embedded-test-secret'), 'EMBEDDED_CREDENTIALS');
    check(append('port=5432'), 'INVALID_CONNECTION_FORMAT');
    check(append('port=6543'), 'INVALID_CONNECTION_FORMAT');
    check(append('malformed-secret'), 'INVALID_CONNECTION_FORMAT');
    check({ [key]: 'postgresql://someone:leak@example.org/db' }, 'INVALID_CONNECTION_FORMAT');
    check({ [key]: connection + '\n::warning::leak' }, 'INVALID_CONNECTION_FORMAT');
    for (const field of extras) check(append(field), 'UNSUPPORTED_PARAMETER');
  }
  check({ SUPABASE_PG_CONNECTION: pg.replace('timeout=10', 'timeout=invalid') }, 'INVALID_CONNECTION_FORMAT');
  check({ SUPABASE_MIGRATION_CONNECTION: npgsql.replace('Size=5', 'Size=-1') }, 'INVALID_CONNECTION_FORMAT');
});

function workflow(name) {
  return readFileSync(new URL('../.github/workflows/' + name + '.yml', import.meta.url), 'utf8').replaceAll('\r', '');
}

test('deployment always runs the workflow revision validator before any hosted database operation', () => {
  const deploy = workflow('deploy-render').split('\n  deploy:\n')[1];
  const steps = deploy.split('\n      - ');
  const guard = steps.findIndex(step => step.includes('run: node deployment-policy/scripts/validate-supabase-connections.mjs'));
  assert.ok(guard > 0, 'missing deployment validation step');
  const policy = steps[guard - 1];
  assert.match(policy, /uses: actions\/checkout@/);
  assert.ok(policy.includes('ref: ${{ github.workflow_sha }}'));
  assert.match(policy, /path: deployment-policy\n/);
  assert.match(policy, /sparse-checkout: scripts\/validate-supabase-connections\.mjs\n/);
  assert.match(policy, /sparse-checkout-cone-mode: false\n/);
  assert.doesNotMatch(steps[guard], /^\s*(if|continue-on-error):/m);
  for (const key of Object.keys(config)) {
    assert.ok(steps[guard].includes(key + ': ${{ secrets.' + key + ' }}'), key);
  }
  for (const marker of ['Prepare optional database CA', 'docker run --rm --user', 'actions/upload-artifact@',
    'deploy/supabase/bootstrap.sql', 'BrainTab.Categories.Api.dll" migrate', 'scripts/deploy-render.mjs trigger']) {
    const index = steps.findIndex(step => step.includes(marker));
    assert.ok(index > guard, marker);
    assert.doesNotMatch(steps[index], /always\(\)|failure\(\)/);
  }
});

test('verification tests the validator from the workflow SHA even when the selected application predates it', () => {
  const jobs = workflow('verify').split('\njobs:\n')[1].split(/(?=^  [\w-]+:$)/m);
  const policyJobs = jobs.filter(job => job.includes('tests/supabase-connections.test.mjs'));
  assert.equal(policyJobs.length, 1, 'only the workflow revision should run the validator tests');
  const [policy] = policyJobs;
  assert.doesNotMatch(policy, /inputs\.revision/, 'older application revisions lack the validator test file');
  const steps = policy.split('\n      - ');
  const checkout = steps.findIndex(step => step.includes('uses: actions/checkout@'));
  assert.ok(checkout > 0 && steps[checkout].includes('ref: ${{ github.workflow_sha }}'));
  const run = steps.findIndex(step => step.includes('run: node --test tests/supabase-connections.test.mjs'));
  assert.ok(run > checkout, 'check out the workflow revision before testing its validator');
  assert.doesNotMatch(policy, /^\s*(if|continue-on-error):/m);

  for (const name of ['dotnet', 'web', 'image']) {
    const job = jobs.find(block => block.startsWith('  ' + name + ':'));
    assert.ok(job?.includes('ref: ${{ inputs.revision }}'), name + ' must verify the selected application SHA');
    assert.doesNotMatch(job, /github\.workflow_sha/);
  }
});
