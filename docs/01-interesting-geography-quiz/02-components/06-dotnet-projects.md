# 06. Projects in the .NET solution

The solution contains nine projects. The arrows show project references; the API currently runs independently of the application and infrastructure projects.

```mermaid
flowchart TB
    Application["Application"] --> Domain["Domain"]
    Infrastructure["Infrastructure"] --> Domain
    Infrastructure --> Application
    DomainTests["Domain unit tests"] --> Domain
    ApplicationTests["Application unit tests"] --> Application
    InfrastructureTests["Infrastructure unit tests"] --> Infrastructure
    IntegrationTests["Integration tests"] --> Infrastructure
    IntegrationTests --> Application
    ApiTests["API tests"] --> Api["API"]
```

| Project | Current role |
|---|---|
| [`BrainTab.Categories.Api`](../../../src/BrainTab.Categories.Api/BrainTab.Categories.Api.csproj) | Mock REST endpoints, OpenAPI, and SignalR room subscriptions |
| [`BrainTab.Categories.Application`](../../../src/BrainTab.Categories.Application/BrainTab.Categories.Application.csproj) | Game-start command handler and contracts for persistence and publishing |
| [`BrainTab.Categories.Domain`](../../../src/BrainTab.Categories.Domain/BrainTab.Categories.Domain.csproj) | Room, round, participant, and game-start rules |
| [`BrainTab.Categories.Infrastructure`](../../../src/BrainTab.Categories.Infrastructure/BrainTab.Categories.Infrastructure.csproj) | EF Core persistence, migrations, transactional outbox, and event dispatch worker |
| [`BrainTab.Categories.ApiTests`](../../../tests/BrainTab.Categories.ApiTests/BrainTab.Categories.ApiTests.csproj) | Mock API and OpenAPI tests |
| [`BrainTab.Categories.Application.UnitTests`](../../../tests/BrainTab.Categories.Application.UnitTests/BrainTab.Categories.Application.UnitTests.csproj) | Game-start handler tests |
| [`BrainTab.Categories.Domain.UnitTests`](../../../tests/BrainTab.Categories.Domain.UnitTests/BrainTab.Categories.Domain.UnitTests.csproj) | Domain model tests |
| [`BrainTab.Categories.Infrastructure.UnitTests`](../../../tests/BrainTab.Categories.Infrastructure.UnitTests/BrainTab.Categories.Infrastructure.UnitTests.csproj) | Persistence mapping and outbox tests |
| [`BrainTab.Categories.IntegrationTests`](../../../tests/BrainTab.Categories.IntegrationTests/BrainTab.Categories.IntegrationTests.csproj) | PostgreSQL transaction and event dispatch tests |

The API still needs production handlers, authorization, persistence integration, and live event delivery. See the [project plan](../08-plan/22-projects-libraries-and-contracts.md).

[← Documentation index](../00-index.md)
