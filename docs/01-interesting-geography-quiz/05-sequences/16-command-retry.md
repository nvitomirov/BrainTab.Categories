# 16. Retrying the same command

How the server recognizes an already processed request when the first HTTP response is lost.

```mermaid
sequenceDiagram
    participant Browser as React frontend
    participant API as ASP.NET Core<br/>API
    participant DB as PostgreSQL

    Browser->>API: Save answer commandId=dc8c1657-d307-4013-aac6-c83f8bec1a47
    API->>DB: Commits answer and receipt together
    API-->>Browser: Timeout before response

    Browser->>API: Retry commandId=dc8c1657-d307-4013-aac6-c83f8bec1a47
    API->>DB: Checks command receipt

    alt Command already processed
        DB-->>API: Existing command result
        API-->>Browser: Original success response
    else New command
        API->>DB: Writes answer and command<br/>receipt
        API-->>Browser: Success
    end
```

The session identifies the participant. Each edit requires a distinct UUID. Matching retries return the original acknowledgement without touching the current draft. A different edit with the same participant and command ID returns HTTP 409.

## Retrying room creation or entry

When a player [creates or joins a room](12-create-and-join.md), the form prepares
one POST request and blocks further submissions until it settles. A timeout,
network failure, invalid success response, HTTP 408 or server error can leave the
outcome unknown. The form keeps the request in memory until the player leaves
the form, reloads the page or submits again. Reconnecting alone never sends it.

Submitting the same settings again reuses the command UUID and the serialized
body, including custom column IDs. Changing capacity, duration, category names
or their order starts a new command. Joining uses the trimmed, uppercase room
code, so changing only its case preserves the command. A different code or a
definitive rejection starts a new command on the next submission.

The server can return the original snapshot even if other players have since
joined or the game has advanced. After a successful retry, the client uses the
confirmed code to open the room and loads the player's current state with
`GET /api/rooms/{code}` before showing it.

## Retrying a review vote

If the response to a [review vote](13-play-and-review.md) is lost, retry with the
same participant, command UUID, room, round, answer author, column and decision.
The room code is case-insensitive. The server returns the original HTTP 200
response even after the category changes or results become available. Reusing
the UUID for a different request returns HTTP 409. A new UUID cannot change a
final vote.

The client locks voting while it checks the room after a failed vote. A
timeout, network failure, invalid success response, HTTP 408 or server error
leaves the outcome uncertain. The client keeps the command UUID in memory
for that answer. Reconnecting does not submit a vote.

- A non-null `myVote` confirms the decision, including a rejection (`false`).
  A late room snapshot with a missing vote cannot clear it, even when the
  public room version has not changed.
- If the check fails, voting stays locked until a successful refresh. If the
  vote is still missing and voting is open, the player can click again.
  Repeating the same uncertain decision reuses its UUID. Changing the
  decision or retrying after a definitive rejection starts a new command.
- A conflict alone does not establish that voting has closed. The client
  checks the current category, voting eligibility and deadline.

Votes and retries are scoped to the current session, room, membership,
round, column and answer. A late receipt cannot change another category.
Reloading the page discards pending UUIDs and restores confirmed votes
from the server.

The server serializes commands for the participant and checks the receipt before
checking the current review. For a new command it locks the room, verifies active
membership, then locks and reloads the round. The vote, any category transition,
scores, outbox events and receipt commit together. A failed write rolls back all
of them, so the same command can be retried.

[← Documentation index](../00-index.md)
