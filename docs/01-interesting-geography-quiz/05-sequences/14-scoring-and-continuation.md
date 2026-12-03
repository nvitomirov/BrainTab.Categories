# 14. Scoring, results, and continuation

Results are locked after the last category is reviewed. Filled answers count toward scoring unless a strict majority of other eligible players rejected them before the deadline.

```mermaid
sequenceDiagram
    participant Worker as Round worker
    participant API as ASP.NET Core
    participant Domain as Scoring domain
    participant DB as PostgreSQL
    participant Redis
    participant Hub as SignalR
    participant Clients as All browser<br/>clients

    Worker->>DB: Checks final category<br/>deadline has passed
    Worker->>Redis: Acquires finalization lock
    Worker->>DB: Loads answers and votes
    Worker->>Domain: Calculate scores
    Domain-->>Worker: Score result

    Worker->>DB: Stores round scores
    Worker->>DB: Changes status to Results
    Worker->>Hub: Publishes ResultsReady
    Hub-->>Clients: ResultsReady

    Clients->>API: Request results snapshot
    API->>DB: Reads locked results
    DB-->>API: Immutable results
    API-->>Clients: Results snapshot

    Clients->>API: Confirm next round
    API->>DB: Records round readiness
    API->>DB: Checks whether everyone<br/>confirmed

    alt Everyone confirmed
        API->>DB: Creates new round
        API->>Hub: Publishes RoundStarted
        Hub-->>Clients: New round
    else Some players have not<br/>confirmed
        API-->>Clients: Waiting for other players
    end
```

[← Documentation index](../00-index.md)
