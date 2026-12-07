# 07. Data flow

The diagram shows the planned path from a player's command to persistent state and notifications. The game-start handler, PostgreSQL store, and outbox dispatcher are implemented, but the API still returns mock responses and does not invoke the handler. The browser and live SignalR delivery remain planned.

```mermaid
flowchart LR
    Browser[React browser]
    REST[REST API]
    Hub[SignalR GameHub]
    Command["Application<br/>command"]
    Domain["Domain<br/>validation"]
    Transaction["Database<br/>transaction"]
    Postgres[(PostgreSQL)]
    Redis[(Redis)]
    Broadcast["SignalR<br/>broadcast"]
    OtherPlayers[Other browsers]

    Browser -->|HTTP command| REST
    Browser -->|WebSocket<br/>connection| Hub

    REST --> Command
    Command --> Domain
    Domain --> Transaction
    Transaction --> Postgres

    Command --> Redis
    Transaction --> Broadcast
    Broadcast --> Hub
    Hub --> OtherPlayers

    Hub --> Redis
    Redis --> Hub
```

[← Documentation index](../00-index.md)
