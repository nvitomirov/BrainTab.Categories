# 15. Disconnection and reconnection

After a successful SignalR subscription, the client loads `GET /api/rooms/{code}` with the existing session cookie. The [room endpoint](../../../src/BrainTab.Categories.Api/README.md#rooms) returns the current `stateVersion`, phase and server deadlines. During answer entry, `round.myAnswers` contains only the returning member's saved answers.

```mermaid
sequenceDiagram
    participant Browser as React frontend
    participant Hub as SignalR
    participant API as ASP.NET Core<br/>API
    participant DB as PostgreSQL

    Browser->>Hub: WebSocket connection
    Hub-->>Browser: Connected

    loop While player is in the<br/>room, before session<br/>expiration
        Browser->>API: HTTP renewal request with<br/>cookie
        API->>DB: Extends expiration if<br/>session remains valid
        alt Renewal succeeds
            API-->>Browser: Sets new cookie expiration
        else Session expired
            API-->>Browser: 401, valid session<br/>required
        end
    end

    Browser->>Hub: Connection lost
    Browser->>Browser: Shows reconnect state

    loop Until the transport reconnects
        Browser->>Hub: Attempt reconnect
    end
    Browser->>Hub: Resume(roomCode, tabId)
    alt Slot unavailable or tab replaced
        Hub-->>Browser: Subscription denied
        Browser->>Browser: Stop room synchronization
    else Subscription restored
        Hub-->>Browser: Subscribed
        Browser->>API: GET /api/rooms/{code}
        API->>DB: Checks session, room, and<br/>membership
        alt Valid session, open room,<br/>and active membership
            API-->>Browser: Current room state for<br/>existing member
        else Session expired
            API-->>Browser: 401, valid session<br/>required
        else Room closed or membership<br/>ended
            API-->>Browser: Return to this place is no<br/>longer possible
        end
    end
```

**Renewal during play.** While a player is in a room, the browser periodically requests renewal, including while waiting or viewing results. The server checks that the session is still valid and moves its expiration forward. The renewed session should cover at least the interval until the next renewal and the full return period after a disconnection. The number of rounds played therefore does not limit an active session's lifetime.

**Expiration and reserved place.** From the moment a session expires, the server rejects commands and stops delivering data over connections using it. When a player loses their last valid connection, their place remains reserved for the return period. If that period began after a network interruption, the original deadline still applies. Returning to the same place requires a valid session for the same participant. If the only cookie has expired, the user may receive a new anonymous identity and request a new place under the room's joining rules.

**End of return period.** If the player does not return, the membership ends and the place becomes available. If the host left, the earliest joined active member takes over the role. Earlier answers and points remain attached to the original membership. The default return period is five minutes from the recorded disconnect or, for silent connection loss, from the expiration of the 45-second connection lease. The player must reconnect before the deadline. Renewing the session alone does not extend it.

**When access ends.** If the room read returns HTTP 403 or SignalR reports that the seat is unavailable, the client stops polling and offers a way back to the home screen. The player cannot reclaim the same seat by submitting the room code after departure from an ongoing game. A missing room (HTTP 404), an expired session (HTTP 401) and a tab replaced by another tab have separate recovery paths. [Pilot rules](../08-plan/21-rules-and-scope.md)

[← Documentation index](../00-index.md)
