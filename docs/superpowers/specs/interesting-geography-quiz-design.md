# Interesting Geography Quiz — current MVP design

Originally drafted on November 22, 2026. Updated on December 3, 2026 to reflect the current web prototype plan. The [documentation index](../../01-interesting-geography-quiz/00-index.md) links to detailed architecture, game flow, testing, and release documents.

## Purpose

Interesting Geography Quiz is a responsive browser game for two or more people playing the same round on their own devices. A host creates a room and shares an invitation URL or short code. The server chooses a letter, players enter answers before a common deadline, and the group reviews answers category by category. Players can participate without registering an account.

## Current technology plan and implementation status

- The planned client is a React single-page application built with TypeScript and Vite. It supports phones and desktops, with React Router for navigation, TanStack Query for server data, and a small Zustand store for live game state.
- The planned backend is ASP.NET Core. REST endpoints accept commands and serve authorized snapshots; SignalR delivers phase and version changes to room members.
- PostgreSQL is the authoritative store for rooms, memberships, rounds, answers, reviews, scores, session hashes, and command receipts. Redis supports the SignalR backplane, short-lived presence and cache data, rate limiting, and coordination between server instances.
- A .NET background worker advances expired rounds, ends category reviews, finalizes scores, and cleans up abandoned rooms. Database transactions and state/version checks remain authoritative even if a Redis lock expires.
- The solution contains nine .NET projects across the API, domain, application, infrastructure, and test layers. The API serves mock HTTP responses and supports SignalR room subscriptions. The domain and application layers implement game start; infrastructure provides PostgreSQL persistence, an outbox, and an event dispatch worker. Production API integration, authorization, live updates, and the browser client remain planned.

The earlier React Native + Expo + Supabase proposal has been superseded for this prototype. The [component plan](../../01-interesting-geography-quiz/08-plan/22-projects-libraries-and-contracts.md) and [development phases](../../01-interesting-geography-quiz/08-plan/23-development-phases.md) describe the intended architecture and order of implementation.

## MVP scope and settings

- A player chooses a nickname and optional avatar before creating or joining a room. The profile is reused across rooms through an anonymous session backed by a secure HttpOnly cookie. Nicknames and avatars need not be unique.
- The default columns are City, Country, Mountain, Animal, Plant, Object, and Name. The host can change the selection and add custom columns. Custom columns do not require automatic validators or examples.
- Proposed pilot capacity is 2–8 players, with 4 as the default. Answer entry defaults to 90 seconds and is configurable from 30 seconds to 5 minutes. Review advances on the last required vote or after 15 seconds. A category with no filled answers is shown for 3 seconds without voting.
- The host chooses English (A–Z) or Serbian Latin (including diacritics and the digraphs Lj, Nj and Dž) for the room. The server chooses a letter from that alphabet and uses server timestamps for all deadlines.
- Each player sees only their own answer text during entry. The browser automatically saves the current draft after a short typing pause and shows when the server has accepted it. Players can submit and lock their answers early. At the server deadline, the round closes using each player's final submission or latest accepted draft. Review then shows one category at a time, with all players seeing the active category's answers together.
- The round's eligible voter set is frozen before review. A player may vote on another player's filled answer but not their own. A filled answer is accepted by default and is rejected only if more than half of all other eligible players vote to reject before the category deadline. Abstentions count toward the denominator. With three players, rejection needs 2 of 2 votes; with four, 2 of 3; with five, 3 of 4.
- Empty and rejected answers score 0. An accepted unique answer scores 10 (20 when every other participant in the category left the answer blank); an accepted duplicate in the same category and round scores 5 per player. A rejected non-empty answer prevents the twenty-point bonus. Cumulative standings use the saved scores of completed rounds, including earned points of departed players. Duplicate comparison trims surrounding whitespace, applies consistent Unicode normalization, and folds case. Original entries remain visible in results.
- A verified example may be shown for an empty cell after the round. It does not earn points or determine validity. If no example exists, the UI says so.
- Results show each answer, votes, scoring reason, points, totals, and ranking. A new round starts only after all active players confirm continuation.

## Room and connection behavior

Each player has one membership per room. Returning with the same valid session resumes that membership, even if the room is full; refreshing a page or opening another tab does not consume another place. While the player is in a room, the browser renews the session before it expires, including during review and results.

After a connection loss, a place remains reserved for a return period. The client reconnects to its authorized SignalR group and loads a fresh personalized snapshot from the API. If the player does not return before the deadline, the membership ends and the place is freed. If the host leaves, the earliest joined active member takes over. An abandoned room closes after its timeout. The exact return period and behavior with one remaining player are still pilot decisions. See [reconnection rules](../../01-interesting-geography-quiz/05-sequences/15-disconnect-and-reconnect.md).

## Consistency and security requirements

- The server owns phase transitions, deadlines, answer visibility, review eligibility, and scoring. The browser displays state and sends player intentions.
- Every command, snapshot read, and SignalR group subscription checks the anonymous session and room membership. Shared events expose public phase or version changes without leaking private answers.
- A command ID and durable receipt make retries safe when an HTTP response is lost. A command's state change and receipt are stored in the same PostgreSQL transaction.
- Room changes and their event delivery records are committed together through a proposed transactional outbox. Clients use versioned events to fetch current snapshots and ignore stale responses.
- Final scores are committed before publication. PostgreSQL guards prevent two workers from finalizing the same round, independently of Redis coordination.

## Outside the MVP

Accounts, passwords, public profiles, friends, public matchmaking, persistent player statistics, and automatic LLM answer validation are outside the first release. A future LLM validator should return `valid`, `invalid`, or `uncertain` with a brief explanation and must not silently change finalized results.

## Release criteria

- Different devices show the same letter, deadline, and round state.
- Another player's answer never appears before review, and edits or votes at or after their deadline are rejected.
- Every 0, 5, or 10 point result is explainable from stored answers and votes, with no duplicate finalization.
- Refresh, reconnect, retries, host departure, and an instance restart do not permanently block a room or lose a confirmed answer.
- The [test plan](../../01-interesting-geography-quiz/08-plan/24-test-plan.md), [staging smoke test](../../01-interesting-geography-quiz/08-plan/25-smoke-test.md), and [release plan](../../01-interesting-geography-quiz/08-plan/27-release-and-rollback.md) pass before production promotion.

## Open decisions

- For production, consider sending draft changes immediately in the final seconds so a pending typing delay cannot hold back a completed answer. Network latency can still push an update past the server deadline. Decide whether to allow a short window for final drafts to arrive after the browser locks input at zero. If we adopt that window, the server will open review after it closes. Define the window and its acceptance rules during production implementation, since arrival time alone cannot establish when a player finished typing.
- Confirm the return period, behavior with one remaining player, answer length limits, and maximum custom columns.
- Confirm the invitation URL format and behavior when it is reopened.
- Define and seed the verified example set by category and letter.
- Finalize the PostgreSQL schema, migration strategy, and cross-instance SignalR deployment details.
