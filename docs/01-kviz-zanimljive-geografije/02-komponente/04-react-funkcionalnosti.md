# 04. Funkcionalne celine frontenda

Kako se lobby, runda, pregled i rezultati oslanjaju na zajedničke UI komponente.

```mermaid
flowchart LR
    subgraph Shared["Shared frontend"]
        DesignSystem[Design system]
        Validation[Zod validation]
        HttpClient[HTTP client]
        ErrorHandling[Error handling]
        Responsive[Responsive layout]
    end

    subgraph Features["Business features"]
        LobbyFeature[Lobby feature]
        RoundFeature[Round feature]
        ReviewFeature[Review feature]
        ResultsFeature[Results feature]
        SessionFeature[Anonymous session feature]
    end

    subgraph Screens["Screens"]
        CreateScreen[Create room]
        JoinScreen[Join room]
        LobbyScreen[Lobby]
        RoundScreen[Round]
        ReviewScreen[Review]
        ResultsScreen[Results]
    end

    Shared --> Features

    SessionFeature --> JoinScreen
    LobbyFeature --> CreateScreen
    LobbyFeature --> JoinScreen
    LobbyFeature --> LobbyScreen
    RoundFeature --> RoundScreen
    ReviewFeature --> ReviewScreen
    ResultsFeature --> ResultsScreen

    CreateScreen --> LobbyFeature
    JoinScreen --> LobbyFeature
    LobbyScreen --> RoundFeature
    RoundScreen --> ReviewFeature
    ReviewScreen --> ResultsFeature
```

[← Indeks dokumentacije](../00-indeks.md)
