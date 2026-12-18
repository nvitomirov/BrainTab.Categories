# 11. Round lifecycle

The diagram shows the planned sequence from choosing a letter to the final confirmation for a new round. `Round.Start` creates a round ID, assigns a room ID, and calculates `EndsAt` from `StartedAt` and a positive duration. The game-start handler saves the chosen letter with the first round. The expiration worker opens review when the entry deadline passes. Scoring remains planned.

## Submission and deadlines

Each player can finalize their saved answers once. The first submission is identified under the round lock from the absence of earlier submission timestamps. It keeps the original deadline. Review opens immediately on the last submission or when the deadline is reached.

After MVP, an optional [final countdown](final-countdown.md) could shorten the deadline on the first submission only. Use the earlier of the current deadline and the first submission time plus the configured duration. Persist the effective deadline, expose it on reconnect and notify subscribers. Later submissions must never reset the timer. If everyone has submitted, open review directly.

```mermaid
flowchart LR
    Start[Start round]
    Choose["Server chooses<br/>a letter"]
    Persist["Persist round<br/>in PostgreSQL"]
    BroadcastStart["SignalR:<br/>GameStarted"]
    Playing["Players enter<br/>answers"]
    Timer["Round worker<br/>monitors<br/>ends_at"]
    Lock[Lock answers]
    BroadcastReview["SignalR:<br/>RoundReviewStarted"]
    Review["Players review<br/>the active<br/>category<br/>together"]
    ReviewDeadline["Last vote or 15 seconds<br/>3 seconds if empty"]
    NextCategory{"Another<br/>category?"}
    Finalize["Finalize and<br/>score"]
    PersistScore[Persist scores]
    BroadcastResults["SignalR:<br/>ResultsReady"]
    Results[Results screen]
    Ready["Await<br/>confirmations"]
    Next[New round]

    Start --> Choose
    Choose --> Persist
    Persist --> BroadcastStart
    BroadcastStart --> Playing
    Playing -->|All players submit| Lock
    Playing --> Timer
    Timer --> Lock
    Lock --> BroadcastReview
    BroadcastReview --> Review
    Review --> ReviewDeadline
    ReviewDeadline --> NextCategory
    NextCategory -->|Yes| Review
    NextCategory -->|No| Finalize
    Finalize --> PersistScore
    PersistScore --> BroadcastResults
    BroadcastResults --> Results
    Results --> Ready
    Ready --> Next
    Next --> Start
```

[← Documentation index](../00-index.md)
