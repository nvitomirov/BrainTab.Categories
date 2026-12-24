# 12. Creating and joining a room

A new player first chooses a nickname and optional avatar, then creates or joins a room. A returning player with a valid session uses the existing profile. The invitation link retains the room code while the nickname is chosen. The API stores sessions, rooms, memberships and command receipts in PostgreSQL. SignalR delivers join events on a single API instance. The diagram also shows planned Redis coordination and client integration.

```mermaid
sequenceDiagram
    actor Host
    actor Player
    participant Browser as Host frontend
    participant GuestBrowser as Guest frontend
    participant API as ASP.NET Core<br/>API
    participant Session as Anonymous<br/>session
    participant DB as PostgreSQL
    participant Redis
    participant Hub as SignalR GameHub
    participant Worker as Event delivery

    Host->>Browser: Opens application
    opt Host's first visit
        Host->>Browser: Chooses nickname and<br/>optional avatar
        Browser->>API: Sends profile details
        API->>DB: Stores player, nickname,<br/>and optional avatar
        API->>Session: Opens session for<br/>participant_id
        API-->>Browser: Sets HttpOnly session<br/>cookie
    end

    Host->>Browser: Enters room settings
    Browser->>API: Create room command
    API->>Session: Identifies host from<br/>cookie
    API->>DB: Creates room and host<br/>membership with<br/>participant_id
    API->>Redis: Stores short-lived room<br/>cache
    API-->>Browser: Room snapshot and room<br/>code
    Browser->>Hub: Subscribes to room
    Hub->>DB: Checks host membership<br/>before adding connection<br/>to group
    Hub-->>Browser: Subscription confirmed
    Browser->>API: Fetches current room state

    Player->>GuestBrowser: Opens invitation link
    opt Guest's first visit
        Player->>GuestBrowser: Chooses nickname and<br/>optional avatar
        GuestBrowser->>API: Sends profile details
        API->>DB: Stores player, nickname,<br/>and optional avatar
        API->>Session: Opens session for<br/>participant_id
        API-->>GuestBrowser: Sets HttpOnly session<br/>cookie
    end
    GuestBrowser->>API: Join room command
    API->>Session: Identifies player from<br/>cookie
    API->>DB: Loads room by code
    API->>API: Calls Room.Join for<br/>participant_id
    alt New membership
        API->>DB: Stores membership, room<br/>version, and PlayerJoined<br/>for delivery in one<br/>transaction
        DB-->>API: Commit succeeds
    else Player is already a member
        API->>API: Uses existing membership
    end
    API-->>GuestBrowser: Confirmed membership and<br/>room state
    API->>Redis: Updates presence
    GuestBrowser->>Hub: Subscribes with the same<br/>membership check as host
    Hub-->>GuestBrowser: Subscription confirmed
    GuestBrowser->>API: Fetches current room state
    opt Committed event awaits<br/>delivery
        Worker->>DB: Reads PlayerJoined
        Worker->>Hub: Sends event to room group
        Hub-->>Browser: PlayerJoined with new room<br/>version
        Browser->>API: Requests updated room<br/>state
        API-->>Browser: Members with nicknames and<br/>avatars; player count
        Browser-->>Host: Shows guest in list
    end

    Host->>Browser: Start game
    Browser->>API: Start game command
    API->>DB: Changes room state
    API->>Hub: Publishes GameStarted
    Hub-->>Host: GameStarted
    Hub-->>Player: GameStarted
```

## Domain behavior and event delivery

The current `Room.Join` returns `true` when it adds a membership and records `PlayerJoined(RoomId, MemberId)` on the room. It returns `false` for an existing member. A new participant can only join a lobby with space available.

The store locks the room row before reading the member list to protect the last free place. It saves membership, the incremented room version, the versioned outbox event and any command receipt in one transaction. The HTTP response includes a personalized snapshot. Clients can request the latest version with `GET /api/rooms/{code}`.

The worker sends `PlayerJoined` with the event ID, room ID, member ID and room version to subscribed connections after commit. It marks the record as processed after SignalR accepts the send and may retry on failure. The API authenticates the connection and checks membership on every subscription. [SignalR groups](https://learn.microsoft.com/en-us/aspnet/core/signalr/groups?view=aspnetcore-10.0)

Ana's frontend listens for `PlayerJoined`. When it receives a newer version, it fetches the current room state from the API and replaces the displayed member list. Rows use `memberId` as their key, so two players named Ana have separate rows. The frontend ignores a version already shown and accepts only a response at least as new as its current state. After connecting or reconnecting, it confirms the subscription before fetching the current state, so it also sees changes made before subscribing.

[← Documentation index](../00-index.md)

### Category identity during creation

Trim and compare labels in Unicode NFC without case distinctions against the current game language and custom list. Re-select a match by ID, preserving its display label. Submit selected columns in display order even when the host toggles a category off and on. Switching languages preserves existing IDs, including previously created custom columns.
