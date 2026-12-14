# 16. Retrying the same command

How the server recognizes an already processed request when the first HTTP response is lost.

```mermaid
sequenceDiagram
    participant Browser as React frontend
    participant API as ASP.NET Core<br/>API
    participant DB as PostgreSQL

    Browser->>API: Save answer commandId=dc8c1657-d307-4013-aac6-c83f8bec1a47
    API->>DB: Commits answer and receipt together
    API-->>Browser: Timeout before response

    Browser->>API: Retry commandId=dc8c1657-d307-4013-aac6-c83f8bec1a47
    API->>DB: Checks command receipt

    alt Command already processed
        DB-->>API: Existing command result
        API-->>Browser: Original success response
    else New command
        API->>DB: Writes answer and command<br/>receipt
        API-->>Browser: Success
    end
```

The session identifies the participant. Each edit requires a distinct UUID. Matching retries return the original acknowledgement without touching the current draft. A different edit with the same participant and command ID returns HTTP 409.

[← Documentation index](../00-index.md)
