# First deployment: Render Free and Supabase Free

This runbook deploys one test instance of Categories. A single ASP.NET Core process
serves the React production build, HTTP API, SignalR hub and background workers.
Supabase supplies PostgreSQL; EF Core remains the source of application migrations.

```mermaid
flowchart LR
    Player[Player] -->|HTTPS and WSS| App[Render: React, API and workers]
    App -->|Verified TLS| Database[(Supabase PostgreSQL)]
    Actions[GitHub Actions] -->|EF migrations| Database
    Actions -->|Selected commit| App
```

## Prerequisites and scope

- Node.js 24, .NET SDK 10 and Docker for local verification.
- A GitHub repository containing these changes on `main`, connected to Render.
- A dedicated Supabase Free project, preferably in Frankfurt or a nearby EU region.
- A Render Free Web Service in Frankfurt, using [render.yaml](../../render.yaml).
- An offline age recovery identity and a compatible PostgreSQL client for restoration.

Publishing this branch, merging it, creating accounts and provisioning cloud resources
are separate operator actions. No repository command automatically performs those actions.
Use one API replica. SignalR groups are process-local; multiple replicas require a shared backplane.

The pilot uses `https://geografija.mozgalo.rs` once verified. Keep the assigned
`https://<service-name>.onrender.com` origin for deployment checks and old invitations.
React, `/api/*` and `/hubs/game` share the origin the player opened. No CORS setup
or Supabase frontend SDK is required.
The anonymous session cookie remains Secure, HttpOnly, host-only and SameSite=Lax.
Render terminates HTTPS and proxies HTTP to port 8080. The application does not
derive session identity or authorization from forwarded IP or scheme headers.
Do not enable unrestricted forwarded-header trust.

## Prepare the database

1. Create a separate Free project named, for example, `categories-test`.
2. Disable **Enable Data API** in the Supabase Data API integration settings.
   Do this before applying the application schema. This project does not expose
   game data through Supabase REST, GraphQL, Auth or Realtime.
3. Copy the **Session pooler** endpoint from the Connect dialog. Use port **5432**,
   not the transaction pooler on 6543. The session pooler supports IPv4.
4. Keep the `postgres.<project-ref>` pooler identity for migrations. The running
   application uses `categories_app.<project-ref>` instead.
5. Verify TLS certificate and hostname validation. Use the system CA store when
   the endpoint has a trusted chain; otherwise obtain the appropriate CA from
   Supabase and supply it as described below. Do not disable certificate validation.
6. Configure the GitHub environment below and run the deployment workflow with
   `deploy_service=false` for this new empty project. An encrypted backup is required
   even on this initial run. It then applies [bootstrap.sql](../../deploy/supabase/bootstrap.sql), EF migrations,
   and the permissions script again.
7. Set the runtime role's password using a local `psql` session as the migration
   identity and the interactive command `\password categories_app`.
   Do not put that password in SQL files, command history or source control.
8. Verify a connection as the runtime role. It must read and write application data,
   read `__EFMigrationsHistory`, and fail to create a table in `public`.
9. After the service is live, run the [hosted database permission check](database-permissions.md)
   and record the results before the pilot.

The permissions script is for a **dedicated Categories project**, not a shared
database. It revokes table and sequence privileges from Supabase Data API roles,
configures grants for future objects created by the migration identity, and grants the runtime
role DML access without schema-creation privileges. Migration-history rows remain
read-only for the runtime role. It does not change the runtime password.
The migration identity needs schema ownership and CREATEROLE, but not superuser
rights. An existing runtime role with elevated attributes or other role memberships
is rejected; investigate it rather than reusing a privileged account.

Keep Data API disabled. If it is enabled later, separately design and test RLS and
explicit grants for every exposed object before allowing clients to access it.
Our application-managed sessions are not Supabase Auth identities.

## GitHub environment

