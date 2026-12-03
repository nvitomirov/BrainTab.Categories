# 20. Coverage by layer

Where the browser, business rules, concurrency, and recovery are tested.

```mermaid
flowchart LR
    subgraph FrontendTests["React frontend tests"]
        FUnit[Utility unit tests]
        FComponent[Component tests]
        FRouter[Routing tests]
        FResponsive[Responsive layout tests]
        FBrowser[Playwright browser tests]
    end

    subgraph BackendTests[".NET backend tests"]
        DUnit[Domain unit tests]
        AUnit[Application handler tests]
        ApiTests[API tests]
        HubTests[SignalR hub tests]
        WorkerTests[Worker tests]
    end

    subgraph DataTests["Data and security tests"]
        Migration[Migration tests]
        Transaction[Transaction tests]
        Concurrency[Concurrency tests]
        Security[Authorization tests]
        Isolation[Cross-room isolation tests]
    end

    subgraph OperationalTests["Operational tests"]
        Smoke[Smoke test]
        Load[Load test]
        Stress[Stress test]
        Soak[Soak test]
        Chaos[Reconnect and failure test]
    end
```

[← Documentation index](../00-index.md)
