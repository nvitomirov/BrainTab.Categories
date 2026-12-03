# 04. Frontend features

How the lobby, round, review, and results use shared UI components.

```mermaid
flowchart LR
    subgraph Shared["Shared frontend"]
        DesignSystem[Design system]
        Validation[Zod validation]
        HttpClient[HTTP client]
        ErrorHandling[Error handling]
        Responsive["Responsive<br/>layout"]
    end

    subgraph Features["Business<br/>features"]
        LobbyFeature[Lobby feature]
        RoundFeature[Round feature]
        ReviewFeature[Review feature]
        ResultsFeature[Results feature]
        SessionFeature["Anonymous<br/>session feature"]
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

[← Documentation index](../00-index.md)
