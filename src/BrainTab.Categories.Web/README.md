# Categories web client

React and TypeScript client with seven screens adapted from the BrainTab Stitch design.
Profile creation and restoration use the
ASP.NET Core anonymous session. Players can create a room, join via a pronounceable or legacy six-character
code or invitation, and reload their personalized lobby at `/room/:code`.
Returning home preserves membership. Hosts can start once two players have joined.
During answering, the client queues cell edits by column ID and waits for every
save acknowledgement before submitting. An unsuccessful save keeps the draft
editable. An ambiguous submit failure keeps the inputs locked and retries with
the same UUID. Refreshing restores the server snapshot, including submission
status. The active category shows a countdown and each participant's answer or an empty marker.
Players can rate each other player's filled answer once. Review advances on the last required vote or after 15 seconds. A category with no filled answers is shown for 3 seconds without voting. The room snapshot restores their own choices on reconnect.
The results screen restores the ranking and tied winners from the room snapshot.
Select a player to inspect their answers, rejection counts and points per category.
Confirm readiness once to join the next round. The room shows outstanding confirmations
and opens a new entry screen when everyone has confirmed.

## Development

Use Node.js 24 LTS. From this directory, run the following commands.

```powershell
npm ci
npm run dev
```

## Docker Compose

Prepare [the Docker project](../../docker/README.md) and its `docker/.env`
file. From the repository root, start the complete local stack.

```powershell
cd docker
docker compose up --build
```

Open `http://localhost:8080` for the React client. Nginx serves the production
bundle and forwards `/api` and `/hubs/game` to the `api` Compose service. The
API remains available directly at `http://localhost:5188` for Swagger and
diagnostics. Stop the stack with `docker compose down`.

Vite binds to `127.0.0.1` and proxies `/api` and `/hubs/game` to `http://localhost:5188` by default.
Start the API and PostgreSQL using the repository's Docker Compose instructions.
The API requires a configured database for profile operations.

The server issues a Secure, HttpOnly, host-only session cookie. Use
`http://localhost:5173` for local development, where localhost receives the
browser's secure-context exception. Use the same hostname throughout the flow.
For a remote environment, serve the frontend and `/api` from one HTTPS origin.
Vite preview serves static files and does not supply the development API proxy.

To use the local ASP.NET development endpoint, set the proxy target before
starting Vite. The self-signed certificate is accepted by the development proxy.

```powershell
$env:BRAINTAB_API_URL = 'https://localhost:6301'
npm run dev
```

The initial GET `/api/profile` restores the server identity. The client renews
an existing session via POST `/api/session/renew` and schedules further renewals
in the background. A protected request returning 401 reopens identification
without changing the current URL. HTTP 401 opens the
new-profile form. Other failures display a retry action. Creating a profile sends
only the trimmed nickname and avatar to POST `/api/profile`. The returned profile
is authoritative. Existing profiles are displayed read-only because this API
currently supports creation and retrieval. Identity and session tokens are never
written to browser storage by this client.

The client stays subscribed to SignalR during play. PlayerJoined, GameStarted,
AnswersSubmitted, RoundReviewStarted, RoundReviewCompleted, ResultsReady, PlayerReady and RoundStarted trigger personalized HTTP reads when
their version is newer or unavailable. Reconnecting repeats the subscription
and read to cover missed events. An older state version cannot replace a newer one.

## Design previews

During development, append `?preview=home`, `create`, `join`, `waiting`, `round`,
`voting`, or `results` to the local URL. These isolated screens use presentation
fixtures and no-op actions. The production entry point excludes the preview route.
Additional fixtures cover the first profile dialog (`home-first`), eight players
(`waiting-full`), offline answers (`round-offline`), expired voting
(`voting-closed`) and a shared first place (`results-tie`).

Invitation paths use `/join/{code}` and preserve the code in the join form.

