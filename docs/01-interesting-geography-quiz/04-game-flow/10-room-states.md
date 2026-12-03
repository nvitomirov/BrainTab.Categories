# 10. Room and round states

Events that trigger transitions among the lobby, play, review, results, and closure.

```mermaid
stateDiagram-v2
    [*] --> Lobby

    Lobby --> Playing: Host starts game
    Lobby --> Closed: Host closes room
    Lobby --> Closed: Empty timeout

    Playing --> Review: Round timer expires
    Playing --> Closed: Room abandoned

    Review --> Review: 15 seconds elapsed; open next category
    Review --> Results: Final category deadline passed
    Review --> Closed: Room abandoned

    Results --> Playing: All players confirm next round
    Results --> Closed: Host closes room
    Results --> Closed: No active players

    Closed --> [*]
```

[← Documentation index](../00-index.md)
