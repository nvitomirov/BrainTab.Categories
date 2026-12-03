# 16. Retrying the same command

How the server recognizes an already processed request when the first HTTP response is lost.

```mermaid
sequenceDiagram
    participant Browser as React frontend
    participant API as ASP.NET Core<br/>API
    participant Redis
    participant DB as PostgreSQL

    Browser->>API: Save answer commandId=123
    API->>DB: Writes answer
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

The initial answer write and command receipt belong to the same PostgreSQL transaction. On retry, the server also checks the sender's identity.

[← Documentation index](../00-index.md)
