# BrainTab · Categories

**[Play the demo ↗](https://categories-test.onrender.com/)** · Mobile-friendly test environment

A real-time word game for **2–8 players**. Each round gives everyone the same letter. Race the clock to fill in categories, then vote on each other’s answers.

`React` `TypeScript` `ASP.NET Core 10` `SignalR` `PostgreSQL` `Docker`

[Architecture](#system-architecture) · [Transactional outbox](#transactional-outbox) · [Run locally](#run-locally)

| Lobby | Timed round | Voting |
| :---: | :---: | :---: |
| [![Lobby with three players and a shareable room code](docs/screenshots/lobby.png)](docs/screenshots/lobby.png) | [![Round with the letter L, a timer and saved answers](docs/screenshots/round.png)](docs/screenshots/round.png) | [![Players voting on city names starting with L](docs/screenshots/voting.png)](docs/screenshots/voting.png) |

*Mobile designs from Google Stitch · Tap a screen to enlarge it.*

**Trying it solo?** Create a room and open the invite link in a private window as a second player. The test server may take a moment to wake up.

## System architecture

Render runs the React app and one ASP.NET Core microservice in a single Docker image. HTTP carries commands and personalized snapshots. SignalR tells players when the room changes.

```mermaid
flowchart TB
    Player["React · TypeScript"]
    subgraph Host["Render · ASP.NET Core 10"]
        API["HTTP API"]
        Hub["SignalR hub"]
        Game["Commands and queries<br/>Game rules"]
        Timers["Round and room workers"]
        Worker["Outbox worker"]
        API --> Game
        Timers --> Game
        Worker --> Hub
    end
    Player <-->|HTTPS| API
    Hub <-->|Live updates| Player
    Game <-->|EF Core| DB[("Supabase · PostgreSQL<br/>Game state · Receipts · Outbox")]
    Worker <-->|Claim and acknowledge| DB
    CI["GitHub Actions"] -.->|Backup and migrations| DB
    CI -.->|Deploy| Host
```

**Clean Architecture** keeps [game rules](src/BrainTab.Categories.Domain/) and [command and query handlers](src/BrainTab.Categories.Application/) independent of [database access](src/BrainTab.Categories.Infrastructure/) and [HTTP endpoints](src/BrainTab.Categories.Api/README.md).

## When things go wrong

| What happens if… | How the game handles it | Evidence |
| --- | --- | --- |
| **Two final votes arrive together?** | The server locks the room and round before counting votes. The category advances once. | [Vote store](src/BrainTab.Categories.Infrastructure/Persistence/Rounds/SubmitReviewVoteStore.cs) · [Concurrency tests](tests/BrainTab.Categories.IntegrationTests/Games/StartGamePersistenceTests.cs) |
| **A vote succeeds but its response gets lost?** | The server replays the saved result for the same player and command ID. Reusing the ID with different input returns HTTP 409. | [Idempotency](src/BrainTab.Categories.Infrastructure/Persistence/Commands/CommandExecutor.cs) · [Replay tests](tests/BrainTab.Categories.IntegrationTests/Games/StartGamePersistenceTests.cs) |
| **A phone reconnects mid-round?** | React resubscribes to the room and fetches a personalized snapshot. An older response cannot undo a newer update. | [Room subscription](src/BrainTab.Categories.Web/src/realtime/watchRoom.ts) · [Recovery tests](src/BrainTab.Categories.Web/src/realtime/watchRoom.test.ts) |

## Transactional outbox

**What if the API restarts after saving the first round but before notifying players?** The pending `GameStarted` event survives in PostgreSQL. The worker picks it up after restart.

```mermaid
sequenceDiagram
    participant API as Game API
    participant DB as PostgreSQL
    participant W as Outbox worker
    participant H as SignalR
    API->>DB: Save room, round, receipt and GameStarted
    DB-->>API: Commit one transaction
    Note over DB,W: Pending events survive a restart
    W->>DB: Lock a due event with SKIP LOCKED
    W->>H: Publish to the room
    alt Publish succeeds
        W->>DB: Mark processed
    else Publish times out
        W->>DB: Schedule retry with backoff and jitter
    end
```

Retries reuse the event ID. Duplicate notifications are possible, so clients reconcile against the server's room version.

[Atomic write](src/BrainTab.Categories.Infrastructure/Persistence/Games/GameStore.cs) · [Dispatcher](src/BrainTab.Categories.Infrastructure/Persistence/Outbox/OutboxDispatcher.cs) · [Rollback tests](tests/BrainTab.Categories.IntegrationTests/Games/StartGamePersistenceTests.cs) · [Retry tests](tests/BrainTab.Categories.IntegrationTests/Outbox/OutboxDispatchTests.cs)

## Deployment and observability

- [x] **Deployment** · [GitHub Actions](.github/workflows/deploy-render.yml) verifies the build, encrypts a database backup, applies [EF Core migrations](src/BrainTab.Categories.Infrastructure/Persistence/Migrations/), deploys to Render and runs a [two-player smoke test](scripts/smoke-render.mjs).
- [x] **Observability** · [Serilog](src/BrainTab.Categories.Api/Observability/Logging/) records structured requests and command context. [Readiness checks](src/BrainTab.Categories.Api/Deployment/DeploymentHosting.cs) verify database access and migrations.
- [ ] **Distributed tracing** · [Trace requests](docs/observability/tracing.md) across the API, PostgreSQL and background workers with OpenTelemetry.
- [ ] **Monitoring** · Add Grafana dashboards and alerts for [latency, outbox delays and worker health](docs/observability/metrics-catalog.md).
- [ ] **Scale-out** · Connect SignalR instances through a [Redis backplane](docs/01-interesting-geography-quiz/03-data/08-redis.md).

## Run locally

<details>
<summary><strong>Docker Compose and smoke tests</strong></summary>

Prepare `docker/.env` using the [Docker project instructions](docker/README.md).
The default Compose project is `braintab-categories`. To keep an existing database,
[select its volume](docker/README.md#reuse-an-existing-database) before starting the renamed stack.

Start from the repository root.

```sh
cd docker
docker compose up --build
```

Compose waits for PostgreSQL, runs migrations and starts the API only after the migration job succeeds. Web waits for the API to return HTTP 200 and JSON with `status: "ready"` and a revision from [the readiness endpoint](http://localhost:5188/api/health/ready). A later database outage affects API health without stopping an already running Web container. The `postgres-data` volume keeps the database across restarts. PostgreSQL is available to the Compose services on the internal network.

Open the React client at [http://localhost:8080](http://localhost:8080) and Swagger UI at [http://localhost:5188/swagger](http://localhost:5188/swagger). Check [process liveness](http://localhost:5188/api/health) and [host initialization](http://localhost:5188/api/health/startup) independently of the database. The web container serves the SPA and proxies `/api` and `/hubs/game` to the API, so browser requests use one origin.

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

</details>

<details>
<summary><strong>Visual Studio and development tests</strong></summary>

Open [BrainTab.Categories.sln](BrainTab.Categories.sln) with the JavaScript and Docker Compose tools installed. Select the startup option that matches your environment.

- **API + Web** starts the API with debugging and Vite without debugging. Install Node.js 24 and run `npm ci` in [the Web directory](src/BrainTab.Categories.Web/) once per checkout. Set `BRAINTAB_POSTGRESQL` for the API to a reachable, migrated PostgreSQL database before starting Visual Studio. Open [the development client](http://localhost:5173). The Visual Studio Vite configuration forwards `/api` and `/hubs/game` to the local API on port 6302. Set `BRAINTAB_API_URL` to override it.
- **[BrainTab.Categories.Docker](docker/BrainTab.Categories.Docker.dcproj)** runs PostgreSQL, migrations, the API and the Web container. Follow the [Docker setup](docker/README.md), set this project as the single startup project and start it without debugging. Open [the containerized client](http://localhost:8080).

Both projects use paths relative to the current checkout. The default solution build and `dotnet test BrainTab.Categories.sln` exclude Web and Compose. Run `npm run build` and `npm test` in the Web directory separately. Run `node --test tests/visual-studio.test.mjs` from the repository root to check the solution and startup profile.

</details>

## More documentation

[React client](src/BrainTab.Categories.Web/README.md) · [Project guide](docs/01-interesting-geography-quiz/00-index.md) · [Render and Supabase runbook](docs/deployment/render-supabase.md) · [Database recovery](docs/deployment/database-recovery.md) · [Versioning](docs/versioning/README.md) · [Monitoring plan](docs/observability/README.md)

Built by **Nebojsa Vitomirov** with OpenAI Codex and the Superpowers skill.
