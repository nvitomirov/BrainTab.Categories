# 20. Coverage by layer

The diagram shows planned coverage. Current tests cover domain, application, infrastructure, HTTP contracts, frontend behavior and PostgreSQL integration.

```mermaid
flowchart LR
    subgraph FrontendTests["React frontend<br/>tests"]
        FUnit["Utility unit<br/>tests"]
        FComponent[Component tests]
        FRouter[Routing tests]
        FResponsive["Responsive<br/>layout tests"]
        FBrowser["Playwright<br/>browser tests"]
    end

    subgraph BackendTests[".NET backend<br/>tests"]
        DUnit["Domain unit<br/>tests"]
        AUnit["Application<br/>handler tests"]
        ApiTests[API tests]
        HubTests["SignalR hub<br/>tests"]
        WorkerTests[Worker tests]
    end

    subgraph DataTests["Data and<br/>security tests"]
        Migration[Migration tests]
        Transaction["Transaction<br/>tests"]
        Concurrency["Concurrency<br/>tests"]
        Security["Authorization<br/>tests"]
        Isolation["Cross-room<br/>isolation tests"]
    end

    subgraph OperationalTests["Operational<br/>tests"]
        Smoke[Smoke test]
        Load[Load test]
        Stress[Stress test]
        Soak[Soak test]
        Chaos["Reconnect and<br/>failure test"]
    end
```

| Current test class | Covered type |
|---|---|
| [`ParticipantTests`](../../../tests/BrainTab.Categories.Domain.UnitTests/Participants/ParticipantTests.cs) | `Participant` creation, optional avatar, and duplicate nicknames |
| [`RoomConfigurationTests`](../../../tests/BrainTab.Categories.Domain.UnitTests/Rooms/RoomConfigurationTests.cs) | Round and review duration configuration |
| [`RoomTests`](../../../tests/BrainTab.Categories.Domain.UnitTests/Rooms/RoomTests.cs) | Room creation, membership, capacity, columns, and game start |
| [`RoundTests`](../../../tests/BrainTab.Categories.Domain.UnitTests/Rounds/RoundTests.cs) | Round identity and deadlines |
| [`StartGameHandlerTests`](../../../tests/BrainTab.Categories.Application.UnitTests/Games/StartGameHandlerTests.cs) | Game-start command behavior |
| [`CategoriesDbContextTests`](../../../tests/BrainTab.Categories.Infrastructure.UnitTests/Persistence/CategoriesDbContextTests.cs) | Persistence mapping |
| [`StartGamePersistenceTests`](../../../tests/BrainTab.Categories.IntegrationTests/Games/StartGamePersistenceTests.cs) | Transactional game start and rollback |
| [`OutboxDispatchTests`](../../../tests/BrainTab.Categories.IntegrationTests/Outbox/OutboxDispatchTests.cs) | Event dispatch after persistence |
| [`ApiRoutesTests`](../../../tests/BrainTab.Categories.ApiTests/ApiRoutesTests.cs) | HTTP routes and OpenAPI schemas for room reads and liveness |
| [`DeploymentHostingTests`](../../../tests/BrainTab.Categories.ApiTests/DeploymentHostingTests.cs) | Revision validation, caching and HTTP 404 for the retired recovery route |
| [`DeploymentReadinessTests`](../../../tests/BrainTab.Categories.IntegrationTests/DeploymentReadinessTests.cs) | Readiness before and after migrations, liveness during database failure |
| [`AnonymousSessionTests`](../../../tests/BrainTab.Categories.IntegrationTests/Sessions/AnonymousSessionTests.Recovery.cs) | SignalR recovery, membership, room versions, private drafts and deadlines |
| [`GameHubTests`](../../../tests/BrainTab.Categories.ApiTests/GameHubTests.cs) | Group membership calls for the subscribing connection and room code normalization |

[← Documentation index](../00-index.md)
