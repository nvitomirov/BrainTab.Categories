# 01. System context

Who uses the application and which protocols the browser uses to communicate with the server.

```mermaid
flowchart LR
    Player1[Host player]
    Player2[Other players]

    Browser["React web<br/>application"]
    Backend["ASP.NET Core<br/>backend"]
    Database[(PostgreSQL)]
    Redis[(Redis)]
    Monitoring["Monitoring and<br/>logs"]

    Player1 --> Browser
    Player2 --> Browser

    Browser -->|HTTPS REST API| Backend
    Browser -->|WebSocket<br/>SignalR| Backend

    Backend -->|Persistent game<br/>state| Database
    Backend -->|Cache,<br/>presence, locks| Redis
    Backend -->|Logs, metrics,<br/>errors| Monitoring
```

[← Documentation index](../00-index.md)
