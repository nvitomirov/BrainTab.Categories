# 16. Ponovno slanje iste komande

Kako server prepoznaje već obrađen zahtev kada prvi HTTP odgovor izostane.

```mermaid
sequenceDiagram
    participant Browser as React frontend
    participant API as ASP.NET Core API
    participant Redis
    participant DB as PostgreSQL

    Browser->>API: Save answer commandId=123
    API->>DB: Upis odgovora
    API-->>Browser: Timeout pre response-a

    Browser->>API: Retry commandId=123
    API->>DB: Provera command receipt

    alt Command već obrađen
        DB-->>API: Postojeći rezultat komande
        API-->>Browser: Originalni success response
    else Nova komanda
        API->>DB: Upis odgovora i command receipt
        API-->>Browser: Success
    end
```

Prvi upis odgovora i potvrda obrade komande pripadaju istoj PostgreSQL transakciji. Pri ponovljenom zahtevu server proverava i identitet pošiljaoca.

[← Indeks dokumentacije](../00-indeks.md)
