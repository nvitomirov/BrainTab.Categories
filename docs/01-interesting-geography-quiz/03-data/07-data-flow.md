# 07. Data flow

The diagram shows how a player's command reaches persistent storage and subscribers. The start endpoint authenticates the host and saves the first round and its outbox event in one transaction. The worker delivers `GameStarted` to the room's SignalR group. Members fetch their own room snapshots over HTTP.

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
