# 02. System containers

Where React, the HTTP API, SignalR, and background jobs run, and where data is stored.

```mermaid
flowchart TB
    subgraph Client["Browser"]
        React[React frontend]
        Router[React Router]
        Query[TanStack Query]
        Store[Zustand store]
        SignalRClient[SignalR client]
        LocalStorage[Browser storage]
    end

    subgraph Backend["ASP.NET Core backend"]
        Api[REST API]
        Hub[GameHub]
        Auth[Anonymous session middleware]
        App[Application layer]
        Domain[Domain layer]
        Worker[Round lifecycle worker]
    end

    subgraph Infrastructure["Infrastructure"]
        Postgres[(PostgreSQL)]
        Redis[(Redis)]
        Logs[Logs and metrics]
    end

    React --> Router
    React --> Query
    React --> Store
    React --> SignalRClient
    React --> LocalStorage

    Router --> Api
    Query --> Api
    Store --> Api
    SignalRClient --> Hub

    Api --> Auth
    Hub --> Auth
    Auth --> App
    App --> Domain
    Worker --> App

    App --> Postgres
    App --> Redis
    Hub --> Redis
    Worker --> Redis
    Backend --> Logs
```

[← Documentation index](../00-index.md)
