# 17. Deployment

For the first single-instance test environment, follow the
[Render Free and Supabase Free runbook](../../deployment/render-supabase.md).
It uses one combined React/API container and PostgreSQL, with workers inside the
API process. The diagram below describes a future deployment with multiple API
instances and shared coordination, rather than the first test environment.

How the static frontend, API instances, worker, and data stores reach the target environment.

```mermaid
flowchart TB
    Developer[Developer]
    GitHub[Git repository]
    CI[CI pipeline]

    subgraph Cloud["Cloud<br/>environment"]
        CDN["React static<br/>hosting/CDN"]

        LB[Load balancer]
        App1["ASP.NET Core<br/>instance 1"]
        App2["ASP.NET Core<br/>instance 2"]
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

[← Documentation index](../00-index.md)
