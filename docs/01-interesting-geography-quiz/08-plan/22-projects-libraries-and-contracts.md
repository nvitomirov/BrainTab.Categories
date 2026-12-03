# 22. Projects, libraries, and contracts

## Repository organization

The table proposes the full solution layout. The tracked repository currently contains `BrainTab.Scattegories.Domain` and `BrainTab.Scattegories.UnitTests`; the `GeographyQuiz.*` names below are placeholders for components that have not yet been added.

| Proposed project | Role | Key types or libraries |
|---|---|---|
| apps/web | React SPA for mobile and desktop | TypeScript, Vite, React Router, React Hook Form, Zod |
| apps/web — state and transport | HTTP commands, room snapshot, local draft, live connection | TanStack Query, Zustand, SignalR JavaScript client, SessionService, RoomApi, RealtimeService, ServerTimer |
| GeographyQuiz.Api | REST, authorization, room group subscriptions, and event delivery | ASP.NET Core, GameHub, error and rate-limiting middleware |
| GeographyQuiz.Contracts | Input commands, command responses, snapshots, and events | Command ID, round ID, state version, validation errors |
| GeographyQuiz.Application | Processes user intentions | CreateRoom, JoinRoom, StartGame, SaveAnswer, SubmitReview, FinalizeRound, ContinueGame, LeaveRoom, Resync |
| GeographyQuiz.Domain | Rules independent of network and database | Room, Round, GameStateMachine, RoomPolicy, ReviewPolicy, AnswerNormalizer, ScoreCalculator, example selection |
| GeographyQuiz.Infrastructure | Database, migrations, transactions, Redis, and publishing | Proposed adapters: EF Core with Npgsql, StackExchange.Redis, and Microsoft.AspNetCore.SignalR.StackExchangeRedis |
| GeographyQuiz.Worker | Round deadlines, delayed transitions, abandoned rooms | .NET BackgroundService; the same application handlers as the API |
| Test projects | Domain, API, real PostgreSQL and Redis, frontend, and full flow | Proposed for .NET: xUnit, WebApplicationFactory, Testcontainers. Planned for web: Vitest, React Testing Library, Playwright. |

## Screens and synchronization

A new player first chooses a nickname and optional avatar, then creates or joins a room. The invitation route retains the room code while a new player chooses a profile; a player with a valid session uses the existing profile. The lobby displays players and the invitation. The round screen shows the letter, time remaining, and fields with save status. Review shows the author, answer, and two choices. Results show points by column and confirmations to continue. On phones, fields and results stack vertically; on wider screens they may use a table.

The API identifies the anonymous session through a secure HttpOnly cookie. It checks membership and permissions for every command, read, and subscription. Before review, only the author can receive their answer text. A shared SignalR event carries a public phase or version change. After reconnecting, the client rejoins an authorized group and loads a personalized snapshot. Protected answers require a private caching policy.

PostgreSQL owns persistent state, deadlines, points, and command receipts. Redis holds short-lived presence data, cache, and coordination between instances. Results are published only after a successful transaction. A missed notification is resolved by rereading the database through the API. A worker in a separate process uses the same configured SignalR backplane to publish or delegates publishing to the API process.

## Plan references

[SignalR Redis backplane](https://learn.microsoft.com/aspnet/core/signalr/redis-backplane) · [ASP.NET Core hosted services](https://learn.microsoft.com/aspnet/core/fundamentals/host/hosted-services) · [Vite](https://vite.dev/guide/) · [Playwright](https://playwright.dev/docs/intro)

[← Documentation index](../00-index.md)
