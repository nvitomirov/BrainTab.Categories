# 11. Round lifecycle

The sequence from choosing a letter to the final confirmation for a new round.

```mermaid
flowchart LR
    Start[Start round]
    Choose["Server chooses<br/>a letter"]
    Persist["Persist round<br/>in PostgreSQL"]
    BroadcastStart["SignalR:<br/>RoundStarted"]
    Playing["Players enter<br/>answers"]
    Timer["Round worker<br/>monitors<br/>ends_at"]
    Lock[Lock answers]
    BroadcastReview["SignalR:<br/>ReviewStarted"]
    Review["Players review<br/>the active<br/>category<br/>together"]
    ReviewDeadline["Category's<br/>15-second<br/>deadline passes"]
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
