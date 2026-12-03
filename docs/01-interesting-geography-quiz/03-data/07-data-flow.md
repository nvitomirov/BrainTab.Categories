# 07. Data flow

How one player's command changes persistent state and how others learn about the change.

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
