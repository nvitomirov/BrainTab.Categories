# Categories

**Work in progress** · A software engineering project by Nebojsa Vitomirov

Categories is a multiplayer game prototype that explores the engineering challenges behind a shared, real-time experience. Players join a room, answer categories using a common letter, and review their results together. The project demonstrates my approach to software design, with particular attention to reliability, reconciliation, and observability.

The backend is designed as a single ASP.NET Core microservice following Clean Architecture. Domain and application logic are separated from infrastructure concerns such as PostgreSQL persistence and event dispatch. The React client uses HTTP for commands and snapshots and SignalR for live updates.

## Engineering practices and progress

The checklist reflects the current implementation and the work planned for the prototype.

- [x] **Transactional outbox** — Starting a game persists the room transition, first round, and `GameStarted` event in one PostgreSQL transaction. A configured worker can publish the event after a restart if it remains pending.
- [x] **Retry with backoff** — Publication timeouts schedule another attempt using exponential backoff and jitter, with the delay capped at 60 seconds. Retries retain the event ID so consumers can identify repeat deliveries.
- [ ] **Idempotent event processing** — Handle repeat event deliveries without applying the same effect more than once.
- [x] **Room management** — Players with anonymous sessions can create, join and read rooms. PostgreSQL stores memberships, versioned join events and receipts for commands with IDs.
- [x] **Health checks** — `/api/health` reports process liveness and `/api/health/ready` verifies PostgreSQL and migrations.
- [x] **SignalR room subscriptions** — The hub checks session identity and room membership. A worker delivers committed `PlayerJoined`, `GameStarted`, `AnswersSubmitted` and `RoundReviewStarted` events to subscribed connections on the same API instance.
- [x] **Game start** — The host can start a lobby with at least two players. Members can read the saved letter, deadline and personalized round snapshot.
- [x] **Private answer entry** — Players can save, edit and clear individual cells. PostgreSQL stores the draft and retry receipt in one transaction.
- [x] **Answer submission** — Players finalize saved drafts. Review opens on the last submission or when time expires.
- [ ] **Live game updates** — Publish subsequent category changes and results to subscribed clients through SignalR.
- [x] **React frontend foundation** — Build the browser client, local artwork, and anonymous profile session flow. Room and live game integration remain in progress.
- [ ] **Caching** — Use Redis for short-lived game data and coordination.
- [x] **Reconciliation** — After reconnecting, the client reads [the current room](src/BrainTab.Categories.Api/README.md#rooms) with the player's session and ignores older snapshots.
- [x] **Failure logging** — The outbox worker logs dispatch failures.
- [ ] **[Observability](docs/observability/README.md)** — Measure command duration and correlate operations by room, round, and command ID to support investigation of delays and failures.
- [x] **Integration tests** — Tests cover transaction rollback and failed event publication.

## Visual Studio

Open [BrainTab.Categories.sln](BrainTab.Categories.sln) with the JavaScript and Docker Compose tools installed. Select the startup option that matches your environment.

- **API + Web** starts the API with debugging and Vite without debugging. Install Node.js 24 and run `npm ci` in [the Web directory](src/BrainTab.Categories.Web/) once per checkout. Set `BRAINTAB_POSTGRESQL` for the API to a reachable, migrated PostgreSQL database before starting Visual Studio. Open [the development client](http://localhost:5173). The Visual Studio Vite configuration forwards `/api` and `/hubs/game` to the local API on port 6302. Set `BRAINTAB_API_URL` to override it.
- **[BrainTab.Categories.Docker](docker/BrainTab.Categories.Docker.dcproj)** runs PostgreSQL, migrations, the API and the Web container. Follow the [Docker setup](docker/README.md), set this project as the single startup project and start it without debugging. Open [the containerized client](http://localhost:8080).

Both projects use paths relative to the current checkout. The default solution build and `dotnet test BrainTab.Categories.sln` exclude Web and Compose. Run `npm run build` and `npm test` in the Web directory separately. Run `node --test tests/visual-studio.test.mjs` from the repository root to check the solution and startup profile.

## Run the stack with Docker

Prepare `docker/.env` using the [Docker project instructions](docker/README.md).
The default Compose project is `braintab-categories`. To keep an existing database,
[select its volume](docker/README.md#reuse-an-existing-database) before starting the renamed stack.

Start from the repository root.

```sh
cd docker
docker compose up --build
```

Compose starts PostgreSQL, applies the database migrations, builds the React web image, and starts the API and round expiration worker. The `postgres-data` volume keeps the database across restarts. PostgreSQL is available to the Compose services on the internal network.

Open the React client at [http://localhost:8080](http://localhost:8080), Swagger UI at [http://localhost:5188/swagger](http://localhost:5188/swagger), and the [health endpoint](http://localhost:5188/api/health). The web container serves the SPA and proxies `/api` and `/hubs/game` to the API, so browser requests use one origin.

With a disposable stack running, execute the Docker smoke checks from the repository root
using Node.js 24. They verify SPA routes, static assets, profile cookies and SignalR
authentication through Nginx. They create test profiles in PostgreSQL. Set
`BRAINTAB_WEB_PORT` if the web container uses a host port other than 8080.

```sh
node --test tests/docker-web.test.mjs
```

To follow the API logs or stop the stack, run these commands in `docker/`.

```sh
docker compose logs -f api
docker compose down
```

## Test deployment

The [Render Free and Supabase Free runbook](docs/deployment/render-supabase.md)
describes the combined React/API image, database-only permissions, migration-first
release workflow, local smoke checks and recovery. The workflow is manually
triggered from `main` and saves an age-encrypted backup in this repository's
GitHub Actions artifacts before applying migrations.

## Development

I use OpenAI Codex and the Superpowers skill in the development workflow, alongside the project's design, implementation, and testing practices.

The [versioning plan](docs/versioning/README.md) describes independent backend and frontend versions starting at 0.1.0 and one coordinated Docker deployment through GitHub Actions.

The [project documentation](docs/01-interesting-geography-quiz/00-index.md) covers the architecture, game flow, testing strategy, and implementation plan. The [API README](src/BrainTab.Categories.Api/README.md) describes the available endpoints.
