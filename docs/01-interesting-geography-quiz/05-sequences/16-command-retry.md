# 16. Retrying the same command

How the server recognizes an already processed request when the first HTTP response is lost.

```mermaid
sequenceDiagram
    participant Browser as React frontend
    participant API as ASP.NET Core<br/>API
    participant DB as PostgreSQL

    Browser->>API: Save answer commandId=123
    API->>DB: Commits answer and receipt together
    API-->>Browser: Timeout before response

    Browser->>API: Retry commandId=123
    API->>DB: Checks command receipt

    alt Command already processed
        DB-->>API: Existing command result
        API-->>Browser: Original success response
    else New command
        API->>DB: Writes answer and command<br/>receipt
        API-->>Browser: Success
    end
```

The session identifies the participant. Each edit can include a distinct command ID. Matching retries return the original acknowledgement without touching the current draft. A different edit with the same participant and command ID returns HTTP 409.

[← Documentation index](../00-index.md)
