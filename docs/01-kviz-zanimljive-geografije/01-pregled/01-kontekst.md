# 01. Kontekst sistema

Ko koristi aplikaciju i preko kojih protokola browser komunicira sa serverom.

```mermaid
flowchart LR
    Player1[Host igrač]
    Player2[Ostali igrači]

    Browser[React web aplikacija]
    Backend[ASP.NET Core backend]
    Database[(PostgreSQL)]
    Redis[(Redis)]
    Monitoring[Monitoring i logovi]

    Player1 --> Browser
    Player2 --> Browser

    Browser -->|HTTPS REST API| Backend
    Browser -->|WebSocket SignalR| Backend

    Backend -->|Trajno stanje igre| Database
    Backend -->|Cache, presence, lockovi| Redis
    Backend -->|Logovi, metrike, greške| Monitoring
```

[← Indeks dokumentacije](../00-indeks.md)
