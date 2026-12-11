# Categories web API

This ASP.NET Core API serves a multiplayer geography quiz. Profiles, anonymous sessions, review reads, and votes use PostgreSQL. Room commands, answer entry, and results still serve sample responses.

Run it with `dotnet run --project src/BrainTab.Categories.Api`. The API disables caching. The example room code is `GEOG42`, the sample round ID is `round-001`, and the sample players are Ana, Marko, and Iva.

## Round expiration

Docker Compose configures PostgreSQL and applies migrations before starting the API. When running the API directly, set `BRAINTAB_POSTGRESQL` to a PostgreSQL database with the infrastructure migrations applied. Each configured API replica runs a round expiration worker. Replicas can process different expired rounds concurrently. See [persisted reviews](#persisted-reviews) for the PostgreSQL-backed routes.

## Anonymous sessions

Serve session requests over HTTPS. For local browser testing, run the project with its HTTPS launch profile and a migrated PostgreSQL database. `POST /api/profile` creates a participant and issues a `__Host-braintab-session` cookie with `Secure`, `HttpOnly`, and `SameSite=Lax`. PostgreSQL stores the token hash. If the browser already has a valid session, the route returns its existing profile.

The browser sends the cookie when reading the profile or using the persisted review routes. `POST /api/session/renew` extends a valid session and sets the updated cookie expiry. Sessions last seven days from creation or renewal. Profile reads and renewal return HTTP 401 for missing, invalid, or expired sessions. These routes return HTTP 503 when PostgreSQL is unconfigured.

## Persisted reviews

With PostgreSQL configured, `GET /api/rooms/{code}/rounds/{roundId}/reviews/current` returns the active category, its deadline, and its filled answers to members of the round. Before review starts, it returns HTTP 409. Each answer includes the ID to use when voting and a `canVote` flag. The flag is false for the player's own answer and for all answers after the deadline. Author nicknames and state versions remain to be connected to the review response.

### Persisted review votes

The vote route accepts the stored round UUID, an `answerId` returned by the review GET route, and the active column key in the request body. For example, send `{"accepted":false,"columnId":"city"}` to reject an answer. Both routes resolve the player from the authenticated principal's name identifier claim, which must be the participant UUID. They use the round's saved membership to check access.

Both routes accept the anonymous session cookie and return HTTP 401 without a valid participant identity. They return HTTP 503 when PostgreSQL is unconfigured.

## OpenAPI and Swagger

The HTTP contract is available as an OpenAPI 3 document at `/swagger/v1/swagger.json`. Open `/swagger` for the Swagger UI, where every HTTP route has a summary and description. The SignalR hub is listed below but is not part of the OpenAPI HTTP document.

Set `X-Mock-Player: marko` or `X-Mock-Player: iva` to select another player's perspective. Omitting the header selects host Ana. Use `?phase=lobby`, `?phase=entry`, `?phase=review`, or `?phase=results` on room snapshot and resync requests. The default is `lobby`. These controls make every phase independently accessible without a running game.

## Routes

The sample round uses one timeline per API process. Its entry period starts on the first request for round data. The first category's review deadline falls 15 seconds after entry closes. Choosing a phase previews that phase on the same timeline. Room reads, review reads, and resync preserve the original deadlines.

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Returns service health and the mock indicator. |
| GET | `/api/profile` | Returns the participant for the current session. |
| POST | `/api/profile` | Creates a profile and issues a session cookie, or returns the profile for an existing valid session. |
| POST | `/api/session/renew` | Extends a valid session and returns the participant and updated expiry. |
| POST | `/api/rooms` | Echoes optional room settings in a lobby snapshot with code `GEOG42`; no room is stored. |
| POST | `/api/rooms/{code}/join` | Returns a lobby snapshot for the selected player and echoes the command ID; no membership is stored. |
| GET | `/api/rooms/{code}` | Returns a personalized lobby, entry, review, or results snapshot selected by `phase`. Entry contains only the selected player's answers. |
| GET | `/api/rooms/{code}/resync` | Returns the same snapshot as the room read to simulate recovery after a connection loss. |
| POST | `/api/rooms/{code}/start` | Returns an entry-phase snapshot with a sample letter and deadline; the room state is unchanged. |
| PUT | `/api/rooms/{code}/rounds/{roundId}/answers/{columnId}` | Echoes the submitted answer and identifiers with a sample save time; the answer is not stored. |
| GET | `/api/rooms/{code}/rounds/{roundId}/reviews/current` | Returns the active category's filled answers, review deadline, and voting eligibility for each answer. |
| POST | `/api/rooms/{code}/rounds/{roundId}/reviews/{answerId}/votes` | Acknowledges the vote. With PostgreSQL and a stored round, persists the decision for the resolved voter. |
| GET | `/api/rooms/{code}/rounds/{roundId}/results` | Returns fixed per-cell scores, reasons, totals, and ranking with 0, 5, and 10 point examples. |
| POST | `/api/rooms/{code}/rounds/{roundId}/continue` | Acknowledges readiness and returns a sample waiting-for list; no next round starts. |
| POST | `/api/rooms/{code}/leave` | Acknowledges departure; the sample membership remains unchanged. |
| SignalR | `/hubs/game` | `Subscribe(roomCode)` joins an unverified mock group and returns an acknowledgement; `Unsubscribe(roomCode)` leaves it. No live events are published. |

Request bodies are JSON. `POST /api/profile` accepts `{ "nickname": "Ana", "avatar": "fox" }`. The optional `avatar` string is an image key or name for the frontend to resolve, not an emoji or image data. Room creation accepts `{ "commandId": "...", "configuration": { "playerCapacity": 4, "roundDurationSeconds": 90, "columns": [{ "id": "city", "name": "Grad" }] } }`; both fields are optional. Join, start, continue, and leave accept `{ "commandId": "..." }`. Save answer accepts `{ "commandId": "...", "answer": "Atina" }`, and vote accepts `{ "commandId": "...", "accepted": true }`. Create, join, and start responses wrap their room snapshot in `snapshot`. Command IDs are echoed, with no receipt storage.

The entry snapshot includes only the selected player's answer text. The review snapshot exposes answers for the active category. The results fixture demonstrates a rejected answer worth 0, an accepted duplicate worth 5, and a unique answer worth 10.

Room creation, joining, answer entry, results, and SignalR subscriptions still use sample data or acknowledgements. These areas remain to be connected to application handlers, persistence, and authorization.
