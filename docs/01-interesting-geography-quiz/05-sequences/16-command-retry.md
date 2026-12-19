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

## Retrying a review vote

If the response to a [review vote](13-play-and-review.md) is lost, retry with the
same participant, command UUID, room, round, answer author, column and decision.
The room code is case-insensitive. The server returns the original HTTP 200
response even after the category changes or results become available. Reusing
the UUID for a different request returns HTTP 409. A new UUID cannot change a
final vote.

The server serializes commands for the participant and checks the receipt before
checking the current review. For a new command it locks the room, verifies active
membership, then locks and reloads the round. The vote, any category transition,
scores, outbox events and receipt commit together. A failed write rolls back all
of them, so the same command can be retried.

[← Documentation index](../00-index.md)
