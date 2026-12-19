# 13. Entering answers and starting review

The API saves each private answer under a PostgreSQL round lock. The last submission or the expiration worker opens the first review. The diagram also shows progression through later categories.

```mermaid
sequenceDiagram
    actor Player
    participant Browser as React frontend
    participant API as ASP.NET Core<br/>API
    participant Domain as Domain services
    participant DB as PostgreSQL
    participant Hub as SignalR GameHub
    participant Worker as Round worker
    participant Outbox as Outbox worker

    Player->>Browser: Enters answer
    Browser->>API: Save answer command
    API->>DB: Checks membership and locks the round
    API->>Domain: Checks the deadline and edits one cell
    API->>DB: Commits draft and receipt
    DB-->>API: Success
    API-->>Browser: Answer saved

    Player->>Browser: Finishes entry
    Browser->>API: Submit after all saves succeed
    API->>DB: Commit submission, receipt and outbox events
    Outbox->>Hub: AnswersSubmitted
    alt Everyone submitted
        Outbox->>Hub: RoundReviewStarted
    else Deadline arrives first
        Worker->>DB: Lock round and commit review with its event
        Outbox->>Hub: RoundReviewStarted
    end
    Hub-->>Browser: Refresh room snapshot

    loop Each category in room<br/>order
        Domain->>DB: Opens category for up to 15 seconds<br/>or 3 seconds if empty
        Outbox->>Hub: Publishes active category<br/>and deadline
        Hub-->>Browser: Active category changed
        Browser->>API: Fetches all players'<br/>answers in active category
        API-->>Browser: Answers and review<br/>deadline

        opt Player votes before<br/>deadline
            Player->>Browser: Accepts or rejects another<br/>player's answer
            Browser->>API: Sends vote with commandId
            API->>Domain: Checks eligibility,<br/>category, and deadline
            Domain->>DB: Stores final decision and advances<br/>if all votes are in
            DB-->>API: Vote and command receipt saved
            API-->>Browser: Confirms vote
        end

        Worker->>DB: Advances at deadline if still active
    end
```

A filled answer remains accepted unless rejection votes exceed half of all other eligible players. For example, two rejections out of four possible votes leave an answer accepted, even if the other two players abstain. The server rejects new votes arriving at or after the deadline. [Matching retries](16-command-retry.md#retrying-a-review-vote) return the original receipt. Missing votes do not block the next category.

[← Documentation index](../00-index.md)
