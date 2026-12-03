# 05. ASP.NET Core components

From an incoming request through business rules to a transaction and notification.

```mermaid
flowchart TB
    subgraph Presentation["Presentation layer"]
        Controllers[REST controllers]
        GameHub[SignalR GameHub]
        Middleware[Auth, validation, rate limiting]
        ExceptionHandler[Global exception handler]
    end

    subgraph Application["Application layer"]
        CreateRoom[Create room handler]
        JoinRoom[Join room handler]
        StartGame[Start game handler]
        SaveAnswer[Save answer handler]
        SubmitReview[Submit review handler]
        FinalizeRound[Finalize round handler]
        ContinueGame[Continue game handler]
        LeaveRoom[Leave room handler]
        Resync[Resync handler]
    end

    subgraph Domain["Domain layer"]
        RoomAggregate[Room aggregate]
        RoundAggregate[Round aggregate]
        StateMachine[Game state machine]
        ScoreCalculator[Score calculator]
        AnswerNormalizer[Answer normalizer]
        ReviewPolicy[Review policy]
        RoomPolicy[Room policy]
    end

    subgraph Infrastructure["Infrastructure layer"]
        RoomRepository[Room repository]
        RoundRepository[Round repository]
        AnswerRepository[Answer repository]
        TransactionManager[Transaction manager]
        RedisService[Redis service]
        SignalRPublisher[SignalR publisher]
        SessionStore[Session store]
    end

    subgraph Worker["Background processing"]
        RoundWorker[Round lifecycle worker]
        CleanupWorker[Abandoned room cleanup]
        PresenceWorker[Presence expiration]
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
