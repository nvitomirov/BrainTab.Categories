// Accept only the unquoted keyword/value subset used by the deployment runbook.
// Reject ambiguous inputs instead of trying to emulate two full driver grammars.
const libpqKeys = new Map([
  ['host', 'host'], ['port', 'port'], ['dbname', 'database'], ['user', 'username'],
  ['sslmode', 'tls'], ['connect_timeout', 'libpqTimeout'],
]);
const npgsqlKeys = new Map([
  ['host', 'host'], ['port', 'port'], ['database', 'database'], ['username', 'username'],
  ['ssl mode', 'tls'], ['timeout', 'npgsqlTimeout'], ['command timeout', 'commandTimeout'],
  ['maximum pool size', 'poolSize'],
]);

class ValidationError extends Error {}

function requireValid(condition, category) {
  if (!condition) throw new ValidationError(category);
}

function parseParameters(fields, keys, caseInsensitive) {
  const target = {};
  for (const field of fields) {
    const pair = /^([A-Za-z_ ]+)= *([^ =]+)$/.exec(field.trim());
    requireValid(pair, 'INVALID_CONNECTION_FORMAT');
    const name = pair[1].trim();
    const value = pair[2];
    requireValid(!/^(password|pwd|passfile)$/i.test(name), 'EMBEDDED_CREDENTIALS');
    const key = keys.get(caseInsensitive ? name.toLowerCase() : name);
    requireValid(key, 'UNSUPPORTED_PARAMETER');
    requireValid(!Object.hasOwn(target, key), 'INVALID_CONNECTION_FORMAT');
    if (['libpqTimeout', 'npgsqlTimeout', 'commandTimeout', 'poolSize'].includes(key)) {
      const limit = key === 'npgsqlTimeout' ? 1024 : 2_147_483_647;
      requireValid(/^[0-9]+$/.test(value) && Number(value) <= limit, 'INVALID_CONNECTION_FORMAT');
      requireValid(key !== 'poolSize' || Number(value) > 0, 'INVALID_CONNECTION_FORMAT');
    }
    target[key] = value;
  }
  return target;
}

function parseLibpqConnection(connection) {
  return parseParameters(connection.trim().split(/ +/), libpqKeys, false);
}

function parseNpgsqlConnection(connection) {
  return parseParameters(connection.trim().replace(/;$/, '').split(';'), npgsqlKeys, true);
}

function validateConnectionTarget(target, host, project, tls) {
  const { username, database, port } = target;
  requireValid(target.host && port && database && username && target.tls, 'MISSING_CONFIGURATION');
  requireValid(target.host === host && port === '5432', 'POOLER_MISMATCH');
  requireValid(database === 'postgres', 'DATABASE_MISMATCH');
  requireValid(username.startsWith('postgres.'), 'ROLE_MISMATCH');
  requireValid(username === 'postgres.' + project, 'PROJECT_MISMATCH');
  requireValid(target.tls === tls, 'TLS_MISMATCH');
}

function validateSupabaseConnections({
  SUPABASE_EXPECTED_POOLER_HOST: host,
  SUPABASE_EXPECTED_PROJECT_REF: project,
  SUPABASE_PG_CONNECTION: pg,
  SUPABASE_MIGRATION_CONNECTION: npgsql,
  SUPABASE_MIGRATION_PASSWORD: password,
}) {
  requireValid([host, project, pg, npgsql, password].every(value => value?.trim()), 'MISSING_CONFIGURATION');
  requireValid(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.pooler\.supabase\.com$/.test(host), 'POOLER_MISMATCH');
  requireValid(/^[a-z0-9]+$/.test(project), 'PROJECT_MISMATCH');
  for (const connection of [pg, npgsql]) {
    requireValid(!/[^\x20-\x7e]|['"\\]/.test(connection), 'INVALID_CONNECTION_FORMAT');
  }
  validateConnectionTarget(parseLibpqConnection(pg), host, project, 'verify-full');
  validateConnectionTarget(parseNpgsqlConnection(npgsql), host, project, 'VerifyFull');
}

try {
  validateSupabaseConnections(process.env);
  console.log('Supabase deployment target validation passed.');
} catch (error) {
  // Never print input values, stacks or underlying parser diagnostics.
  const category = error instanceof ValidationError ? error.message : 'INVALID_CONNECTION_FORMAT';
  console.error('Supabase deployment target validation failed: ' + category);
  process.exitCode = 1;
}
