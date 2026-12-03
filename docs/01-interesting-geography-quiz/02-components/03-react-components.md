# 03. React components

How screens, components, services, and browser state are connected.

```mermaid
flowchart TB
    App[React App]

    subgraph Routing["Routing"]
        Router[React Router]
        Home[Home page]
        Create["Create room<br/>page"]
        Join[Join room page]
        Lobby[Lobby page]
        Play[Play page]
        Review[Review page]
        Results[Results page]
    end

    subgraph Application["Frontend<br/>application<br/>services"]
        Session[Session service]
        RoomApi[Room API client]
        GameApi[Game API client]
        Realtime["Realtime<br/>service"]
        Timer[Server timer]
        Clipboard["Clipboard and<br/>share service"]
        ErrorHandler["Error and<br/>reconnect<br/>handler"]
    end

    subgraph State["Client state"]
        Query["TanStack Query<br/>cache"]
        GameStore["Zustand game<br/>store"]
        FormState[Form state]
    end

    subgraph UI["Reusable UI<br/>components"]
        RoomForm[Room form]
        PlayerList[Player list]
        RoundHeader[Round header]
        AnswerGrid[Answer grid]
        ReviewCards[Review cards]
        ResultsTable[Results table]
        ConnectionBanner["Connection<br/>banner"]
        Modal["Confirmation<br/>modal"]
    end

    App --> Router
    Router --> Home
    Router --> Create
    Router --> Join
    Router --> Lobby
    Router --> Play
    Router --> Review
    Router --> Results

    Create --> RoomForm
    Lobby --> PlayerList
    Play --> RoundHeader
    Play --> AnswerGrid
    Review --> ReviewCards
    Results --> ResultsTable

    Router --> Session
    Home --> Clipboard
    Create --> RoomApi
    Join --> RoomApi
    Lobby --> RoomApi
    Play --> GameApi
    Review --> GameApi
    Results --> GameApi

    RoomApi --> Query
    GameApi --> Query
    Realtime --> Query
    Realtime --> GameStore
    Timer --> GameStore
    ErrorHandler --> ConnectionBanner
    FormState --> RoomForm
    GameStore --> RoundHeader
    GameStore --> AnswerGrid
    GameStore --> ReviewCards
    GameStore --> ResultsTable
```

[← Documentation index](../00-index.md)
