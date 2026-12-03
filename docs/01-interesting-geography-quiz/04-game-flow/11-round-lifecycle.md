# 11. Round lifecycle

The sequence from choosing a letter to the final confirmation for a new round.

```mermaid
flowchart LR
    Start[Start round]
    Choose[Server chooses a letter]
    Persist[Persist round in PostgreSQL]
    BroadcastStart[SignalR: RoundStarted]
    Playing[Players enter answers]
    Timer[Round worker monitors ends_at]
    Lock[Lock answers]
    BroadcastReview[SignalR: ReviewStarted]
    Review[Players review the active category together]
    ReviewDeadline[Category's 15-second deadline passes]
    NextCategory{Another category?}
    Finalize[Finalize and score]
    PersistScore[Persist scores]
    BroadcastResults[SignalR: ResultsReady]
    Results[Results screen]
    Ready[Await confirmations]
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
