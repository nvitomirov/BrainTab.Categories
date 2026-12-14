# 13. Entering answers and starting review

The API saves each private answer under a PostgreSQL round lock. The last submission or the expiration worker opens the first review. The diagram also shows planned live updates and progression through later categories.

```mermaid
sequenceDiagram
    actor Player
    participant Browser as React frontend
    participant API as ASP.NET Core<br/>API
    participant Domain as Domain services
    participant DB as PostgreSQL
    participant Hub as SignalR GameHub
    participant Worker as Round worker

    Player->>Browser: Enters answer
    Browser->>API: Save answer command
    API->>DB: Checks membership and locks the round
    API->>Domain: Checks the deadline and edits one cell
    API->>DB: Commits draft and receipt
    DB-->>API: Success
    API-->>Browser: Answer saved

    Worker->>DB: Finds expired rounds
    Worker->>DB: Locks the round
    Worker->>DB: Changes status to Review
    Worker->>Hub: Publishes review start

    loop Each category in room<br/>order
        Worker->>DB: Opens category with a<br/>20-second deadline
        Worker->>Hub: Publishes active category<br/>and deadline
        Hub-->>Browser: Active category changed
        Browser->>API: Fetches all players'<br/>answers in active category
        API-->>Browser: Answers and review<br/>deadline

        opt Player votes before<br/>deadline
            Player->>Browser: Accepts or rejects another<br/>player's answer
            Browser->>API: Sends vote
            API->>Domain: Checks eligibility,<br/>category, and deadline
            Domain->>DB: Stores vote
            DB-->>API: Vote saved
            API-->>Browser: Confirms vote
        end

        Worker->>DB: Ends category review at<br/>deadline
    end
```

A filled answer remains accepted unless rejection votes exceed half of all other eligible players. For example, two rejections out of four possible votes leave an answer accepted, even if the other two players abstain. The server rejects votes arriving at or after the deadline. Missing votes do not block the next category.

[← Documentation index](../00-index.md)
