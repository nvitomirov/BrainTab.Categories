# 17. Deployment

Kako statički frontend, API instance, worker i skladišta stižu u ciljano okruženje.

```mermaid
flowchart TB
    Developer[Developer]
    GitHub[Git repository]
    CI[CI pipeline]

    subgraph Cloud["Cloud environment"]
        CDN[React static hosting/CDN]

        LB[Load balancer]
        App1[ASP.NET Core instance 1]
        App2[ASP.NET Core instance 2]
        Worker[Worker instance]

        Redis[(Redis)]
        Postgres[(PostgreSQL)]
        Monitoring[Monitoring]
    end

    Browser[User browser]

    Developer --> GitHub
    GitHub --> CI

    CI -->|Frontend build| CDN
    CI -->|Backend deploy| App1
    CI -->|Backend deploy| App2
    CI -->|Worker deploy| Worker
    CI -->|Migrations| Postgres

    Browser --> CDN
    Browser --> LB
    LB --> App1
    LB --> App2

    App1 --> Postgres
    App2 --> Postgres
    Worker --> Postgres

    App1 --> Redis
    App2 --> Redis
    Worker --> Redis

    App1 --> Monitoring
    App2 --> Monitoring
    Worker --> Monitoring
```

[← Indeks dokumentacije](../00-indeks.md)
