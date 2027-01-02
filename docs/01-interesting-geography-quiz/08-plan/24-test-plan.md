# 24. Functional and technical test plan

| Level | Cases that must be covered |
|---|---|
| Domain and boundaries | 0/5/10/20 points (including blank versus rejected attempts), cumulative saved scores across late joins and departures, Unicode, surrounding whitespace, different columns and rounds, rejected duplicate, empty answer, missing example, acceptance with no votes or exactly half voting to reject, rejection with 2 of 2, 2 of 3, and 3 of 4 votes, prohibited self-vote, vote exactly at deadline, transition on the final vote or after 15 seconds, empty category shown for 3 seconds. |
| Application and API | Permitted phases and transitions, invalid parameters, full and closed room, case-insensitive code, expired session, host-only round start, repeated command with the same ID. |
| PostgreSQL | Database creation through migrations and upgrade from the previous schema, seed data, one answer per player and column, one vote per voter and answer, atomic scores and command receipt. |
| Concurrency | Two requests for the last place, parallel starts, simultaneous final votes and confirmations, two workers finalizing one round, retry after a lost HTTP response. |
| Final vote ordering | Hold the competing transaction before commit and verify the vote waits in PostgreSQL. A committed game finish or voter departure must prevent the vote and scoring. A committed timeout transition or competing final vote must leave one result per player and one each of `RoundReviewCompleted` and `ResultsReady`. |
| Permissions and isolation | Restrict reads and writes to room members according to role. Check HTTP, SignalR groups, and event payloads. Keep others' answers private during entry and confidential keys out of the frontend. |
| React and contracts | Form validation, loading and error states, saved-answer display, stale version, reconnect indicator, incorrect or stale API response, local draft retained until write confirmation, all active-category answers displayed, voting only on others' answers. |
| Room snapshots (FE-05) | Reject missing rounds, missing participant reviews, mismatched active columns, unknown categories, unknown players and duplicate answer IDs within a review. Allow identical answer text with distinct IDs. Allow late arrivals to wait and results to load. On an invalid read, show a localized retry action and hide answer and voting controls. Keep the draft through failed retries. A late vote receipt must not unlock the screen. Resume after a valid read. |
| Browser E2E | Isolated sessions through two rounds. Manual code and invitation, direct URL, refresh, back/forward, multiple tabs in one session, temporary network loss, closing and returning to the host tab. |
| Accessibility and layout | Keyboard, visible focus, screen reader, text status, enlarged font, virtual keyboard, button taps. Check 320/375/390/414/768/1024/1440 px. |
| Operational resilience | API or worker restart, Redis disconnection, rejoining a SignalR group, PostgreSQL snapshot after a missed event, restoration from a test backup. |

The [Chromium suite](../../../src/BrainTab.Categories.Web/README.md#multiplayer-e2e)
runs against a disposable PostgreSQL database. It checks joining by code
and invitation, privacy during entry, acknowledged edits across reloads,
late writes, voting, timeouts, scores, continuation and recovery in round two.
The remaining browser and device matrix below extends beyond this CI job.

Use separate Playwright contexts per player for browser tests. Cover Chromium, Firefox, and WebKit, with a final check on an Android phone and iPhone. One test with two server instances should place players on different instances and verify event delivery through the Redis backplane.

The [PostgreSQL voting tests](../../../tests/BrainTab.Categories.IntegrationTests/Games/StartGamePersistenceTests.cs)
use a commit interceptor and `pg_blocking_pids` to establish ordering. The vote transaction
locks the room first, checks the game and voter membership again, then locks and reloads
the round before checking the active category and deadline. Run these cases with
`dotnet test tests/BrainTab.Categories.IntegrationTests --filter FullyQualifiedName~LastVote`.

Block the release if it exposes another player's answer before review, accepts an edit after the deadline, duplicates points, loses an acknowledged answer, or permanently blocks a room after a player leaves.

[← Documentation index](../00-index.md)
