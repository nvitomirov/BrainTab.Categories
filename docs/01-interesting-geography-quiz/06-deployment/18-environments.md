# 18. Local, staging, and production environments

Which resources belong to each environment.

```mermaid
flowchart LR
    Local["Local<br/>development"]
    Staging[Staging]
    Production[Production]

    LocalFrontend["React dev<br/>server"]
    LocalBackend[.NET API]
    LocalDb["Local<br/>PostgreSQL"]
    LocalRedis[Local Redis]

    StageFrontend[Staging React]
    StageBackend[Staging .NET]
    StageDb["Staging<br/>PostgreSQL"]
    StageRedis[Staging Redis]

    ProdFrontend["Production<br/>React CDN"]
    ProdBackend[Production .NET]
    ProdDb["Production<br/>PostgreSQL"]
    ProdRedis["Production<br/>Redis"]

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

[← Documentation index](../00-index.md)
