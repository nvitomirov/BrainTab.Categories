# Categories web API

For a hosted test deployment, see the
[Render Free and Supabase Free runbook](../../docs/deployment/render-supabase.md).
The combined image also serves React routes and static assets.

`GET /api/health` returns HTTP 200 with `status: "ok"`, `mock: false` and `revision` when the process can serve requests, even if PostgreSQL is offline. The revision is a lowercase 40-character commit SHA or `unknown` if validation fails.

`GET /api/health/startup` returns 503 with `status: "starting"` if the server can respond before host initialization finishes. Once the host signals `ApplicationStarted`, it returns 200 with `status: "started"` even during a database outage.

`GET /api/health/ready` returns 200 with `status: "ready"` only after startup when the database is reachable and expected EF migrations are applied. Otherwise it returns 503 with `status: "unavailable"`. All three probes include a validated image revision
and bypass session lookup. They never run migrations. `Deployment__RequireDatabase=true`
rejects startup when PostgreSQL configuration is missing.

This ASP.NET Core API serves a multiplayer geography quiz. Profiles, anonymous sessions, lobby creation, membership, game start, draft saves, submissions, room reads, review reads, votes, results, continuation, departure and host termination use PostgreSQL.

Run it with `dotnet run --project src/BrainTab.Categories.Api`. The API disables caching.

## HTTP request logs

