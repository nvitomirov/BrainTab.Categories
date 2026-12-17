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

## Verify

From the repository root, run
`node --test tests/visual-studio.test.mjs tests/docker-compose.test.mjs`
to check solution paths, build contexts, ports and volume naming without
starting containers. The Compose configuration test uses isolated values and
does not load your local environment file.
