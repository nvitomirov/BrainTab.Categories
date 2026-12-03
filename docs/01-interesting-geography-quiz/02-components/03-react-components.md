# 03. React components

How screens, components, services, and browser state are connected.

```mermaid
flowchart TB
    App[React App]

    subgraph Routing["Routing"]
        Router[React Router]
        Home[Home page]
        Create[Create room page]
        Join[Join room page]
        Lobby[Lobby page]
        Play[Play page]
        Review[Review page]
        Results[Results page]
    end

    subgraph Application["Frontend application services"]
        Session[Session service]
        RoomApi[Room API client]
        GameApi[Game API client]
        Realtime[Realtime service]
        Timer[Server timer]
        Clipboard[Clipboard and share service]
        ErrorHandler[Error and reconnect handler]
    end

    subgraph State["Client state"]
        Query[TanStack Query cache]
        GameStore[Zustand game store]
        FormState[Form state]
    end

    subgraph UI["Reusable UI components"]
        RoomForm[Room form]
        PlayerList[Player list]
        RoundHeader[Round header]
        AnswerGrid[Answer grid]
        ReviewCards[Review cards]
        ResultsTable[Results table]
        ConnectionBanner[Connection banner]
        Modal[Confirmation modal]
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
