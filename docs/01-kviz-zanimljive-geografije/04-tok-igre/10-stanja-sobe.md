# 10. Stanja sobe i runde

Događaji koji pokreću prelaze između čekanja, unosa, pregleda, rezultata i zatvaranja.

```mermaid
stateDiagram-v2
    [*] --> Lobby

    Lobby --> Playing: Host starts game
    Lobby --> Closed: Host closes room
    Lobby --> Closed: Empty timeout

    Playing --> Review: Round timer expires
    Playing --> Closed: Room abandoned

    Review --> Review: Isteklo 15 sekundi, otvara se sledeća kategorija
    Review --> Results: Istekao rok za poslednju kategoriju
    Review --> Closed: Room abandoned

    Results --> Playing: All players confirm next round
    Results --> Closed: Host closes room
    Results --> Closed: No active players

    Closed --> [*]
```

[← Indeks dokumentacije](../00-indeks.md)
