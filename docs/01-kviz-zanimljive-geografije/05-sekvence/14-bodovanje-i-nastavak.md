# 14. Bodovanje, rezultati i nastavak

Rezultat se zaključava nakon pregleda poslednje kategorije. U bodovanje ulaze popunjeni odgovori koje u roku nije odbila stroga većina ostalih igrača sa pravom glasa.

```mermaid
sequenceDiagram
    participant Worker as Round worker
    participant API as ASP.NET Core
    participant Domain as Scoring domain
    participant DB as PostgreSQL
    participant Redis
    participant Hub as SignalR
    participant Clients as Svi browser klijenti

    Worker->>DB: Proverava da je istekao rok za poslednju kategoriju
    Worker->>Redis: Acquires finalization lock
    Worker->>DB: Učitava odgovore i glasove
    Worker->>Domain: Calculate scores
    Domain-->>Worker: Score result

    Worker->>DB: Upisuje round scores
    Worker->>DB: Menja status u Results
    Worker->>Hub: Objavljuje ResultsReady
    Hub-->>Clients: ResultsReady

    Clients->>API: Request results snapshot
    API->>DB: Čita zaključene rezultate
    DB-->>API: Immutable results
    API-->>Clients: Results snapshot

    Clients->>API: Confirm next round
    API->>DB: Upisuje round ready
    API->>DB: Proverava da li su svi potvrdili

    alt Svi su potvrdili
        API->>DB: Kreira novu rundu
        API->>Hub: Objavljuje RoundStarted
        Hub-->>Clients: New round
    else Nisu svi potvrdili
        API-->>Clients: Čekanje ostalih igrača
    end
```

[← Indeks dokumentacije](../00-indeks.md)