The [Mozgalo logo](src/screens/BrandAndAvatars.tsx) pairs the hedgehog from the
[original artwork](src/assets/brand/braintab.png) with vector lettering.
The inner SVG shows the first 710 pixels of the 2172 × 724 source to exclude the
old lettering. Vite hashes the asset URL to invalidate cached copies. Both local 16 and 32 pixel
favicons use root-relative URLs so direct invitation paths work without JavaScript.
The canonical branding files live in [BrainTab.LandingPage's brand folder](https://github.com/nvitomirov/BrainTab.LandingPage/tree/main/public/assets/brand).
To refresh the game copies from a checked-out LandingPage revision, run
`node scripts/sync-brand-assets.mjs /path/to/BrainTab.LandingPage/public/assets/brand` from this Web project.
This verifies source SHA-256 values, copies the assets to `src/assets/brand` and
`public/assets/brand`, and generates the vector geometry used by the React logo.
Commit all resulting files together; `node scripts/sync-brand-assets.mjs --check`
verifies the committed copies and generated geometry offline.
The five ImageGen animal avatars live in `public/assets`.
The avatar keys remain stable for saved profiles. The components retain the
initials and wordmark fallbacks for image loading errors.

The imported game view types are presentation models. API contracts live under
`src/api`. The generated Node game server and WebSocket client are excluded.

## Local typography and artwork

[fonts.css](src/fonts.css) loads variable WOFF2 files from [src/assets/fonts](src/assets/fonts).
The [Google Fonts text subsets](https://fonts.googleapis.com/css2?family=Commissioner:wght@400..700&family=Crimson+Pro:wght@600..700&family=Spline+Sans+Mono:wght@600..700&display=swap)
cover Latin and Latin Extended, including Č, Ć, Š, Ž and Đ. Vite hashes the
font files and copies [the licenses](public/licenses) into the production build.

The [Material Symbols Outlined subset](https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&icon_names=add,add_circle,arrow_back,arrow_forward,check,check_circle,close,cloud_done,content_copy,emoji_events,error,group,hourglass_top,how_to_vote,link,login,mail,person_add,play_arrow,remove,star,tag,wifi_off&display=block)
contains the 23 icon names used by the screens. When adding an icon, update the
sorted `icon_names` list in this link and replace the WOFF2 file with the one
referenced by the new stylesheet. Keep the weight and fill axes.

The shared `.atlas-frame` on the page body repeats the [Christmas pattern](src/assets/textures/pattern_atlas_christmas.webp)
every 340 CSS pixels in both directions. To restore the [classic pattern](src/assets/textures/pattern_atlas_classic.webp)
after the holidays, change the filename in `--atlas-pattern` in [index.css](src/index.css)
to `pattern_atlas_classic.webp` and rebuild. Vite bundles only the selected pattern.
Both WebP files retain the 1254 × 1254 resolution of the [Stitch originals](https://stitch.google.com/projects/654413114053651465).
The app loads its fonts, icons and artwork locally.

The first visit opens a profile dialog. After creation, the header shows the
saved nickname and avatar in read-only mode.

## Client diagnostics

Development builds write structured events to the console and load Web Vitals
after page load. Use the console debug level to inspect HTTP timings. A missing
visitor profile is expected. A successful SignalR subscription and the subsequent
room refresh have separate outcomes. A reconnect alone does not confirm recovery.

Use the typed logger in `src/observability/logger.ts`. Add event names to
`events.ts` and explicitly allow safe fields in `sanitization.ts`. HTTP operations
own their outcomes in `requests.ts`. Avoid reporting a second failure in a screen.
Never include URLs, room codes, player data, votes, answers, credentials, request
bodies or exception text. Set `VITE_BUILD_REVISION` to a 7–40 digit hexadecimal
Git SHA at build time if available. The default revision is `unknown`.

Production uses a silent reporter. No client diagnostics are stored or exported.
The localized React recovery screen remains active. Remote collection belongs to
[FE-09](../../docs/01-interesting-geography-quiz/08-plan/frontend-localization-and-monitoring.md#fe-09-central-monitoring).
Retry remounts the application and can only recover data already saved by the server.

## Verification

[Frontend CI](../../.github/workflows/frontend-ci.yml) runs on pull requests to
`main` that change source code, Docker configuration or the workflow itself.
The quality job uses Node.js 24. Run the same checks from the Web directory.

```powershell
npm ci
npm run typecheck
npm run lint
npm run test:coverage -- --maxWorkers=2
npm run build
npm run bundle:size
```

The compiler checks types and unused declarations. ESLint checks JavaScript,
TypeScript and the Rules of Hooks. Vitest collects V8 coverage for application
source files, including files that no test imports. Open `coverage/index.html`
locally or download the `web-coverage` artifact within 14 days. The report
also includes LCOV and JSON summaries. The workflow summary lists total raw
and gzip bytes for built JavaScript and CSS, excluding source maps and fonts.
Coverage and size are reported without enforcing numeric thresholds.

A separate job builds the Web and API images, starts the Compose stack with
a temporary PostgreSQL volume, runs the Web integration tests against the API
and removes the stack. Run `npm test` locally for the standard suite.

Vitest covers cookie-based API requests, absent sessions, failures, restoration,
profile submission and all seven screen fixtures. The production build includes
strict TypeScript checking. To check two independent sessions against a disposable local stack, set
`BRAINTAB_LOBBY_TEST_URL` to the local API or web origin and run
`npm test -- src/lobby.integration.test.ts`. This creates test profiles and rooms.
Use the API with the TrackRoundReadiness migration applied. Two independent
sessions verify draft and vote privacy, retries, round notifications and final scores.
Without this variable the integration suite is skipped.

Backend session integration tests reside in
`tests/BrainTab.Categories.IntegrationTests/Sessions` and require Docker.

### Multiplayer E2E

Use Node 24, Docker with Compose 2.24.4 or newer and Chromium. From this
directory, run `npm ci` and `npx playwright install chromium`. On a Linux
runner, add `--with-deps` to install the browser's system dependencies.

| Command | Coverage |
|---|---|
| `npm run test:e2e` | All profile, lobby and multiplayer tests |
| `npm run test:e2e:smoke` | Scenarios tagged `@smoke`, including the full two-round game |
| `npm run test:e2e -- two-rounds --repeat-each=3` | Three independent runs of the game with no retries |
| `npm run test:e2e:headed` | Run with a visible browser for local diagnosis |
| `npm run test:e2e:report` | Open the most recent local HTML report |

The [runner](scripts/e2e.mjs) creates a unique Compose project and database,
applies migrations, builds the API and Web images and checks the anonymous
profile through the Web proxy. Only Web publishes a port, allocated on
loopback. The runner removes its stack and volumes on exit, including test
failures. If it is forcibly interrupted, identify the disposable project by
the random name printed at startup before removing any resources.

[Frontend E2E](../../.github/workflows/frontend-e2e.yml) runs the full suite
against the selected PR or deployment revision. CI sets `E2E_APP_ROOT` to
a separate checkout of the application. The workflow revision supplies the
tests, npm lockfile and Compose override, so the selected application can
predate Playwright. Local runs default to the current repository. Manual
workflow runs can select smoke or all.

CI runs the two-round scenario three consecutive times with fresh player
contexts. A single failure fails the job. The `chromium-report` artifact is
retained for seven days. Open its extracted `index.html` to find the failed step, screenshots
and trace. Treat traces as private because they include disposable session
data. On failure, the job log includes a filtered service timeline.
See the [two-round scenario](e2e/tests/two-rounds.spec.ts) and
[scoring example](../../docs/01-interesting-geography-quiz/08-plan/25-smoke-test.md).

## Optional diagnostics transport

The default client does not send telemetry. To exercise the transport on an isolated instance, enable `VITE_CLIENT_DIAGNOSTICS=true` at build time and `Diagnostics__Enabled=true` on the test API. Use the same full build revision in both. The client sends same-origin JSON without credentials or redirects to `/api/diagnostics/v1`. Each envelope contains the revision and up to eight events. The in-memory queue holds 32 entries including an outstanding request. A transient failure, HTTP 429 or server error permits one delayed retry. A disabled endpoint stops delivery for the page.

The API accepts at most 4096 bytes and 120 batches per minute per process. It checks the entire payload before recording a measurement. Unknown fields and event names are rejected. Never include answers, nicknames, room codes, addresses, tokens or arbitrary error details. The API records aggregate client event counts, durations in milliseconds and unitless CLS under the current host revision. Report these as untrusted client observations. In-memory instruments do not by themselves confirm dashboard delivery.

Run `node --test tests/client-diagnostics.test.mjs` from the repository root on Node 24 to verify the queue, field selection, backoff and disabled receiver behavior.

### Disposable dashboard check

The PR E2E runner adds `compose.client-pilot.yaml` only to its own isolated
stack. A real Chromium session observes a failed answer save and a successful
socket recovery. The Web client sends a capped envelope to the API. The
API validates the full build revision and emits a counter from its dedicated
client meter. Export requires both the synthetic traffic setting and the
explicit pilot switch. The internal Collector drops all but the selected event
counts, attaches the server-validated revision and exposes them to Prometheus.

The runner loads the provisioned Grafana panel and executes its PromQL through
the authenticated Grafana data source proxy. It requires positive counts for
the failed save, reconnect and all three Web Vitals on that exact build.
The panel shows accepted sample counts, not unique players, latency percentiles
or raw observations. The test verifies the panel data, not rendered pixels.
This profile is for synthetic CI traffic only. It creates no hosted exporter.

The v1 transport reports one terminal observation per interrupted session.
After the transport reconnects, a current room snapshot must also arrive for
`signalr.recovery_succeeded`. A failed recovery, tab replacement or early
disposal produces `signalr.recovery_failed`, `signalr.recovery_replaced`
or `signalr.recovery_cancelled`. Only the event name and elapsed milliseconds
are sent. The disposable dashboard check requires successful room recovery
in addition to transport reconnection.

The disposable PR delivery trial uses the v1 reporter after two independent
recipients have displayed the exact committed room version. For each one,
the runner posts only `signalr.delivery_received` and
`signalr.delivery_displayed` with elapsed milliseconds to the loopback Web
origin. The runner keeps all event, room and recipient identifiers local.
The acknowledgement duration runs from visible display to the HTTP 202
response, including the batch delay. Missing responses never count as zero.
The dashboard also checks the two aggregate event counts. This synthetic
trial does not enable live tracking or establish a production percentile.

Room starts in the isolated trial are spaced at least 12 seconds apart to
share the diagnostic receiver with automatic client samples. Pacing happens
before room creation and is excluded from all observed durations. The
receiver limit, retry policy and requirement for every confirmation remain
unchanged.
