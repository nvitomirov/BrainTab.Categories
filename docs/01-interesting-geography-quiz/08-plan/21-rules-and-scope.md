# 21. MVP rules and scope

On the first visit, a player chooses a nickname and optional avatar. With that profile, they can create a room or join one through an invitation URL or short code. The host chooses columns and timing. The ASP.NET Core API persists anonymous sessions, rooms, memberships and review votes in PostgreSQL. The [API README](../../../src/BrainTab.Categories.Api/README.md) lists the current routes and their implementation status.

## Game flow

1. The host chooses the game language, selects default categories and can add custom categories. The defaults are City, Country, Mountain, Animal, Plant, Object and Name in English, or Grad, Država, Planina, Životinja, Biljka, Predmet and Ime in Serbian. Custom names stay as entered even when a default category has the same name.
2. Each player uses an anonymous session and receives a room membership on entry. The host starts a round when enough players have joined.
3. The server chooses a letter and deadline. Each participant sees their own answers and save confirmations. After the deadline, the server rejects edits even if a screen still shows the entry phase.
4. The round's eligible voter list is frozen. Categories are reviewed in order. In the active category, all players see every participant's answers simultaneously and have up to 15 seconds to accept or reject each filled answer from another player. An answer receives zero points if more than half of its eligible voters reject it before the deadline. All voters except the author count toward the threshold, including abstainers. Otherwise, a filled answer remains accepted. Votes are final. Review advances on the last required vote or after 15 seconds. A category with no filled answers is shown for 3 seconds without voting.
5. The server groups only accepted answers within the same column and round. It compares them after trimming surrounding whitespace, Unicode normalization, and case folding. The original entry remains visible.
6. Empty cells and invalid answers receive 0. An accepted duplicate receives 5 points per player; a unique accepted answer receives 10, or 20 when every other participant left that category blank. A rejected non-empty answer prevents the bonus. Results show each cell, votes, reason, round total and round ranking, alongside the cumulative ranking from completed rounds. Finished games retain their cumulative standings.
7. An example for an empty cell comes from the examples for its category and letter. If no example exists, the UI says so. A new round begins after active players confirm.

## Proposed pilot settings

| Setting | Proposed value |
|---|---|
| Capacity | 2–8 players; default 4 |
| Answer entry | Default 90 seconds; configurable from 30 seconds to 5 minutes |
| Review | Up to 15 seconds per category, 3 seconds if empty |
| Alphabet | The server copies the selected catalog alphabet when the host creates a room. The initial catalog has 26 English letters and 30 Serbian Latin letters including Č, Ć, Dž, Đ, Lj, Nj, Š and Ž. |
| Entry | Case-insensitive short code and invitation route containing the code |
| Room columns | 1–12 columns; keys contain at most 64 Unicode scalar values and labels at most 28 |
| Answer | At most 100 Unicode scalar values; blank text clears the cell |
| Return | The same valid session restores the player's place |
| Host departure | The earliest joined active player takes over the role |
| Connection loss | The server reserves a disconnected player’s seat for five minutes. The room closes when the last membership ends. |

`RoomConfiguration` enforces the capacity and answer-entry duration ranges above and sets the 15-second review duration. `Room.StartGame` requires the host and at least two players, then changes status to `InGame`. `Round.Start` creates the first timed round.

## API request limits

Mutating game commands use a fixed one-minute window, partitioned by authenticated participant and operation. Room creation allows 5 requests, joining allows 10, draft saves allow 120, and each other game command allows 30. A participant exhausting one operation does not consume another participant's or operation's quota.

Oversized input returns HTTP 400 with a stable machine code. Rate exhaustion returns HTTP 429 with `{"code":"RATE_LIMITED","error":"..."}` and an integer `Retry-After` header in seconds. Clients should select localized text by `code`, retain unsaved input and wait for `Retry-After` before retrying.

Before implementation, confirm behavior with one remaining player. Accounts, public matchmaking, historical statistics, and LLM validation are deferred to later phases.

[← Documentation index](../00-index.md)
