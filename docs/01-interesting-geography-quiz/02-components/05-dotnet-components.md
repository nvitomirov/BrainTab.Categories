# 05. Current .NET domain components

This diagram shows the current domain types. The [API project](../../../src/BrainTab.Scattegories.Api/README.md) exposes mock HTTP responses and room subscriptions. The application layer implements game start, and the infrastructure layer persists that transition and dispatches its outbox event. Production API handlers and live game updates remain planned.

```mermaid
flowchart TB
    Participant -->|Id| RoomMember
    Room -->|Members| RoomMember
    Room -->|Configuration| RoomConfiguration
    RoomConfiguration -->|Columns| RoomColumn
    Room -->|Status| RoomStatus
    Room -->|Join event| PlayerJoined
    Room -->|Start event| GameStarted
```

| Type | Current behavior |
|---|---|
| [`Participant`](../../../src/BrainTab.Scattegories.Domain/Participants/Participant.cs) | Creates an ID from a required nickname and optional avatar key. Nicknames need not be unique. |
| [`Room`](../../../src/BrainTab.Scattegories.Domain/Rooms/Room.cs) | Creates a lobby with an invitation code and host membership, adds members up to capacity, records `PlayerJoined`, and lets the host start a game when at least two players have joined. |
| [`RoomConfiguration`](../../../src/BrainTab.Scattegories.Domain/Rooms/RoomConfiguration.cs) | Holds capacity, columns, round duration, and review duration. Defaults are 4 players, 90 seconds per round, and 15 seconds per review category. Capacity is restricted to 2–8 and round duration to 30 seconds–5 minutes. |
| [`RoomColumn`](../../../src/BrainTab.Scattegories.Domain/Rooms/RoomColumn.cs) | Stores a column key and display label. The seven default labels are Grad, Država, Planina, Životinja, Biljka, Predmet, and Ime. |
| [`RoomMember`](../../../src/BrainTab.Scattegories.Domain/Rooms/RoomMember.cs) | Gives each room membership its own ID and stores its participant ID. |
| [`RoomStatus`](../../../src/BrainTab.Scattegories.Domain/Rooms/RoomStatus.cs) | Defines `Lobby` and `InGame`. |
| [`PlayerJoined`](../../../src/BrainTab.Scattegories.Domain/Rooms/Events/PlayerJoined.cs) | Domain event containing `RoomId` and `MemberId`; it does not contain a room version. |
| [`GameStarted`](../../../src/BrainTab.Scattegories.Domain/Rooms/Events/GameStarted.cs) | Domain event returned when the host starts a game. |
| [`Round`](../../../src/BrainTab.Scattegories.Domain/Rounds/Round.cs) | Creates a round with a room ID and calculates its end from the start time and positive duration. |

The implemented service and persistence components are described in the [project plan](../08-plan/22-projects-libraries-and-contracts.md).

[← Documentation index](../00-index.md)
