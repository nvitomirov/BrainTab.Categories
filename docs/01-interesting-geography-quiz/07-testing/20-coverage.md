# 20. Coverage by layer

The diagram shows planned coverage. Current tests cover domain, application, infrastructure, mock API, and PostgreSQL integration behavior. Frontend, security, and operational suites remain planned.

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
| [`ParticipantTests`](../../../tests/BrainTab.Scattegories.Domain.UnitTests/Participants/ParticipantTests.cs) | `Participant` creation, optional avatar, and duplicate nicknames |
| [`RoomConfigurationTests`](../../../tests/BrainTab.Scattegories.Domain.UnitTests/Rooms/RoomConfigurationTests.cs) | Round and review duration configuration |
| [`RoomTests`](../../../tests/BrainTab.Scattegories.Domain.UnitTests/Rooms/RoomTests.cs) | Room creation, membership, capacity, columns, and game start |
| [`RoundTests`](../../../tests/BrainTab.Scattegories.Domain.UnitTests/Rounds/RoundTests.cs) | Round identity and deadlines |
| [`StartGameHandlerTests`](../../../tests/BrainTab.Scattegories.Application.UnitTests/Games/StartGameHandlerTests.cs) | Game-start command behavior |
| [`ScattegoriesDbContextTests`](../../../tests/BrainTab.Scattegories.Infrastructure.UnitTests/Persistence/ScattegoriesDbContextTests.cs) | Persistence mapping |
| [`StartGamePersistenceTests`](../../../tests/BrainTab.Scattegories.IntegrationTests/Games/StartGamePersistenceTests.cs) | Transactional game start and rollback |
| [`OutboxDispatchTests`](../../../tests/BrainTab.Scattegories.IntegrationTests/Outbox/OutboxDispatchTests.cs) | Event dispatch after persistence |
| [`MockResponsesTests`](../../../tests/BrainTab.Scattegories.ApiTests/MockResponsesTests.cs) | Mock lobby, private entry answers, review voting eligibility, and sample scoring results |
| [`ApiRoutesTests`](../../../tests/BrainTab.Scattegories.ApiTests/ApiRoutesTests.cs) | HTTP routes, room capacity, round deadlines across reads and resync, continuation acknowledgements, OpenAPI snapshot schemas, and avatar image keys |
| [`GameHubTests`](../../../tests/BrainTab.Scattegories.ApiTests/GameHubTests.cs) | Group membership calls for the subscribing connection and room code normalization |

[← Documentation index](../00-index.md)
