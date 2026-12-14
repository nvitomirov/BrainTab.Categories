# BrainTab.Categories.Docker

The [Visual Studio project](BrainTab.Categories.Docker.dcproj) and the Compose CLI use
[compose.yaml](compose.yaml). Use Linux containers and Docker Compose with BuildKit
support for additional build contexts.

## Local setup

Run the commands below in this directory. If you already have a repository-root
`.env`, copy its database settings into `docker/.env` before starting. Both paths
are ignored by Git. For a new database, copy [.env.example](.env.example) to
`.env` and replace the placeholder password. Keep deployment credentials in
your deployment secret manager.

The default Compose project name is `igrice`, preserving the original CLI
volume `igrice_postgres-data`. Both `POSTGRES_USER` and `POSTGRES_DB` default to
`BrainTabCategories`. An existing volume requires its original username, database
and password. Changing the environment file does not reset the stored password.

If you previously used a different CLI or generated Visual Studio project name,
check `docker volume ls` for the existing volume ending in `_postgres-data`.
Use its original project prefix with `docker compose -p <prefix>` for every
command, or set `COMPOSE_PROJECT_NAME` in the environment before starting
Visual Studio or the CLI. Stop the old stack before switching. Never use
`down --volumes` to migrate an existing database.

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
starting containers. The Compose configuration test uses the example file.
