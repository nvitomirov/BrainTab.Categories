# Interesting Geography Quiz — MVP design

## Purpose

This is a mobile game for two or more players who play the same round on their phones. The system chooses one random letter; players fill in columns within a time limit and then approve one another's answers. The first version aims to be a quick, simple social game without registration, where people can easily create a room and invite friends.

## Goals

- A player can anonymously create a room and set the player count, round duration, and columns.
- A player can join through an invitation link or short code.
- Default columns are City, Country, Mountain, Animal, Plant, Object, and Name.
- The host can add arbitrary custom columns.
- The server chooses the letter, maintains game state, and ends the round when the timer expires.
- Each player enters answers on their phone; other players review and accept or reject them.
- A valid unique answer receives 10 points; a valid answer also given by someone else receives 5 points.
- After results, every player confirms they want to continue. A new round starts only after everyone confirms.
- Once all answers have been reviewed and scored, the system totals each player's points, displays a ranking, and declares a winner.
- Default columns have a database of examples by letter. An example appears for an empty cell and does not automatically decide validity.

## Outside the first phase

- No accounts, passwords, public profiles, friends, or persistent statistics.
- The server does not determine whether an answer is correct in the first phase.
- Custom columns do not need a validator or example database.
- LLM answer validation is outside the MVP and planned for a later phase.
- No public matchmaking; players join only through an invitation or room code.

## Failure criteria

- A player can change an answer after the deadline or after review begins.
- One player can see another's answers before the round ends.
- Different phones show different letters, timers, or round states.
- The reason an answer received 0, 5, or 10 points is unclear.
- The game remains blocked indefinitely because a player lost their connection.

## Constraints and decisions

- Client: React Native + Expo, sharing one codebase across Android and iPhone.
- Backend: Supabase Postgres, Realtime, and server-side functions for game transitions.
- An anonymous player chooses a nickname and optional avatar before creating or joining a room. The same profile applies in all rooms. A session token allows returning from the same browser.
- All round rules and scoring run on the server; the client only displays state and sends player intentions.
- The timer uses server timestamps rather than the phone's local clock.
- The default example database provides help, not scoring authority. If no example exists for a column and letter, the UI indicates that none was found.
- A suggestion for an empty cell earns no points and does not affect player decisions about others' answers.
- A filled answer is accepted by default. It is rejected if more than half of the other eligible players vote to reject before the review deadline.

## Approaches considered

### React Native + Expo + Supabase — selected

One mobile client covers Android and iPhone. Supabase provides the database, real-time events, and server-side control of the game. This offers a balance of rapid MVP development, reliable synchronized multiplayer, and the ability to add LLM validation later.

### Flutter + Firebase

This is technically as capable, but introduces Dart and greater dependence on the Firebase ecosystem. It offers no benefit for this game that would justify changing the choice.

### PWA + Capacitor

This would reach a prototype fastest, but timers, app interruptions, real-time state, and app-store behavior pose more risk for a game that depends on synchronization. It remains an option for a later web client.

## Game flows

### Creating a room

A player with a selected profile creates a room and chooses the player count, round duration, and columns. Default columns are preselected. A custom column is added by name only, with no required type or server validator. The system creates a room and an invitation link/code.

### Waiting for players

Players join through an invitation with their profiles. On their first visit, they choose a nickname and optional avatar before continuing to the invited room. The lobby shows occupied places and who is ready. The host starts the game when the configured player count is reached or when they manually decide to start, according to the chosen settings.

### Round

The server atomically creates a round record, chooses a letter from the allowed set, and sets `startedAt` and `endsAt`. All clients receive the same snapshot. Answers are stored by player and column and can be changed until the round expires. At expiration, the server moves to review and no longer accepts answer edits.

### Answer review

Review proceeds category by category. All players see all participants' answers in the active category at the same time. Each player has 15 seconds to accept or reject every filled answer from another player. Rejection requires a strict majority of all other players on the round's frozen eligible voter list. With three players, 2 of 2 rejection votes are required; with four, 2 of 3; and with five, 3 of 4. A tie or lack of a majority leaves a filled answer accepted. At the deadline, the server automatically moves to the next category or to results.

### Results

Results are displayed column by column: letter, every answer, validity status, votes, points, and suggestions for empty cells. For valid answers, the server groups normalized text: a one-player group receives 10 points; a group of two or more receives 5 points per player. Empty, rejected, and invalid answers receive 0.

### Continuation

The results screen offers a “Continue playing” action. Every player must confirm. When the last player confirms, the server creates a new round with a new letter and the same column and timing settings. If someone leaves, the room uses an explicit host/timeout policy in the implementation plan; the client must not decide locally.

## Answer normalization

To compare duplicates, the server trims whitespace, applies case folding, and uses consistent Unicode normalization. The first phase does not try to resolve synonyms, translations, or spelling variants; these are treated as distinct answers while players may still accept them as valid. Display rules may preserve the player's original entry.

## Example database

The database is organized by `columnKey` and initial letter, with one or more verified examples. Default content covers City, Country, Mountain, Animal, Plant, Object, and Name. After the round ends, a suggestion is chosen deterministically or randomly from available examples. Custom columns have no automatic suggestions for now.

## Later phase: LLM validation

An LLM is added as a separate server-side validator behind a stable interface, without changing the room or round flow. The validator returns at least `valid`, `invalid`, or `uncertain`, with a brief explanation and a source or note where possible. Introducing the LLM must not retroactively change finalized results without a clearly versioned set of rules.

## Open items for the implementation plan

- Precise limits for player count, round duration, and review duration.
- Policy for a host or player leaving a room.
- Invitation link format and behavior when reopening it.
- Supabase schema, RLS rules, and server functions for transitions.
- Content and initial population method for the example database.
- Testing real-time synchronization across multiple clients.
