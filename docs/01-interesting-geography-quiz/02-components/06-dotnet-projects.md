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
| [`BrainTab.Scattegories.Api`](../../../src/BrainTab.Scattegories.Api/BrainTab.Scattegories.Api.csproj) | Mock REST endpoints, OpenAPI, and SignalR room subscriptions |
| [`BrainTab.Scattegories.Application`](../../../src/BrainTab.Scattegories.Application/BrainTab.Scattegories.Application.csproj) | Game-start command handler and contracts for persistence and publishing |
| [`BrainTab.Scattegories.Domain`](../../../src/BrainTab.Scattegories.Domain/BrainTab.Scattegories.Domain.csproj) | Room, round, participant, and game-start rules |
| [`BrainTab.Scattegories.Infrastructure`](../../../src/BrainTab.Scattegories.Infrastructure/BrainTab.Scattegories.Infrastructure.csproj) | EF Core persistence, migrations, transactional outbox, and event dispatch worker |
| [`BrainTab.Scattegories.ApiTests`](../../../tests/BrainTab.Scattegories.ApiTests/BrainTab.Scattegories.ApiTests.csproj) | Mock API and OpenAPI tests |
| [`BrainTab.Scattegories.Application.UnitTests`](../../../tests/BrainTab.Scattegories.Application.UnitTests/BrainTab.Scattegories.Application.UnitTests.csproj) | Game-start handler tests |
| [`BrainTab.Scattegories.Domain.UnitTests`](../../../tests/BrainTab.Scattegories.Domain.UnitTests/BrainTab.Scattegories.Domain.UnitTests.csproj) | Domain model tests |
| [`BrainTab.Scattegories.Infrastructure.UnitTests`](../../../tests/BrainTab.Scattegories.Infrastructure.UnitTests/BrainTab.Scattegories.Infrastructure.UnitTests.csproj) | Persistence mapping and outbox tests |
| [`BrainTab.Scattegories.IntegrationTests`](../../../tests/BrainTab.Scattegories.IntegrationTests/BrainTab.Scattegories.IntegrationTests.csproj) | PostgreSQL transaction and event dispatch tests |

The API still needs production handlers, authorization, persistence integration, and live event delivery. See the [project plan](../08-plan/22-projects-libraries-and-contracts.md).

[← Documentation index](../00-index.md)
