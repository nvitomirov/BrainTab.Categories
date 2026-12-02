# 11. Životni ciklus runde

Redosled rada od izbora slova do poslednje potvrde za novu rundu.

```mermaid
flowchart LR
    Start[Start round]
    Choose[Server bira slovo]
    Persist[Persist round u PostgreSQL]
    BroadcastStart[SignalR: RoundStarted]
    Playing[Igrači unose odgovore]
    Timer[Round worker prati ends_at]
    Lock[Zaključavanje odgovora]
    BroadcastReview[SignalR: ReviewStarted]
    Review[Igrači istovremeno pregledaju odgovore aktivne kategorije]
    ReviewDeadline[Istek 15 sekundi za kategoriju]
    NextCategory{Ima sledeće kategorije?}
    Finalize[Finalizacija i scoring]
    PersistScore[Upis rezultata]
    BroadcastResults[SignalR: ResultsReady]
    Results[Rezultatski ekran]
    Ready[Čekanje potvrda]
    Next[Nova runda]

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
    NextCategory -->|Da| Review
    NextCategory -->|Ne| Finalize
    Finalize --> PersistScore
    PersistScore --> BroadcastResults
    BroadcastResults --> Results
    Results --> Ready
    Ready --> Next
    Next --> Start
```

[← Indeks dokumentacije](../00-indeks.md)
