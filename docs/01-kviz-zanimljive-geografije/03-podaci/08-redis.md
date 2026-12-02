# 08. Uloge Redis-a

Šta instance dele kroz Redis i koje podatke treba obnoviti iz PostgreSQL-a.

```mermaid
flowchart TB
    Backend1[ASP.NET Core instance 1]
    Backend2[ASP.NET Core instance 2]
    Backend3[ASP.NET Core instance 3]
    Redis[(Redis)]

    Backplane[SignalR backplane]
    Presence[Online presence]
    Cache[Short-lived cache]
    Locks[Distributed locks]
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

    Postgres[(PostgreSQL source of truth)]
    Backend1 --> Postgres
    Backend2 --> Postgres
    Backend3 --> Postgres
```

Pravila:

- PostgreSQL čuva room, round, answers, reviews i scores.
- Redis ne čuva konačan rezultat kao jedini zapis.
- Redis cache ima TTL.
- Distributed lock sprečava da više worker instanci finalizuje istu rundu.
- SignalR backplane šalje događaje između više ASP.NET Core instanci.

Baza dodatno proverava očekivanu fazu runde i jedinstvenost upisa u transakciji. Tako istek Redis lock-a tokom obrade ne može da proizvede dva rezultata.

[← Indeks dokumentacije](../00-indeks.md)