The API writes structured `HttpRequestCompleted` events to stdout through Serilog. Use the [HTTP logging guide](../../docs/observability/logging-guidelines.md#http-request-completion) for fields, filters and configuration. Set `Logging__HttpRequests__Enabled=false` to disable request events while retaining host and migration logs.

## Round expiration

Docker Compose configures PostgreSQL and applies migrations before starting the API. When running the API directly, set `BRAINTAB_POSTGRESQL` to a PostgreSQL database with the infrastructure migrations applied. Each configured API replica runs a round expiration worker. Replicas can process different expired rounds concurrently. See [persisted reviews](#persisted-reviews) for the PostgreSQL-backed routes.

## Anonymous sessions

Serve session requests over HTTPS. For local browser testing, run the project with its HTTPS launch profile and a migrated PostgreSQL database. `POST /api/profile` creates a participant and issues a `__Host-braintab-session` cookie with `Secure`, `HttpOnly`, and `SameSite=Lax`. PostgreSQL stores the token hash. If the browser already has a valid session, the route returns its existing profile.

The browser sends the cookie when reading the profile or using the persisted review routes. `POST /api/session/renew` extends a valid session and sets the updated cookie expiry. Sessions last seven days from creation or renewal. Profile reads and renewal return HTTP 401 for missing, invalid, or expired sessions. These routes return HTTP 503 when PostgreSQL is unconfigured.

## Rooms

Use the session cookie from `POST /api/profile` for all room commands and reads. To create a lobby, send `POST /api/rooms` with an optional configuration. Defaults are four players, 90 seconds for entry, 15 seconds per review category, and seven columns. Choose 2–8 players and 30–300 seconds for entry. Rooms accept 1–12 columns. Custom columns need unique IDs of at most 64 Unicode scalar values and non-empty names of at most 28.

Read `GET /api/game-languages` before creating a room. Each array entry contains a `locale`, its ordered `alphabet` and ordered `columns` with `id` and `name`. Send the exact locale in `configuration.gameLanguage`. Optionally send `configuration.excludedLetters` as distinct exact alphabet entries (including intact digraphs); the server rejects unknown letters, duplicates, and an empty remaining pool. The saved room alphabet contains only permitted letters. Unknown or incomplete configurations return HTTP 400 on creation. Omit the field for legacy Serbian Latin behavior with the supplied labels. The server resolves built-in names by ID for language-aware clients. Give each custom column a distinct ID such as `custom-<uuid>` to preserve its name even when it matches a built-in label.

### Adding a game language

The migration seeds `sr-Latn` and `en`. To publish another game locale, use a single transaction to insert a BCP 47 locale, its ordered letters and a translation for each ID in `default_categories`. Keep multi-character letters such as `Lj` in one array element. The catalog excludes empty alphabets, blank or duplicate letters and missing or blank translations. Category order comes from `sort_order`.

The following example uses a sample German letter set for a local test database. Agree on the draw rules before publishing a locale.

```sql
BEGIN;
INSERT INTO game_alphabets (locale, alphabet)
VALUES ('de-DE', string_to_array('A B C D E F G H I J K L M N O P Q R S T U V W X Y Z Ä Ö Ü', ' '));

INSERT INTO default_category_translations (category_id, locale, name) VALUES
    ('city', 'de-DE', 'Stadt'), ('country', 'de-DE', 'Land'),
    ('mountain', 'de-DE', 'Berg'), ('animal', 'de-DE', 'Tier'),
    ('plant', 'de-DE', 'Pflanze'), ('object', 'de-DE', 'Gegenstand'),
    ('name', 'de-DE', 'Name');
COMMIT;
```

Confirm that the new entry appears in `GET /api/game-languages` and reopen the creation form. The interface translation catalogs are independent. The server copies the selected alphabet into `rooms.alphabet` and stores resolved labels in `room_columns`. Edits to reference data affect new rooms only. The room snapshot exposes `configuration.alphabet` so clients can show the original letters even after the catalog changes.

### Joining a room

Share the returned `snapshot.invitationPath` or `snapshot.roomCode`. Updated clients send `pronounceableCode: true` on the create command to receive five consonant-vowel syllables (ten letters). Clients that omit the flag still receive a legacy six-character code. Existing codes and receipts stay valid. On the updated server both formats are accepted for join, read and live registration regardless of the create flag; an older already-open frontend needs a reload before joining a new word code. Roll back generation by omitting the flag, not by reverting the compatible readers. The new generator samples uniformly with a cryptographic RNG, filters a small denylist of obvious objectionable fragments (not a guarantee for every language), and keeps at least 3,207,168,000 possible words (31.57 bits) versus 1,073,741,824 legacy values. Room codes locate rooms, not authorization; the membership checks, rate limits and collision retry are unchanged. A second session joins through `POST /api/rooms/{code}/join`. Codes are case-insensitive. Joining again keeps the same membership and version, including when the room is full or play has started. A new membership increments the version and records a pending `PlayerJoined` outbox event in the same transaction.

**Migration from v0.1.0.** The former `GET /api/rooms/{code}/resync` route now returns HTTP 404. Use `GET /api/rooms/{code}` with the player's session cookie for initial reads and [recovery after reconnection](../../docs/01-interesting-geography-quiz/05-sequences/15-disconnect-and-reconnect.md). Omit `X-Mock-Player` and `?phase=`. The server determines the player from the session and the phase from persisted state.

The room response includes the current `stateVersion`. The player IDs in a room identify memberships. The server derives `currentPlayerId` from the session. A lobby has `round: null`. During `answering`, `round.myAnswers` contains only your saved answers. During `reviewing`, `round.review` exposes filled answers for the active column only. The `isActive` flag represents membership. Use `status` and `reconnectDeadline` for presence.

Create, join, start, save, submit, vote, continue, finish and leave require a non-empty UUID in `commandId`. Generate a new UUID for each user action, for example with `crypto.randomUUID()`. Missing, malformed and all-zero values return HTTP 400. Create, join, start, save, submit, finish, leave and continue store a receipt per participant. Retry with the original ID and payload to recover a lost response. Reusing a stored ID with different input returns HTTP 409. Refresh the room to get the latest snapshot.

Apply `UseUuidCommandIds` before deploying the API and update clients together. PostgreSQL stores command IDs as `uuid`. Existing canonical UUIDs keep their keys. Legacy text keys and duplicate spellings receive generated UUIDs, with original strings retained for rollback. Clients with pending non-UUID commands must refresh state before deciding whether to send a new command.

The shared game phases are `lobby`, `answering`, `reviewing`, `results` and `finished`. The last phase is reserved for game completion.

Invalid input returns HTTP 400. Client-safe errors contain stable `code` and English `error` fields; translate by `code`, not by message text. Missing or expired sessions return 401, non-member reads return 403, and unknown codes return 404. Joining a full room returns 409 with `ROOM_FULL`; starting an already started game returns 409 with `GAME_STARTED`. Joining a closed room returns `ROOM_CLOSED` and a finished game returns `ROOM_FINISHED`. A participant attempting to create or join another room while holding an active membership receives `ACTIVE_ROOM_MEMBERSHIP` and `currentRoomCode` for that participant's own room. Return using the same session (`GET /api/rooms/{currentRoomCode}` and the normal live subscription), or explicitly leave the current room before retrying the invitation. Never abandon membership automatically; a conflicting join does not change either room, and a retry can still fail if the destination is full or closed. An HTTP admission committed before the first live connection has no connection lease to expire; the same return path recovers it. The admission log contains only the approved error code, not the recovery code.

An unconfigured database returns 503.

## Request rates

Game commands use one-minute fixed windows per authenticated participant and operation: create room 5, join room 10, save answer 120, and every other game command 30. Exceeding a quota returns HTTP 429 with `code: "RATE_LIMITED"` and integer `Retry-After` seconds. A client should retain entered data and wait before retrying. Another session or operation has an independent quota. Inactive partitions expire after two minutes and the in-memory store is bounded to 4,096 partitions; `ApiRateLimits__MaxPartitions` can lower or raise that bound up to 100,000. Operators can override a positive limit with `ApiRateLimits__<GameCommand>`, for example `ApiRateLimits__SaveAnswer=120`.

## Start a game

The host calls `POST /api/rooms/{code}/start` with a body such as `{ "commandId": "8184093f-e1bb-4a57-8456-b13434aabfd0" }`. The lobby needs at least two members. A non-host receives 403. Starting alone or starting again with a new command returns 409.

The transaction advances the room version once and saves the first round, its players and categories, the `GameStarted` event and the command receipt. The response includes `mock: false`, `commandId` and an entry snapshot. The round contains `roundId`, `number` (1), a random `letter`, `startedAt`, `endsAt` and an empty `myAnswers` array. Every round uses the saved, filtered `snapshot.configuration.alphabet`, excluding every previous drawn letter in that room. English uses A–Z and Serbian Latin includes Lj, Nj and Dž as single letters. Legacy creation requests that omit `configuration.previewLetters` retain immediate answer entry and the server computes the deadline from the room duration.

### Shared letter preview

Current clients opt in through `configuration.previewLetters: true`. The start or next-round snapshot then has phase `preview`, the selected letter and a 15-second preview deadline. No answer entry or submission is permitted during this phase. Only the current host can send `POST /api/rooms/{code}/rounds/{roundId}/letter-preview` with a command UUID and `redraw: true` to draw one unused replacement, or `redraw: false` to confirm. `round.canRedraw` tells clients whether an alternative is available. Both displayed letters remain consumed. Redraw never restarts the preview timer. The server locks the room and confirms once; a repeated UUID replays the original receipt. The expiration worker confirms after the preview deadline even if the host is disconnected. Answer entry begins only upon confirmation, at which point the full shared answer duration starts. Clients refresh on `RoundPreviewChanged` or `RoundStarted` as well as the initial `GameStarted` notification. The new phase is a coordinated frontend/backend contract change: old bundles must reload before joining preview-enabled new-client rooms.

The additive LetterPreview migration retains old room and round behavior with false defaults and a nullable discarded letter. All prior drawn letters are derived from persisted round rows under the room lock; no reset within the same room. A new room starts with a fresh pool. The schema migration is additive, but a previous runtime does not understand an active preview. Do not roll back to a pre-preview runtime while preview-enabled games are in progress; first finish or drain those games through the current runtime. Never down-migrate to erase consumed-letter history.

## Live room updates

Connect to `/hubs/game` with the anonymous session cookie and register listeners for `PlayerJoined`, `GameStarted`, `AnswersSubmitted`, `RoundReviewStarted`, `RoundReviewCompleted`, `ResultsReady`, `PlayerReady` and `RoundStarted`. Invoke `TakeOver(roomCode, tabId)` on entry and `Resume(roomCode, tabId)` on reconnect. The hub verifies membership and acknowledges the subscription with `roomCode`, `subscribed: true` and `mock: false`. Invoke `Unsubscribe(roomCode)` to stop receiving updates for that room.

After each successful subscription, refresh the room with `GET /api/rooms/{code}` to catch changes made while disconnected. A committed join produces a `PlayerJoined` notification with `eventId`, `roomId`, `memberId` and `roomVersion`. A committed start produces `GameStarted` with `eventId`, `roomId`, `roundId` and `roomVersion`. Refresh for legacy events without a version or when the version exceeds the displayed `stateVersion`. Ignore duplicate notifications and older snapshots.

The hub closes the connection at the session expiry recorded during authentication. After renewing a session, reconnect and subscribe again. The API worker dispatches committed outbox events to local SignalR groups. Run one API replica for live updates until a shared backplane is configured.

## Save an answer

Send `PUT /api/rooms/{code}/rounds/{roundId}/answers/{columnId}` with `{ "commandId": "dc8c1657-d307-4013-aac6-c83f8bec1a47", "answer": "Čačak" }`. Use the round UUID and column ID from the room snapshot. The session determines the player. The server preserves nonblank text as entered, up to 100 Unicode scalar values. Empty or whitespace-only text clears that cell and returns an empty string. Other cells remain unchanged.

A successful save returns `commandId`, `roomCode`, `roundId`, `columnId`, `playerId`, `answer`, `savedAt`, `stateVersion` and `mock: false`. Drafts are private. Saving leaves the shared room version unchanged and sends no SignalR notification. Refresh the room to read your latest `round.myAnswers`.

Use a fresh command ID for each edit. The answer and receipt commit together. An identical retry returns the original acknowledgement even after the deadline. Reusing the ID for another edit returns 409. A new edit after submission or at or after the deadline also returns 409. An invalid column or missing answer returns 400, an invalid session returns 401, a non-member receives 403 and a round outside the specified room returns 404.

## Submit saved answers

Wait for pending edits to finish. Send `POST /api/rooms/{code}/rounds/{roundId}/submit` with `{ "commandId": "7ed2c9de-a084-40f8-9325-d23e29328cee" }`. The server finalizes the caller's stored answers under the round lock. Empty and partial submissions are valid. It checks server time after acquiring the lock. A new submission at or after the deadline, another submission with a new ID or a later edit returns 409.

The acknowledgement contains `commandId`, `roomCode`, `roundId`, `submitted`, `submittedAt`, `isFirstSubmission`, `phase`, `stateVersion` and `mock: false`. An identical retry returns the original acknowledgement. The first submission leaves `round.endsAt` unchanged. The last submission opens review immediately. Expiration also opens review. Each submission increments the shared version once, including when it starts review. Expiration increments the version if it starts review.

Refresh the room over HTTP to see each member's `submittedRound` flag and the caller's own `round.submittedAt`. During answering, drafts remain private. During review, the active column uses `round.reviewEndsAt`. A committed submission publishes `AnswersSubmitted` with `eventId`, `roomId`, `roundId`, `memberId` and `roomVersion`. The final submission or timer also publishes `RoundReviewStarted` with `eventId`, `roomId`, `roundId`, `columnId`, `reviewEndsAt` and `roomVersion`. Neither notification contains answers. The final submission and review share a version. Fetch the full snapshot on the first newer notification, regardless of delivery order.

## Persisted reviews

With PostgreSQL configured, `GET /api/rooms/{code}/rounds/{roundId}/reviews/current` returns the active category, its deadline, and all participants’ answers, including empty entries to members of the round. Before review starts and after it ends, it returns HTTP 409. Each answer includes the ID to use when voting and a `canVote` flag. The flag is false for empty, own or already rated answers and after the deadline. Author nicknames and state versions remain to be connected to the review response.

Apply `ShortenCategoryReview` before deploying. Existing rounds retain their saved review duration. Review advances on the last required vote or after 15 seconds. A category with no filled answers is shown for 3 seconds without voting.

Every transition increments the room version once. Each new category publishes `RoundReviewStarted`. After the final category, `RoundReviewCompleted` carries `eventId`, `roomId`, `roundId` and `roomVersion`. Refreshing the room returns `phase: "results"` with the stored scores in `round.results`.

### Round results

Apply `PersistRoundScores` before deploying the API. The worker locks the round, calculates scores and writes both result tables, the completion marker and outbox notifications in one transaction. Previously completed rounds without scores are picked up by the worker. A normal completion publishes `RoundReviewCompleted` and `ResultsReady` with the same room version. Either event can trigger a snapshot refresh.

Only room members can read results from current and previous rounds. The endpoint returns HTTP 409 while scores are pending. Empty or majority-rejected answers earn zero. Within each column, accepted answers are trimmed, normalized to Unicode Form C and compared in invariant uppercase. A duplicate earns five points and a unique accepted answer earns ten; it earns twenty instead when every other participant in that category left the answer blank. A rejected non-empty answer is still an attempt, so it does not trigger the twenty-point bonus. The stored text and previously persisted scores are preserved. Equal totals share a rank and the next position skips the tied places (1, 1, 3). The room snapshot includes separate `standings` in results and finished phases, aggregating saved scores from completed rounds by room member ID; a finished snapshot keeps `round: null`. Lobby standings are empty, and no aggregation is performed during entry or voting. The historical round-results endpoint still returns only that round's scores.

### Next round

Apply `TrackRoundReadiness` after `PersistRoundScores`. Send a command UUID to `POST /api/rooms/{code}/rounds/{roundId}/continue` after scoring. The server identifies the caller through the session. The response includes `waitingFor` membership IDs, `stateVersion` and a nullable `nextRoundId`. A retry with the original command ID returns the original receipt. A fresh command for a previous round returns HTTP 409.

The room snapshot exposes `members[].readyForNext`. A new confirmation emits `PlayerReady` unless it starts the next round. When everyone is ready, the same locked decision is used for continuation and departure. If there are unused letters and at least two players, it creates the new numbered round with fresh submissions, emitting `RoundStarted` for immediate entry or `RoundPreviewChanged` for preview. If no letters remain, the room becomes finished and emits `GameFinished` with no new round. Refresh on those notifications. The last played round remains scored and readable.

### Load-test compatibility

The fixed-room endurance workload before finite alphabets assumed an unlimited sequence of rounds; an exhausted, finished room is now a valid terminal state, not a timeout. Verify small-pool exhaustion separately. For a future timed endurance run, create fresh rooms on exhaustion with the same actors, explicitly report rollover and cleanup, and label this as a different workload. Do not compare its p95 directly with the fixed-room baseline or weaken the existing target and lock guards. The OBS-09 display trial now measures the committed answering transition from a confirmed preview; keep its reported origin distinct from the previous immediate-start trial.

### Persisted review votes

The room snapshot and current review expose only the caller's `myVote` on each answer. Values are `true` for acceptance, `false` for rejection and `null` for no vote. Votes are final. Only a vote that advances the review changes the public room version.

The vote route accepts the stored round UUID, an `answerId` returned by the review GET route, and the active column key in the request body. For example, send `{"commandId":"19d2769b-3669-4dca-82a5-a4b63131bf8d","accepted":false,"columnId":"city"}` to reject an answer. Both routes resolve the player from the authenticated principal's name identifier claim, which must be the participant UUID. They use the round's saved membership to check access.

Both routes accept the anonymous session cookie and return HTTP 401 without a valid participant identity. They return HTTP 503 when PostgreSQL is unconfigured.

## OpenAPI and Swagger

The HTTP contract is available as an OpenAPI 3 document at `/swagger/v1/swagger.json`. Open `/swagger` for the Swagger UI, where every HTTP route has a summary and description. The SignalR hub is listed below but is not part of the OpenAPI HTTP document.

## Routes

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Reports API liveness and revision without a database query. |
| GET | `/api/health/startup` | Reports host initialization and revision without a database query (200 or 503). |
| GET | `/api/health/ready` | Reports database and migration readiness and revision (200 or 503). |
| GET | `/api/profile` | Returns the participant for the current session. |
| POST | `/api/profile` | Creates a profile and issues a session cookie, or returns the profile for an existing valid session. |
| POST | `/api/session/renew` | Extends a valid session and returns the participant and updated expiry. |
| POST | `/api/rooms` | Creates a lobby and host membership and returns a snapshot with an invitation path. |
| POST | `/api/rooms/{code}/join` | Creates or restores a membership and returns a personalized snapshot. |
| GET | `/api/rooms/{code}` | Returns room settings, version, memberships and the personalized current round, if started. |
| POST | `/api/rooms/{code}/start` | Starts the game and returns the persisted first round in the host's snapshot. |
| PUT | `/api/rooms/{code}/rounds/{roundId}/answers/{columnId}` | Saves or clears the current member's draft for one column. |
| POST | `/api/rooms/{code}/rounds/{roundId}/submit` | Finalizes saved answers and opens review when everyone has submitted. |
| GET | `/api/rooms/{code}/rounds/{roundId}/reviews/current` | Returns the active category's filled answers, review deadline, and voting eligibility for each answer. |
| POST | `/api/rooms/{code}/rounds/{roundId}/reviews/{answerId}/votes` | Acknowledges the vote. With PostgreSQL and a stored round, persists the decision for the resolved voter. |
| GET | `/api/rooms/{code}/rounds/{roundId}/results` | Returns stored scores, vote counts, reasons, totals and ranks for the requested round. |
| POST | `/api/rooms/{code}/rounds/{roundId}/continue` | Confirms readiness and starts the next round on the final confirmation. |
| POST | `/api/rooms/{code}/leave` | Ends membership immediately. |
| POST | `/api/rooms/{code}/finish` | Ends the game for all members. Only the host can finish it. |
| SignalR | `/hubs/game` | Authenticated room members can subscribe to and unsubscribe from `PlayerJoined`, `GameStarted`, `AnswersSubmitted`, `RoundReviewStarted`, `RoundReviewCompleted`, `ResultsReady`, `PlayerReady` and `RoundStarted` notifications. |

Request bodies are JSON. `POST /api/profile` accepts `{ "nickname": "Ana", "avatar": "fox" }`. The optional `avatar` string is an image key for the frontend. Room creation accepts `{ "commandId": "80fe90ca-7aa5-4732-90a2-01e38fa53775", "configuration": { "playerCapacity": 4, "roundDurationSeconds": 90, "columns": [{ "id": "city", "name": "Grad" }] } }`. Configuration is optional. Create, join and start wrap the room snapshot in `snapshot`.

## Room lifecycle

Apply the `RoomLifecycle` migration before deployment. A participant can hold one active lobby or game membership. Joining during entry uses the existing deadline. During review, a new member waits for results and can confirm the next round. After a voluntary departure the same participant may rejoin a lobby with a new membership. Historical answers, votes and scores remain attached to the original membership.

The earliest remaining member inherits the host role. A solo player completes the round and waits at results for a second player. A final departure closes the room immediately. Host termination stops play without scoring an unfinished round. Both commands require a command UUID.

The web client calls `TakeOver(code, tabId)` on opening a room and `Resume(code, tabId)` after a transport interruption. Mutating requests carry the tab UUID in `X-Game-Tab`. A displaced tab receives `TabReplaced`. The current connection calls `Heartbeat` every 15 seconds. A disconnect reserves the seat for five minutes (300 seconds). A tab must reconnect before the deadline. Both `Resume` and `TakeOver` return `subscribed: false` and `unavailable: true` when membership has expired. The worker checks every 5 seconds and detects silent connection loss after a 45-second lease. These intervals are configured in `RoomLifecycle`.

Refresh the personalized snapshot after `PlayerDisconnected`, `PlayerReconnected`, `PlayerLeft`, `HostChanged`, `GameFinished` or `RoomClosed`. Related notifications share a room version. The database stores connection ownership across API restarts. Multi-instance SignalR delivery requires a shared backplane.