Create an environment named **categories-test**, restricted to deployments from
`main`. Configure these secrets (all connection examples below omit passwords):

| Secret | Purpose |
|---|---|
| `SUPABASE_EXPECTED_PROJECT_REF` | Project reference for this environment, without the `postgres.` prefix |
| `SUPABASE_EXPECTED_POOLER_HOST` | Exact shared Session pooler hostname ending in `.pooler.supabase.com`, without a scheme or port |
| `SUPABASE_MIGRATION_CONNECTION` | Npgsql connection string for the migration identity, including `SSL Mode=VerifyFull` |
| `SUPABASE_MIGRATION_PASSWORD` | Password for that identity |
| `SUPABASE_PG_CONNECTION` | libpq connection string for the same identity, used by `pg_dump` and `psql` with `sslmode=verify-full` |
| `SUPABASE_CA_CERT` | Optional PEM CA certificate when the system trust store is insufficient |
| `RENDER_DEPLOY_HOOK_URL` | Secret Render deploy hook; needed when `deploy_service=true` |

Before the first deployment with this check, open the intended Supabase project.
Copy its project reference from project settings and its Session pooler hostname
from Connect. Set both `SUPABASE_EXPECTED_*` values as **environment secrets** so
Actions masks them in step logs. Obtain them independently of the connection
strings. Copying both from a misconfigured connection would defeat the check.

Npgsql example for `SUPABASE_MIGRATION_CONNECTION`:

```text
Host=<copied-session-pooler-host>;Port=5432;Database=postgres;Username=postgres.<project-ref>;SSL Mode=VerifyFull;Maximum Pool Size=5;Timeout=10;Command Timeout=30
```

libpq example for `SUPABASE_PG_CONNECTION`:

```text
host=<copied-session-pooler-host> port=5432 dbname=postgres user=postgres.<project-ref> sslmode=verify-full connect_timeout=10
```

These two settings use different driver syntaxes but must identify the same
project, database and migration role. The workflow supplies the password separately.
When `SUPABASE_CA_CERT` is set, the workflow creates a temporary CA file and passes
its location to both clients. Do not hardcode the runner's CA path in the secrets.

Environment variables:

| Variable | Value |
|---|---|
| `BRAINTAB_DEPLOY_URL` | Full public HTTPS origin, without a path |
| `SUPABASE_POSTGRES_IMAGE` | Optional compatible Alpine PostgreSQL client image; defaults to `postgres:17-alpine` |
| `BACKUP_AGE_RECIPIENT` | Required age public recipient for the offline recovery identity |

PR checks use synthetic settings and disposable databases. Only the hosted
validation, backup and migration steps receive database credentials, after the
helper image and migrator have been built.

### Deployment target validation

The [verification workflow](../../.github/workflows/verify.yml) runs the
[validator tests](../../tests/supabase-connections.test.mjs) in a separate
`deployment-policy` job at `github.workflow_sha`. The .NET, frontend and image
jobs still verify the selected application SHA. This lets the workflow verify
an older release that predates the validator and its tests.

[Frontend E2E](../../.github/workflows/frontend-e2e.yml) checks out the
workflow revision in `harness/` and the selected application SHA in
`application/`. The runner, Playwright dependencies, test cases and isolation
override come from the workflow revision. The application's Compose file
defines the Web, API and migration builds. A previous release can therefore
run the checks even if it predates Playwright. A failed build or incompatible
game flow still blocks deployment. This check uses a disposable database and
does not establish compatibility with the hosted schema.

The [deployment workflow](../../.github/workflows/deploy-render.yml) runs the
[validator](../../scripts/validate-supabase-connections.mjs) from the same workflow
commit. It checks both connections before export, including runs with
`deploy_service=false`. A failure stops the
job before backup, artifact upload, either permissions script, EF migrations
or the Render hook. The check is offline. Authentication and certificate
verification occur when the clients connect.

