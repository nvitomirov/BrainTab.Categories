# 18. Lokalno, staging i produkcijsko okruženje

Koji resursi pripadaju svakom okruženju.

```mermaid
flowchart LR
    Local[Local development]
    Staging[Staging]
    Production[Production]

    LocalFrontend[React dev server]
    LocalBackend[.NET API]
    LocalDb[Local PostgreSQL]
    LocalRedis[Local Redis]

    StageFrontend[Staging React]
    StageBackend[Staging .NET]
    StageDb[Staging PostgreSQL]
    StageRedis[Staging Redis]

    ProdFrontend[Production React CDN]
    ProdBackend[Production .NET]
    ProdDb[Production PostgreSQL]
    ProdRedis[Production Redis]

    Local --> LocalFrontend
    Local --> LocalBackend
    LocalBackend --> LocalDb
    LocalBackend --> LocalRedis

    Staging --> StageFrontend
    Staging --> StageBackend
    StageBackend --> StageDb
    StageBackend --> StageRedis

    Production --> ProdFrontend
    Production --> ProdBackend
    ProdBackend --> ProdDb
    ProdBackend --> ProdRedis
```

[← Indeks dokumentacije](../00-indeks.md)
