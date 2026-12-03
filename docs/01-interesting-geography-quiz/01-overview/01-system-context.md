# 01. System context

Who uses the application and which protocols the browser uses to communicate with the server.

```mermaid
flowchart LR
    Player1[Host player]
    Player2[Other players]

    Browser[React web application]
    Backend[ASP.NET Core backend]
    Database[(PostgreSQL)]
    Redis[(Redis)]
    Monitoring[Monitoring and logs]

    Player1 --> Browser
    Player2 --> Browser

    Browser -->|HTTPS REST API| Backend
    Browser -->|WebSocket SignalR| Backend

    Backend -->|Persistent game state| Database
    Backend -->|Cache, presence, locks| Redis
    Backend -->|Logs, metrics, errors| Monitoring
```

[← Documentation index](../00-index.md)