Use the single-line, unquoted formats above. Key order may vary. Separate libpq
fields with spaces and Npgsql fields with semicolons. Use lowercase libpq keys.
The only optional settings are `connect_timeout` for libpq and `Maximum Pool Size`,
`Timeout` and `Command Timeout` for Npgsql. Use nonnegative 32-bit integers,
a positive pool size and an Npgsql connection timeout of at most 1024 seconds.
Tuning values may differ between clients.

The validator reports one category without printing connection details.
Check the configuration privately before retrying.

| Category | What to check |
|---|---|
| `MISSING_CONFIGURATION` | Set all five required database secrets and include host, port, database, username and TLS mode in both strings. |
| `PROJECT_MISMATCH` | Check each username suffix against the project reference for this environment. |
| `ROLE_MISMATCH` | Use the migration identity `postgres.<project-ref>` for both clients. |
| `DATABASE_MISMATCH` | Set both database names to `postgres`. |
| `POOLER_MISMATCH` | Use the exact shared Session pooler host and port `5432` for both clients. |
| `TLS_MISMATCH` | Set libpq to `verify-full` and Npgsql to `VerifyFull`. |
| `EMBEDDED_CREDENTIALS` | Supply the password only through `SUPABASE_MIGRATION_PASSWORD`. |
| `UNSUPPORTED_PARAMETER` | Remove extra settings such as service names, alternate addresses or certificate overrides. |
| `INVALID_CONNECTION_FORMAT` | Check the examples for syntax, duplicate keys, quoting and numeric settings. |

## Encrypted backup and recovery key

