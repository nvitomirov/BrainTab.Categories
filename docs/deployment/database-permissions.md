# Hosted database permission check

Run this check on the dedicated Categories test project after migrations and the
final [bootstrap](../../deploy/supabase/bootstrap.sql), before the pilot.
Follow the [deployment runbook](render-supabase.md) for connection settings.
Keep passwords, project references, URLs with keys, raw queries and player data
out of the report.

## Check the project and database

1. Confirm **Enable Data API** is off in Supabase. Alternatively, check fresh
   PostgREST logs for the [disabled Data API marker](https://supabase.com/kb/troubleshooting/schema-pg_pgrst_no_exposed_schemas-does-not-exist).
   The only configured schema must be `pg_pgrst_no_exposed_schemas` for this
   evidence to apply. An HTTP error or a lack of grants alone is inconclusive.
2. Compare the ordered `"MigrationId"` values in `public."__EFMigrationsHistory"`
   with the EF migration IDs of the running revision. Follow the
   [compatibility procedure](../versioning/database-compatibility.md) for mismatches.
3. Match the audit inventory to the deployed EF model. It lists the ordinary or
   partitioned tables required by `CategoriesDbContext` in `public`. When a
   migration adds, renames or removes a mapped table, update this list in the
   same change. The integration test renames each EF table in turn and requires
   the audit to identify it. A view with the same name cannot satisfy the check.
4. In a fresh, dedicated session with the migration owner's verified TLS settings
   supplied through libpq, run the [audit](../../deploy/supabase/verify-permissions.sql)
   from the repository root. Use PostgreSQL 17. Never run it inside another
   transaction. It ends with an explicit rollback.

```sh
psql -X -v ON_ERROR_STOP=1 -f deploy/supabase/verify-permissions.sql
```

Require exit code zero and a final `ROLLBACK`. On error, disconnect and investigate.
The owner creates a probe table, a sequence and one synthetic row. The audit
checks effective grants for the application and Data API roles, including
column grants, on existing and new objects. It never writes to a game table
or advances an existing sequence. Verify both results are true in a new session.

```sql
SELECT to_regclass('public.categories_permission_probe') IS NULL AS table_gone,
       to_regclass('public.categories_permission_probe_seq') IS NULL AS sequence_gone;
```

## Identify the live service

On a quiet test project, take the following snapshot twice, before and after
calling the test service's `GET /api/health/ready`. Require `ready` with the
expected revision and allow a worker polling interval. Use the migration
owner's session for the aggregate query. Never export statement text.

```sql
SELECT r.rolname,
       sum(s.calls) FILTER (WHERE s.query LIKE 'SELECT %FROM "__EFMigrationsHistory"%') AS history_reads,
       sum(s.calls) FILTER (WHERE s.query LIKE '%FROM rounds AS round JOIN rooms AS room%'
                              AND s.query NOT LIKE '%pg_stat_statements%') AS worker_calls
FROM extensions.pg_stat_statements s
JOIN pg_roles r ON r.oid = s.userid
WHERE s.dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
  AND r.rolname IN ('categories_app', 'postgres')
GROUP BY r.rolname;
```

The [readiness handler](../../src/BrainTab.Categories.Api/Deployment/DeploymentHosting.cs)
reads migration history. The [round worker](../../src/BrainTab.Categories.Infrastructure/Persistence/Rounds/RoundExpirationWorker.cs)
polls independently. Both counters should increase for `categories_app` while the
migration account stays idle. Health checks may produce additional reads.
If statistics are unavailable, reset, shared with another instance or the query
shapes have changed, repeat under controlled conditions before signing off.

## Test evidence on 2026-12-22 (UTC)

The test service reported `ready` at 18:59:40 on
[3b330b1](https://github.com/nvitomirov/BrainTab.Categories/commit/3b330b1fcd9651de19c23e234dc9c00413735bdf).
PostgreSQL 17.12 contained 17 application tables and one migration history table.

| Check | Expected | Observed |
| --- | --- | --- |
| Data API | Disabled | 12 PostgREST configuration errors from 18:55 through 19:00:54 named only the disabled marker with SQLSTATE `3F000`. No other schema configuration appeared. |
| Migration identity | Separate owner and matching EF history | `postgres` owned all 18 tables. All 19 migration IDs matched the running revision. |
| Service identity | Database activity under `categories_app` | After wake-up, runtime history reads rose from 20,853 to 20,857 and worker calls from 20,453 to 20,463. Four runtime connections were observed. Owner history reads stayed at 9 with no worker calls. |
| Runtime limits | Login, no elevated attributes or memberships, no schema creation or table creation in `public` | All role checks passed. Database and public schema `CREATE` were both false. |
| Game tables and history | CRUD on game tables, read-only history | All 17 game tables passed. History allowed only `SELECT`. |
| Table inventory and row-level security | All mapped tables present and no unverified row policies | At 20:03 UTC the revised audit found all 17 mapped tables and no RLS on any of the 18 public tables. Both probe objects were absent after rollback. |
| Future objects | Table CRUD and sequence `USAGE` and `SELECT` only | No existing public sequences. Both new objects passed and were absent after rollback. |
| API roles | No table, column or sequence access | `anon`, `authenticated` and `service_role` passed on existing and probe objects. |

The hosted probe ran as the migration owner. It checked runtime privileges
without impersonating the application. The [integration tests](../../tests/BrainTab.Categories.IntegrationTests/DeploymentDatabasePermissionsTests.cs)
also log in as the runtime role on disposable databases to exercise reads,
writes and denied DDL.

## If a check fails

Pause the pilot. Disable the Data API if exposed. Correct the Render runtime
identity if necessary and keep the migration credential outside the service.
If a table is missing, check the revision, schema and object type against the
EF model. Resolve drift through a reviewed migration or recovery procedure.
Matching migration IDs alone cannot establish that every table still exists.

The audit stops if [row-level security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html)
is enabled, even when policies exist. The owner can bypass restrictions that
affect `categories_app`. Preserve the policies and review them before proceeding.
On an isolated copy, connect as `categories_app` and use synthetic rows to
verify the expected reads, inserts, updates and deletes in a transaction.
Check returned rows and affected counts, then roll back. For migration history,
verify read access and denied writes. Record the evidence and review any
intentional policy change before updating the audit. Never disable RLS just
to make the check pass.

For database drift, review ownership, memberships, column grants and inherited
privileges including `PUBLIC`. Remove unexpected grants through a reviewed
change. Reapply the bootstrap as the actual migration owner through the
[backup-protected deployment procedure](render-supabase.md). Do not grant the
service migration privileges or edit EF history to clear a failure. Repeat the
full check and record the new revision and results before proceeding.
