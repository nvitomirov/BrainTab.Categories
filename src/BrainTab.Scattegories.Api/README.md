# Mock web API

This ASP.NET Core API is a mock backend for a multiplayer geography quiz. It gives the frontend predictable responses for profiles, rooms, answer entry, review, and results while the game service is being built.

Run it with `dotnet run --project src/BrainTab.Scattegories.Api`. All JSON responses have an `X-Mock-Api: true` header and disable caching. The example room code is `GEOG42`, the round ID is `round-001`, and the sample players are Ana, Marko, and Iva.

## OpenAPI and Swagger

The HTTP contract is available as an OpenAPI 3 document at `/swagger/v1/swagger.json`. Open `/swagger` for the Swagger UI, where the routes and request bodies can be inspected and tried. The SignalR hub is listed below but is not part of the OpenAPI HTTP document.

Set `X-Mock-Player: marko` or `X-Mock-Player: iva` to select another player's perspective. Omitting the header selects host Ana. Use `?phase=lobby`, `?phase=entry`, `?phase=review`, or `?phase=results` on room snapshot and resync requests. The default is `lobby`. These controls make every phase independently accessible without a running game.

## Routes

| Method | Path | Mock response |
|---|---|---|
| GET | `/api/health` | Health and mock indicator |
| GET | `/api/profile` | Selected player profile |
| POST | `/api/profile` | Submitted nickname and avatar with a sample player ID |
| POST | `/api/session/renew` | Selected player and a sample expiry |
| POST | `/api/rooms` | Lobby snapshot and `GEOG42` code |
| POST | `/api/rooms/{code}/join` | Lobby snapshot for the selected player |
| GET | `/api/rooms/{code}` | Personalized snapshot for the selected phase |
| GET | `/api/rooms/{code}/resync` | Same snapshot as the room read |
| POST | `/api/rooms/{code}/start` | Entry snapshot and echoed command ID |
| PUT | `/api/rooms/{code}/rounds/{roundId}/answers/{columnId}` | Saved answer acknowledgement |
| GET | `/api/rooms/{code}/rounds/{roundId}/reviews/current` | Active city review with all three answers |
| POST | `/api/rooms/{code}/rounds/{roundId}/reviews/{answerId}/votes` | Vote acknowledgement |
| GET | `/api/rooms/{code}/rounds/{roundId}/results` | Per-cell scores, totals, and ranking |
| POST | `/api/rooms/{code}/rounds/{roundId}/continue` | Readiness acknowledgement |
| POST | `/api/rooms/{code}/leave` | Departure acknowledgement |
| SignalR | `/hubs/game` | `Subscribe(roomCode)` acknowledgement and `Unsubscribe(roomCode)` |

Request bodies are JSON. `POST /api/profile` accepts `{ "nickname": "Ana", "avatar": "🌍" }`. Room creation accepts `{ "commandId": "...", "configuration": { "playerCapacity": 4, "roundDurationSeconds": 90, "columns": [{ "id": "city", "name": "Grad" }] } }`; both fields are optional. Join, start, continue, and leave accept `{ "commandId": "..." }`. Save answer accepts `{ "commandId": "...", "answer": "Atina" }`, and vote accepts `{ "commandId": "...", "accepted": true }`. Create, join, and start responses wrap their room snapshot in `snapshot`. Command IDs are echoed, with no receipt storage.

The entry snapshot includes only the selected player's answer text. The review snapshot exposes answers for the active category. The results fixture demonstrates a rejected answer worth 0, an accepted duplicate worth 5, and a unique answer worth 10.

This mock does not create sessions or cookies, store commands, change room state, enforce deadlines or permissions, or publish live events. SignalR subscriptions only acknowledge the requested group. Replace these fixtures with application handlers, authorization, persistence, and event delivery before deployment as a real game service.
