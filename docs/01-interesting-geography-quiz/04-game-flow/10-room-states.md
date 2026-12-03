# 10. Room and round states

Events that trigger transitions among the lobby, play, review, results, and closure.

```mermaid
flowchart TB
    Start([Start]) --> Lobby

    Lobby -->|Host starts<br/>game| Playing
    Lobby -->|Host closes<br/>room| Closed
    Lobby -->|Empty timeout| Closed

    Playing -->|Round timer<br/>expires| Review
    Playing -->|Room abandoned| Closed

    Review -->|After 15<br/>seconds, open<br/>next category| Review
    Review -->|Final category<br/>deadline passed| Results
    Review -->|Room abandoned| Closed

    Results -->|All players<br/>confirm next<br/>round| Playing
    Results -->|Host closes<br/>room| Closed
    Results -->|No active<br/>players| Closed

    Closed --> End([End])
```

[← Documentation index](../00-index.md)
