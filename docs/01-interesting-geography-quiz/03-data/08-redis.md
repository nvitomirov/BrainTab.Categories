# 08. Redis responsibilities

What instances share through Redis and which data must be recovered from PostgreSQL.

```mermaid
flowchart TB
    Backend1["ASP.NET Core<br/>instance 1"]
    Backend2["ASP.NET Core<br/>instance 2"]
    Backend3["ASP.NET Core<br/>instance 3"]
    Redis[(Redis)]

    Backplane["SignalR<br/>backplane"]
    Presence[Online presence]
    Cache["Short-lived<br/>cache"]
    Locks["Distributed<br/>locks"]
    RateLimit[Rate limiting]

    Backend1 --> Redis
    Backend2 --> Redis
    Backend3 --> Redis

    Redis --> Backplane
    Redis --> Presence
    Redis --> Cache
    Redis --> Locks
    Redis --> RateLimit

    Backplane --> Backend1
    Backplane --> Backend2
    Backplane --> Backend3

    Postgres[(PostgreSQL<br/>source of truth)]
    Backend1 --> Postgres
    Backend2 --> Postgres
    Backend3 --> Postgres
```

Rules:

- PostgreSQL stores rooms, rounds, answers, reviews, and scores.
- Redis is never the sole store for final results.
- Redis cache entries have a TTL.
- A distributed lock prevents multiple worker instances from finalizing the same round.
- The SignalR backplane delivers events between ASP.NET Core instances.

The database also checks the expected round phase and write uniqueness within a transaction. Therefore, a Redis lock that expires during processing cannot produce duplicate results.

[← Documentation index](../00-index.md)
