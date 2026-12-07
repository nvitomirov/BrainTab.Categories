# 21. MVP rules and scope

On the first visit, a player chooses a nickname and optional avatar. With that profile, they can create a room or join one through an invitation URL or short code. The host chooses columns and timing. React displays the game state maintained by ASP.NET Core. The current domain model implements participant creation, lobby room creation and joining, and room configuration. A mock API exposes sample responses for the full game flow, but the browser and production game behavior remain planned.

## Game flow

1. The host creates a room. Default columns are City, Country, Mountain, Animal, Plant, Object, and Name. The host may change the selection and add a custom column.
2. Each player uses an anonymous session and receives a room membership on entry. The host starts a round when enough players have joined.
3. The server chooses a letter and deadline. Each participant sees their own answers and save confirmations. After the deadline, the server rejects edits even if a screen still shows the entry phase.
4. The round's eligible voter list is frozen. Categories are reviewed in order. In the active category, all players see every participant's answers simultaneously and have 15 seconds to accept or reject each filled answer from another player. An answer receives zero points if more than half of its eligible voters reject it before the deadline. All voters except the author count toward the threshold, including abstainers. Otherwise, a filled answer remains accepted. At the deadline, the server moves to the next category or to results when review is complete.
5. The server groups only accepted answers within the same column and round. It compares them after trimming surrounding whitespace, Unicode normalization, and case folding. The original entry remains visible.
6. Empty cells and invalid answers receive 0. An accepted duplicate receives 5 points per player; a unique answer receives 10. Results show each cell, votes, reason, total, and top-ranked players.
7. An example for an empty cell comes from the examples for its category and letter. If no example exists, the UI says so. A new round begins after active players confirm.

## Proposed pilot settings

| Setting | Proposed value |
|---|---|
| Capacity | 2–8 players; default 4 |
| Answer entry | Default 90 seconds; configurable from 30 seconds to 5 minutes |
| Review | 15 seconds per category |
| Alphabet | Serbian Latin with diacritics and the digraphs Lj, Nj, and Dž |
| Entry | Case-insensitive short code and invitation route containing the code |
| Return | The same valid session restores the player's place |
| Host departure | The earliest joined active player takes over the role |
| Connection loss | A return period precedes departure. An abandoned room closes after its timeout. |

`RoomConfiguration` enforces the capacity and answer-entry duration ranges above and sets the 15-second review duration. `Room.StartGame` requires the host and at least two players, then changes status to `InGame`. `Round.Start` creates the first timed round. The remaining rules are target behavior.

Before implementation, confirm the return period, behavior with one remaining player, answer length limits, and number of extra columns. Accounts, public matchmaking, historical statistics, and LLM validation are deferred to later phases.

[← Documentation index](../00-index.md)
