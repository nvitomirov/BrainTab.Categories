# 22. Projects, libraries, and contracts

## Repository organization

The solution contains nine .NET projects. See the [current project diagram](../02-components/06-dotnet-projects.md), [current domain types](../02-components/05-dotnet-components.md), and [mock API guide](../../../src/BrainTab.Scattegories.Api/README.md).

| Status | Project or component | Role | Types or libraries |
|---|---|---|---|
| Current | `BrainTab.Scattegories.Domain` | Domain rules independent of transport and storage | `Participant`, `Room`, `RoomMember`, `RoomConfiguration`, `RoomColumn`, `RoomStatus`, `PlayerJoined` |
| Current | `BrainTab.Scattegories.Domain.UnitTests` | Tests for the current domain model | NUnit, FluentAssertions, NUnit3TestAdapter, Microsoft.NET.Test.Sdk |
| Current mock | `BrainTab.Scattegories.Api` | Static REST responses and a mock SignalR subscription hub | ASP.NET Core, SignalR, Swagger/OpenAPI; no sessions, persistence, authorization, or event publishing |
| Current | `BrainTab.Scattegories.ApiTests` | Tests for mock fixtures, routes, and OpenAPI | NUnit, WebApplicationFactory, Microsoft.NET.Test.Sdk |
| Current | `BrainTab.Scattegories.Application` | Processes game-start commands | `StartGameHandler`, `IGameStore`, `IGameStartedPublisher` |
| Current | `BrainTab.Scattegories.Application.UnitTests` | Tests game-start behavior | NUnit, FluentAssertions |
| Current | `BrainTab.Scattegories.Infrastructure` | PostgreSQL persistence and outbox dispatch | EF Core, Npgsql, migrations, `OutboxWorker` |
| Current | `BrainTab.Scattegories.Infrastructure.UnitTests` | Tests mappings and outbox behavior | NUnit, FluentAssertions |
| Current | `BrainTab.Scattegories.IntegrationTests` | Tests transaction rollback and event dispatch | NUnit, Testcontainers, PostgreSQL |
| Planned | `apps/web` | React SPA for mobile and desktop | TypeScript, Vite, React Router, React Hook Form, Zod |
| Planned | `apps/web` state and transport | HTTP commands, room snapshots, local drafts, live connection | TanStack Query, Zustand, SignalR JavaScript client; service names remain proposals |
| Planned expansion | `BrainTab.Scattegories.Api` | Replace fixtures with authorized commands, room subscriptions, and event delivery | Application handlers, error and rate-limiting middleware |
| Planned | `BrainTab.Scattegories.Contracts` | Input commands, responses, snapshots, and events | Command ID, round ID, state version, validation errors |
| Planned expansion | `BrainTab.Scattegories.Application` | Additional commands | CreateRoom, JoinRoom, SaveAnswer, SubmitReview, FinalizeRound, ContinueGame, LeaveRoom, Resync handlers |
| Planned expansion | `BrainTab.Scattegories.Infrastructure` | Redis coordination and SignalR publishing | StackExchange.Redis, SignalR Redis backplane |
| Planned | Round deadline worker | Delayed transitions and abandoned rooms | .NET BackgroundService using application handlers |
| Planned | `BrainTab.Scattegories.ArchitectureTests` | Dependency boundary tests | NUnit |
| Planned | Web test suites | UI, component, and browser tests | Vitest, React Testing Library, Playwright |

`Round.Start` sets `StartedAt` and calculates `EndsAt` from the configured duration. GameStateMachine, RoomPolicy, ReviewPolicy, AnswerNormalizer, and ScoreCalculator remain design concepts, not current classes.

## Screens and synchronization

A new player first chooses a nickname and optional avatar, then creates or joins a room. The invitation route retains the room code while a new player chooses a profile; a player with a valid session uses the existing profile. The lobby displays players and the invitation. The round screen shows the letter, time remaining, and fields with save status. Review shows the author, answer, and two choices. Results show points by column and confirmations to continue. On phones, fields and results stack vertically; on wider screens they may use a table.

In the target design, the API identifies the anonymous session through a secure HttpOnly cookie. It checks membership and permissions for every command, read, and subscription. Before review, only the author can receive their answer text. A shared SignalR event carries a public phase or version change. After reconnecting, the client rejoins an authorized group and loads a personalized snapshot. Protected answers require a private caching policy.

PostgreSQL owns persistent state, deadlines, points, and command receipts. Redis holds short-lived presence data, cache, and coordination between instances. Results are published only after a successful transaction. A missed notification is resolved by rereading the database through the API. A worker in a separate process uses the same configured SignalR backplane to publish or delegates publishing to the API process.

## Plan references

[SignalR Redis backplane](https://learn.microsoft.com/aspnet/core/signalr/redis-backplane) · [ASP.NET Core hosted services](https://learn.microsoft.com/aspnet/core/fundamentals/host/hosted-services) · [Vite](https://vite.dev/guide/) · [Playwright](https://playwright.dev/docs/intro)

[← Documentation index](../00-index.md)
