# Interesting Geography Quiz — documentation index

All repository documentation is written and maintained in English. See [repository instructions](../../AGENTS.md).

Proposed architecture for a responsive web game opened from an invitation link. React displays the game, ASP.NET Core processes commands, SignalR sends changes to participants, PostgreSQL stores persistent game state, and Redis connects server instances and tracks presence.

Diagrams **01–20** follow the numbering from the original discussion. Documents **21–28** cover the rules, implementation plans, verification, and release procedures. Each diagram can be opened separately in a Markdown viewer that supports Mermaid.

## Current implementation

The .NET solution includes the API, domain, application, infrastructure, and five test projects. The API supports anonymous sessions and review voting with PostgreSQL. Several game routes still return sample responses. The [React client](../../src/BrainTab.Categories.Web/README.md) connects player profiles to server sessions. The [frontend implementation plan](08-plan/28-frontend-implementation.md) tracks its remaining API dependencies. See also the [domain components](02-components/05-dotnet-components.md), [project diagram](02-components/06-dotnet-projects.md), and [API guide](../../src/BrainTab.Categories.Api/README.md).

## 01. System overview

- [01. System context](01-overview/01-system-context.md)
- [02. System containers](01-overview/02-system-containers.md)

## 02. Components and projects

- [03. React components](02-components/03-react-components.md)
- [04. Frontend features](02-components/04-frontend-features.md)
- [05. Current .NET domain components](02-components/05-dotnet-components.md)
- [06. Current and planned .NET projects](02-components/06-dotnet-projects.md)

## 03. Data flow and model

- [07. Data flow](03-data/07-data-flow.md)
- [08. Redis responsibilities](03-data/08-redis.md)
- [09. PostgreSQL data model](03-data/09-postgresql-er.md)

## 04. States and game flow

- [10. Room and round states](04-game-flow/10-room-states.md)
- [11. Round lifecycle](04-game-flow/11-round-lifecycle.md)
  - [Post-MVP final countdown](04-game-flow/final-countdown.md)

## 05. Participant sequences

- [12. Creating and joining a room](05-sequences/12-create-and-join.md)
- [13. Entering answers and starting review](05-sequences/13-play-and-review.md)
- [14. Scoring, results, and continuation](05-sequences/14-scoring-and-continuation.md)
- [15. Disconnection and reconnection](05-sequences/15-disconnect-and-reconnect.md)
- [16. Retrying the same command](05-sequences/16-command-retry.md)

## 06. Deployment and environments

- [17. Deployment](06-deployment/17-deployment.md)
- [18. Local, staging, and production environments](06-deployment/18-environments.md)

## 07. Test architecture

- [19. Checks from pull request to production](07-testing/19-test-pipeline.md)
- [20. Coverage by layer](07-testing/20-coverage.md)

## 08. Prototype development and verification plan

- [21. MVP rules and scope](08-plan/21-rules-and-scope.md)
- [22. Projects, libraries, and contracts](08-plan/22-projects-libraries-and-contracts.md)
- [23. Prototype development phases](08-plan/23-development-phases.md)
- [Worker polling and wake-up options](08-plan/worker-polling.md)
- [24. Functional and technical test plan](08-plan/24-test-plan.md)
- [25. Staging smoke test](08-plan/25-smoke-test.md)
- [26. Load, stress, soak, and recovery](08-plan/26-load-and-recovery.md)
- [27. Release, monitoring, and rollback](08-plan/27-release-and-rollback.md)
- [Observability architecture and delivery plan](../observability/README.md)
- [28. Frontend implementation plan](08-plan/28-frontend-implementation.md)

## Responsibilities

The table describes the target architecture. Game start uses PostgreSQL and publishes updates through SignalR. The [API reference](../../src/BrainTab.Categories.Api/README.md) lists the routes that still return sample data.

| Component | Responsibility |
|---|---|
| React | UI, routing, local draft, state display |
| REST API | Commands and queries |
| SignalR | Distribution of real-time events |
| ASP.NET Core | Authentication, validation, orchestration, and business commands |
| Domain layer | Game rules and scoring |
| PostgreSQL | Persistent, authoritative state |
| Redis | Backplane, cache, presence, rate limiting, and locks |
| Round worker | Round expiration, finalization, and cleanup |
| Playwright | Browser E2E tests |
| CI/CD | Build, test, deployment, and migrations |

## Current design specification

The [MVP design specification](../superpowers/specs/interesting-geography-quiz-design.md) was originally drafted on November 22, 2026 and updated on December 3, 2026. It summarizes the current web prototype plan. The numbered documents above provide the detailed design.