Generate an age identity on a computer and in a private location you control,
outside this repository. Install [age](https://github.com/FiloSottile/age) first.
For example, after creating your chosen private directory:

```powershell
$backupIdentity = 'C:\private\categories-backup-identity.txt'
age-keygen -o $backupIdentity
age-keygen -y $backupIdentity
```

Store the printed `age1...` **public recipient** as `BACKUP_AGE_RECIPIENT` in the
`categories-test` GitHub environment. Keep the identity file offline and retain a
separate protected copy. Never put the `AGE-SECRET-KEY-...` identity in GitHub
variables, secrets, artifacts, this repository or the Docker build context.
Losing the identity makes its backups unrecoverable. After key rotation, retain
the old identity until all archives encrypted to it have expired or been replaced.

Before **every migration**, including initial setup, the workflow:

1. Runs the matching PostgreSQL client and age in a helper container as the runner's
   non-root user. The dump is restricted to the application's `public` schema,
   including EF migration history, without ownership or ACL restoration commands.
   Supabase-managed `auth` and `storage` schemas, storage files and role passwords
   are not backed up by this application-only export.
2. Streams `pg_dump` directly into age. No plaintext dump file is created.
   The helper validates the recipient before connecting to the database and
   removes temporary encrypted output on failure.
3. Uploads only `categories.dump.age`, its SHA-256 checksum and `backup-info.txt`
   to **this repository's GitHub Actions artifacts**, under
   `categories-backup-<run-id>-<run-attempt>`, with seven-day retention.
   The metadata records the intended release SHA, timestamp and dump format.
4. Proceeds to permissions, migrations and deployment only after both export and
   artifact upload succeed. An invalid recipient, export error or upload error
   fails the workflow; there is no manual backup-confirmation bypass.

The repository owner explicitly approved this encrypted export destination.
GitHub stores ciphertext; the private recovery key is not needed by Actions.
Artifact access follows repository permissions. Seven days is short-term recovery
storage, not long-term archival; download a retained encrypted copy before expiry
when longer retention is needed. Artifacts also consume GitHub Actions storage.

Follow the [isolated database recovery drill](database-recovery.md) to verify the
artifact, decrypt it directly into a disposable PostgreSQL instance and test
application reads with the runtime grants. The revision in `backup-info.txt`
identifies the intended deployment. Its migrations had **not yet run** when
the export started. Use the previous deployment and restored EF history to
select the application revision.

## Create the Render service

After the initial migration-only workflow succeeds:

1. Create a Blueprint from [render.yaml](../../render.yaml), or create a Docker
   Web Service with equivalent settings. Confirm the **Free** compute plan.
2. Select the repository and `main`, with the repository root as Docker context
   and `docker/render/Dockerfile` as Dockerfile path.
3. Use Frankfurt, port 8080, and `/api/health/ready` as the HTTP health-check path.
   Leave automatic deployments **off**.
4. Set `BRAINTAB_POSTGRESQL` to the runtime connection string below and
   `BRAINTAB_POSTGRES_PASSWORD` to the runtime role's password, not the migration password.
5. For the shared Supabase pooler, include
   `Root Certificate=/app/supabase-ca.crt` in the runtime connection string.
   The image downloads the public Supabase root at build time and verifies its SHA-256.
   When the issuer changes, verify the replacement, update the Dockerfile and image
   test together, and rotate `SUPABASE_CA_CERT` in GitHub before deploying.
6. Confirm `PORT=8080`, `ASPNETCORE_HTTP_PORTS=8080`,
   `ASPNETCORE_ENVIRONMENT=Production` and `Deployment__RequireDatabase=true`.
7. Copy the deploy hook into the GitHub environment secret. Set
   `BRAINTAB_DEPLOY_URL` to the actual assigned Render URL.

Runtime connection example:

```text
Host=<copied-session-pooler-host>;Port=5432;Database=postgres;Username=categories_app.<project-ref>;SSL Mode=VerifyFull;Maximum Pool Size=10;Timeout=10;Command Timeout=30;Root Certificate=/app/supabase-ca.crt
```

Render provides `RENDER_GIT_COMMIT` at build time. The Dockerfile embeds it in the
image as `BRAINTAB_BUILD_REVISION` and in the frontend as `VITE_BUILD_REVISION`.
Do not override the embedded revision at runtime. Health responses and structured
logs identify the image revision. The image starts the API directly and does not
run migrations on startup. Render Free has no pre-deploy command, shell or one-off jobs.

### Pilot domain for the existing test service

The [Blueprint](../../render.yaml) associates `geografija.mozgalo.rs` with
`categories-test`. For a manually managed service, add that hostname in
**Settings → Custom Domains** on the existing service. Editing the file alone
does not change a manually managed service. Keep its Render subdomain enabled.
Leave `BRAINTAB_DEPLOY_URL` on the assigned Render URL.

1. In the DNS zone for `mozgalo.rs`, record any previous web target for
   `geografija`. Set its CNAME to `categories-test.onrender.com`. Leave the
   root and `www` names for the [home page](https://github.com/nvitomirov/BrainTab.LandingPage).
2. [Verify the domain in Render](https://render.com/docs/custom-domains) and
   wait for TLS. Compare `/api/health/ready` on both HTTPS origins. Require
   status 200, a ready database and the same deployed revision.
3. Check `/` and `/join/ABC123?source=pilot` directly on the new origin.
   Both must serve the game HTML without a redirect. The
   [static smoke check](../../scripts/smoke-render.mjs) rejects redirects on
   game pages. Confirm that a new invitation uses the new host before publishing
   the home page link.

Sessions are host-specific. A player in an existing room should finish on
the original host. For rollback, restore the previous home page link and
keep both game hostnames available for active rooms. When production launches,
move the test domain to `test.geografija.mozgalo.rs` and transfer the public
game name to production after active test games finish.

### Country header for the initial language

Configure the proxy to **overwrite** any client-supplied country header with
one country code on every navigation. Remove the header if the country is
unknown. Ensure every hop forwards it to the API and bypass shared HTML caching.
The code only suggests a display language. Never use it for access control.

| Proxy | `Deployment__CountryHeader` | Proxy setup |
| --- | --- | --- |
| [Cloudflare](https://developers.cloudflare.com/network/ip-geolocation/) | Leave unset for `CF-IPCountry` | Enable IP Geolocation. Verify that the header reaches the service through Render. |
| [AWS CloudFront](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/adding-cloudfront-headers.html) | `CloudFront-Viewer-Country` | Include this header in the origin request policy. |
| [Azure Front Door Standard/Premium](https://learn.microsoft.com/en-us/azure/frontdoor/rule-set-server-variables) | `X-Viewer-Country` | Add a rule to overwrite this request header with `{geo_country}`. |

Set the variable on the API service and restart with the same image.
Its ASP.NET Core configuration key is `Deployment:CountryHeader`. Use one
HTTP field name without a colon, spaces or commas. Empty or invalid names,
JSON `null`, arrays and objects stop startup with `InvalidCountryHeaderException`.
Remove the setting and any nested keys to restore the default. The host reads
only the selected header.

After deployment, [check both countries](../01-interesting-geography-quiz/08-plan/frontend-localization-and-monitoring.md#fe-25-country-detection)
through the public hostname. The local image check injects test headers and
cannot confirm proxy forwarding.

## Release procedure

1. Identify the full 40-character commit SHA on `main` to deploy.
2. Confirm the offline recovery identity is available and its public recipient is
   configured. The workflow creates and uploads the encrypted backup automatically.
3. Check that the migration is compatible with the currently deployed version.
   Deploy between test sessions because client connections may be interrupted.
4. Run **Deploy Categories to Render Free** from `main`, provide the SHA, and leave
   `deploy_service=true`.
5. The workflow validates main-branch ancestry, runs the shared verification jobs,
   checks the Supabase target, encrypts and uploads the backup, applies permissions
   and migrations, then requests the exact SHA through the hook.
   Only one workflow for this environment runs at a time.
6. It waits for `/api/health/ready` to report both `status=ready` and that SHA,
   then checks the hosted frontend, two cookie sessions, answer privacy, submissions,
   review votes, results, SignalR notifications, reconnection and a second round.
7. Record the release SHA, artifact name and outcome. Keep a separate encrypted
   copy when recovery beyond the seven-day artifact retention is required.

The Render hook accepting a request is not deployment success. Old revisions,
503 responses and HTML cold-start pages are retried until the expected readiness
response arrives or the 15-minute deadline expires. Hook URLs are never printed.

## Local verification

From the repository root, with Docker running:

```powershell
dotnet test BrainTab.Categories.sln --configuration Release
npm ci --prefix src/BrainTab.Categories.Web
npm test --prefix src/BrainTab.Categories.Web
npm run build --prefix src/BrainTab.Categories.Web
node --test tests/visual-studio.test.mjs tests/docker-compose.test.mjs tests/render-deploy.test.mjs
node --test tests/supabase-connections.test.mjs
docker build -f docker/backup/Dockerfile -t categories-backup:test .
node --test tests/database-backup.test.mjs
docker build --build-arg BUILD_REVISION=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa -f docker/render/Dockerfile -t categories-render:test .
node scripts/test-render-image.mjs
```

The image check creates an isolated Docker network and PostgreSQL container, applies
migrations twice, installs the runtime grants, and runs the API with 512 MB RAM and
0.5 CPU. It tests real HTTP and SignalR clients and verifies profile/room persistence
after a container restart. It runs the same image with the default and CloudFront
header settings to verify that conflicting country codes select different languages.
It removes only its own containers and network afterward.
This verifies application behavior locally, not Supabase TLS or Render's proxy.

The backup test uses only a disposable local PostgreSQL instance and synthetic rows.
It verifies encryption, checksum, actual decryption and restoration, and rejection
of invalid keys or failed exports. Its private test identities stay in disposable
Docker volumes and are deleted afterward. It never uploads an artifact or connects
to the hosted Supabase project.

To rerun the hosted smoke checks after warming the service:

```powershell
$env:BRAINTAB_DEPLOY_URL = 'https://<service-name>.onrender.com'
$env:DEPLOY_REVISION = '<full-deployed-commit-sha>'
node scripts/smoke-render.mjs
```

The standalone smoke check requires HTTP 200 and an `application/json` response
with `status: "ready"`. With `DEPLOY_REVISION` set, the revision must match the
expected commit. Without it, the check accepts a 40-character hexadecimal Git SHA
or `unknown`. The deployment workflow always supplies the expected commit.

Hosted smoke tests write two test profiles and a room, then finish/leave their own
room. Session and command receipts remain in PostgreSQL. They do not reset the
database, use a browser or access unrelated rooms.

## Sleep, restart and operating limits

- Render Free sleeps after 15 minutes without incoming HTTP requests or WebSocket
  messages. Cold starts take about a minute. Its 750 instance hours are shared by
  the workspace. Bandwidth and build-minute allowances also apply.
- The frontend sends an application heartbeat during play. Existing polling workers
  still generate database traffic while the API is awake. Do not add uptime pings
  to force the free instance to remain active.
- Workers stop when the process sleeps. Stored deadlines and data survive, but
  processing resumes only after startup. A long interruption may expire presence
  leases, transfer the host, or close a room under the existing game rules.
- Restrict worker and missing-telemetry alerts to scheduled awake test windows.
  Exclude planned sleep and retired instance IDs even if the Collector still holds
  their last samples. After wake-up, select the current instance and verify
  [worker freshness](../observability/service-level-objectives.md#worker-freshness).
- The default reconnect grace period is five minutes. A restart test inside that
  period is not a guarantee of seamless recovery after a long cold start.
- Supabase Free can pause after a week of low activity. Resume it in Supabase before
  expecting readiness to recover. Monitor the 500 MB database and egress limits.
- Check `/api/health` for process liveness and `/api/health/startup` for host initialization.
  Render continues to use `/api/health/ready`. After initialization it checks database
  access and expected EF migrations with a three-second cancellation budget.
  All probes bypass session lookup and omit database diagnostics. The deployment
  and image checks require HTTP 200, `application/json`, `status: "ready"` and the
  expected commit SHA. They retry HTML loading pages and stale revisions.
- Monitor restart frequency, pool exhaustion, worker failures, outbox backlog,
  database size and service-initiated traffic. Render may suspend a Free service
  that initiates unusually high traffic, including traffic to an external database.
- Read the current [Render Free limits](https://render.com/docs/free) and
  [Supabase quotas](https://supabase.com/pricing) before provisioning.

## Recovery and rollback

If migration fails, stop and investigate; the workflow does not trigger Render.
A migration or later permission failure may still have changed the database, so
inspect migration history rather than assuming the entire operation rolled back.

If the new application fails, redeploy the previous known-good SHA only when its
expected schema is still compatible. Render Free retains limited rollback history.
Readiness alone cannot prove that an older application's SQL is schema-compatible.
The deployment workflow always migrates forward; do not use it as an automatic
database-downgrade mechanism.

Never automatically execute EF `Down` migrations. Prefer a corrective forward
migration. Restore an offline backup only during a deliberate maintenance window,
with the application stopped and awareness that subsequent writes will be lost.
Test restoration into a disposable local PostgreSQL database first, using the same
PostgreSQL major version and the application's public schema. Reapply runtime grants.
Do not restore or overwrite Supabase-managed `auth`, `storage` or other system schemas.

## References

- [Render Blueprint specification](https://render.com/docs/blueprint-spec)
- [Render deploy hooks and exact commit deployments](https://render.com/docs/deploy-hooks)
- [Render Docker builds](https://render.com/docs/docker)
- [Supabase PostgreSQL connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Supabase Data API controls](https://supabase.com/docs/guides/api/securing-your-api)
- [Supabase backup guidance](https://supabase.com/docs/guides/platform/backups)
