# BrainTab.Categories.Docker

For the hosted test environment, use the separate combined image in
[the Render/Supabase runbook](../docs/deployment/render-supabase.md).

The [Visual Studio project](BrainTab.Categories.Docker.dcproj) and the Compose CLI use
[compose.yaml](compose.yaml). Use Linux containers and Docker Compose with BuildKit
support for additional build contexts.

## Local setup

Run the commands below in this directory. If you already have a repository-root
`.env`, copy its database settings into `docker/.env` before starting. Both paths
are ignored by Git. For a new database, copy [.env.example](.env.example) to
`.env` and replace the placeholder password. Keep deployment credentials in
your deployment secret manager.

The CLI and Visual Studio default to the project name `braintab-categories`,
network `braintab-categories_default` and volume `braintab-categories_postgres-data`.
The database and username both default to `BrainTabCategories`. For a separate
stack, set `COMPOSE_PROJECT_NAME` in the environment before starting Visual Studio
or the CLI. Each project gets its own volume unless explicitly overridden.

## Reuse an existing database

Before starting the renamed project, stop the old stack without deleting its
volumes. For the original CLI project, run `docker compose -p igrice down`.
Check the original volume name with `docker volume ls`. To keep that database,
add these settings to `docker/.env`, substituting the actual volume name if needed.

```dotenv
POSTGRES_VOLUME_NAME=igrice_postgres-data
POSTGRES_VOLUME_EXTERNAL=true
```

Use the database credentials that initialized the volume. Quote literal values
containing dollar signs with single quotes to prevent Compose interpolation.
An external volume must already exist and Compose will not remove it. Do not
run two PostgreSQL servers against the same volume. Omit both settings for a
fresh, project-specific database.

To reuse a root-level environment file with the CLI before moving your settings,
run `docker compose --env-file ../.env up --build` from this directory.

## Run

```sh
docker compose config --quiet
docker compose up --build
```

Alternatively, select **BrainTab.Categories.Docker** as the single startup project
in [the solution](../BrainTab.Categories.sln) and start without debugging.
Both workflows use the same default project and host ports, so use only one at
a time. Open [the web client](http://localhost:8080) or [Swagger](http://localhost:5188/swagger).

```sh
docker compose logs -f api
docker compose down
```

PostgreSQL stays on the internal network. The migration job must succeed before
the API starts. The [API Dockerfile](api/Dockerfile) builds from the repository
root. The [Web Dockerfile](web/Dockerfile) builds from the Web project and
reads [nginx.conf](web/nginx.conf) through the separate `nginx_config` context.

## Optional local monitoring

The [monitoring overlay](compose.observability.yaml) adds five services.
The game runs without any monitoring credentials or services. Application
export is planned separately. Send only synthetic data. The Collector filters
attributes but cannot sanitize arbitrary log bodies, span names or metric names.

Set a unique `GRAFANA_ADMIN_PASSWORD` in the ignored `docker/.env` before
first startup. Grafana stores initial credentials in its volume. Changing
the variable later does not rotate the password. Keep expanded Compose
output private. From the Docker directory, start the combined stack.

```sh
docker compose -f compose.yaml -f compose.observability.yaml config --quiet
docker compose -f compose.yaml -f compose.observability.yaml up -d --build
docker compose -f compose.yaml -f compose.observability.yaml ps
```

For monitoring alone, use a separate project without PostgreSQL settings.

```sh
docker compose -p categories-monitoring -f compose.observability.yaml up -d
```

Sign in to [Grafana](http://127.0.0.1:3000) as `admin`. In Explore select
Prometheus, Loki or Tempo. The [provisioned sources](../observability/grafana/provisioning/datasources/datasources.yaml)
use a dedicated network. Only Grafana and the Collector publish loopback ports.
Override `GRAFANA_PORT`, `OTLP_GRPC_PORT` or `OTLP_HTTP_PORT` in `.env` if
ports 3000, 4317 or 4318 conflict. Run one mode at a time on the same ports.

Send OTLP/gRPC to `127.0.0.1:4317` or OTLP/HTTP to `http://127.0.0.1:4318`
using `/v1/logs`, `/v1/metrics` and `/v1/traces`. In Explore, run
`up{job="collector"}` to check the scrape target. For logs with service name
`obs-smoke`, query `{service_name="obs-smoke"}` and follow **View trace** on a
record with a trace ID. Tempo also accepts the trace ID directly. Empty
results are expected before ingestion. Local retention targets 24 hours.

### Test the full path

From the repository root with Node.js 24 and a running Linux Docker engine,
run the following command. The first run pulls the pinned images.

```sh
node scripts/smoke-observability.mjs
```

The script starts a separate monitoring project on dynamic loopback ports
with a generated password. It sends synthetic OTLP data to the Collector,
checks the source UIDs and queries each store through Grafana. It checks
a unique gauge value, the matching log and trace, and the absence of a
disallowed attribute. It removes test volumes on success or failure.
These samples do not appear in your regular project.

If a signal is missing in the combined stack, inspect the affected service
and Collector from the Docker directory.

```sh
docker compose -f compose.yaml -f compose.observability.yaml logs collector prometheus loki tempo grafana
```

### Stop and clean up

Choose the command matching the startup mode. Both preserve volumes.

```sh
docker compose -f compose.yaml -f compose.observability.yaml down
docker compose -p categories-monitoring -f compose.observability.yaml down
```

To reset the four monitoring volumes including Grafana credentials, use
only the monitoring file with the correct project name. For example, run
`docker compose -p categories-monitoring -f compose.observability.yaml down --volumes`
for the standalone project. For the combined project substitute its name
(default `braintab-categories`). Including `compose.yaml` in a volume reset
can delete the game database.

## Verify

From the repository root, run
`node --test tests/visual-studio.test.mjs tests/docker-compose.test.mjs tests/docker-observability.test.mjs tests/observability-smoke.test.mjs`
to check solution paths, build contexts, ports and volume naming without
starting containers. The Compose configuration test uses isolated values and
does not load your local environment file.
