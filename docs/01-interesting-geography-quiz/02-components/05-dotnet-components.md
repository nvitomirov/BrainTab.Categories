# 05. ASP.NET Core components

From an incoming request through business rules to a transaction and notification.

```mermaid
flowchart TB
    subgraph Presentation["Presentation<br/>layer"]
        Controllers["REST<br/>controllers"]
        GameHub[SignalR GameHub]
        Middleware["Auth,<br/>validation,<br/>rate limiting"]
        ExceptionHandler["Global<br/>exception<br/>handler"]
    end

    subgraph Application["Application<br/>layer"]
        CreateRoom["Create room<br/>handler"]
        JoinRoom["Join room<br/>handler"]
        StartGame["Start game<br/>handler"]
        SaveAnswer["Save answer<br/>handler"]
        SubmitReview["Submit review<br/>handler"]
        FinalizeRound["Finalize round<br/>handler"]
        ContinueGame["Continue game<br/>handler"]
        LeaveRoom["Leave room<br/>handler"]
        Resync[Resync handler]
    end

    subgraph Domain["Domain layer"]
        RoomAggregate[Room aggregate]
        RoundAggregate[Round aggregate]
        StateMachine["Game state<br/>machine"]
        ScoreCalculator["Score<br/>calculator"]
        AnswerNormalizer["Answer<br/>normalizer"]
        ReviewPolicy[Review policy]
        RoomPolicy[Room policy]
    end

    subgraph Infrastructure["Infrastructure<br/>layer"]
        RoomRepository[Room repository]
        RoundRepository["Round<br/>repository"]
        AnswerRepository["Answer<br/>repository"]
        TransactionManager["Transaction<br/>manager"]
        RedisService[Redis service]
        SignalRPublisher["SignalR<br/>publisher"]
        SessionStore[Session store]
    end

    subgraph Worker["Background<br/>processing"]
        RoundWorker["Round lifecycle<br/>worker"]
        CleanupWorker["Abandoned room<br/>cleanup"]
        PresenceWorker["Presence<br/>expiration"]
    end

    Controllers --> Middleware
    GameHub --> Middleware
    Middleware --> ExceptionHandler

    Controllers --> CreateRoom
    Controllers --> JoinRoom
    Controllers --> StartGame
    Controllers --> SaveAnswer
    Controllers --> SubmitReview
    Controllers --> ContinueGame
    Controllers --> LeaveRoom
    Controllers --> Resync

    GameHub --> Resync
    GameHub --> SignalRPublisher

    CreateRoom --> RoomAggregate
    JoinRoom --> RoomAggregate
    StartGame --> StateMachine
    SaveAnswer --> RoundAggregate
    SubmitReview --> ReviewPolicy
    FinalizeRound --> ScoreCalculator
    ContinueGame --> StateMachine
    LeaveRoom --> RoomPolicy

    RoomAggregate --> RoomRepository
    RoundAggregate --> RoundRepository
    SaveAnswer --> AnswerRepository
    Application --> TransactionManager
    Application --> RedisService
    Application --> SignalRPublisher

    RoundWorker --> FinalizeRound
    CleanupWorker --> RoomRepository
    PresenceWorker --> RedisService
```

[← Documentation index](../00-index.md)
