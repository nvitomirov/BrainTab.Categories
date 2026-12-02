# 07. Tok podataka

Kako komanda jednog igrača menja trajno stanje i kako ostali saznaju za promenu.

```mermaid
flowchart LR
    Browser[React browser]
    REST[REST API]
    Hub[SignalR GameHub]
    Command[Application command]
    Domain[Domain validation]
    Transaction[Database transaction]
    Postgres[(PostgreSQL)]
    Redis[(Redis)]
    Broadcast[SignalR broadcast]
    OtherPlayers[Ostali browseri]

    Browser -->|HTTP command| REST
    Browser -->|WebSocket connection| Hub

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

[← Indeks dokumentacije](../00-indeks.md)
