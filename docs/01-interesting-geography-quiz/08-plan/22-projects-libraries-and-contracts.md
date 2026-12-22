# 22. Projects, libraries, and contracts

## Repository organization

The solution contains nine .NET projects. See the [current project diagram](../02-components/06-dotnet-projects.md), [current domain types](../02-components/05-dotnet-components.md), and [API guide](../../../src/BrainTab.Categories.Api/README.md).

| Status | Project or component | Role | Types or libraries |
|---|---|---|---|
| Current | `BrainTab.Categories.Domain` | Domain rules independent of transport and storage | `Participant`, `Room`, `RoomMember`, `RoomConfiguration`, `RoomColumn`, `RoomStatus`, `PlayerJoined` |
| Current | `BrainTab.Categories.Domain.UnitTests` | Tests for the current domain model | NUnit, FluentAssertions, NUnit3TestAdapter, Microsoft.NET.Test.Sdk |
| Current | `BrainTab.Categories.Api` | Session-based game routes, health checks and live room updates | ASP.NET Core, SignalR, Swagger/OpenAPI |
| Current | `BrainTab.Categories.ApiTests` | Tests for HTTP routes, hosting and OpenAPI | NUnit, WebApplicationFactory, Microsoft.NET.Test.Sdk |
| Current | `BrainTab.Categories.Application` | Handles game commands and personalized room reads | `StartGameHandler`, `GetRoomHandler`, `IRoomStore` |
| Current | `BrainTab.Categories.Application.UnitTests` | Tests game-start behavior | NUnit, FluentAssertions |
| Current | `BrainTab.Categories.Infrastructure` | PostgreSQL persistence and outbox dispatch | EF Core, Npgsql, migrations, `OutboxWorker` |
| Current | `BrainTab.Categories.Infrastructure.UnitTests` | Tests mappings and outbox behavior | NUnit, FluentAssertions |
| Current | `BrainTab.Categories.IntegrationTests` | Tests transaction rollback and event dispatch | NUnit, Testcontainers, PostgreSQL |
| Planned | `apps/web` | React SPA for mobile and desktop | TypeScript, Vite, React Router, React Hook Form, Zod |
| Planned | `apps/web` state and transport | HTTP commands, room snapshots, local drafts, live connection | TanStack Query, Zustand, SignalR JavaScript client; service names remain proposals |
| Current | `BrainTab.Categories.Api` | Bound game command rates per participant and operation | ASP.NET Core rate limiting middleware; stable error codes and `Retry-After` |
| Planned | `BrainTab.Categories.Contracts` | Input commands, responses, snapshots, and events | Command ID, round ID, state version, validation errors |
| Planned expansion | `BrainTab.Categories.Infrastructure` | Redis coordination and SignalR publishing | StackExchange.Redis, SignalR Redis backplane |
| Planned | Round deadline worker | Delayed transitions and abandoned rooms | .NET BackgroundService using application handlers |
| Planned | `BrainTab.Categories.ArchitectureTests` | Dependency boundary tests | NUnit |
| Planned | Web test suites | UI, component, and browser tests | Vitest, React Testing Library, Playwright |

`Round.Start` sets `StartedAt` and calculates `EndsAt` from the configured duration. GameStateMachine, RoomPolicy, ReviewPolicy, AnswerNormalizer, and ScoreCalculator remain design concepts, not current classes.

## Screens and synchronization

A new player first chooses a nickname and optional avatar, then creates or joins a room. The invitation route retains the room code while a new player chooses a profile; a player with a valid session uses the existing profile. The lobby displays players and the invitation. The round screen shows the letter, time remaining, and fields with save status. Review shows the author, answer, and two choices. Results show points by column and confirmations to continue. On phones, fields and results stack vertically; on wider screens they may use a table.

In the target design, the API identifies the anonymous session through a secure HttpOnly cookie. It checks membership and permissions for every command, read, and subscription. Before review, only the author can receive their answer text. A shared SignalR event carries a public phase or version change. After reconnecting, the client rejoins an authorized group and loads a personalized snapshot. Protected answers require a private caching policy.

PostgreSQL owns persistent state, deadlines, points, and command receipts. Redis holds short-lived presence data, cache, and coordination between instances. Results are published only after a successful transaction. A missed notification is resolved by rereading the database through the API. A worker in a separate process uses the same configured SignalR backplane to publish or delegates publishing to the API process.

## Error contract

Client-safe failures use a JSON object with stable `code` and human-readable `error`. Input boundaries use `INVALID_ROOM_CONFIGURATION`, `COLUMN_ID_TOO_LONG` or `ANSWER_TOO_LONG`; other invalid requests use `INVALID_REQUEST`. Room-capacity and repeated-start conflicts use `ROOM_FULL` and `GAME_STARTED`. Other conflicts use `CONFLICT` unless a more specific existing code applies, such as `INACTIVE_GAME_TAB`. Rate exhaustion uses `RATE_LIMITED` with HTTP 429 and `Retry-After` seconds. UI translations must depend on `code`, not the English `error` text.

## Plan references

[SignalR Redis backplane](https://learn.microsoft.com/aspnet/core/signalr/redis-backplane) · [ASP.NET Core hosted services](https://learn.microsoft.com/aspnet/core/fundamentals/host/hosted-services) · [Vite](https://vite.dev/guide/) · [Playwright](https://playwright.dev/docs/intro)

[← Documentation index](../00-index.md)
