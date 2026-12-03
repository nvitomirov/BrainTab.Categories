# 20. Coverage by layer

Where the browser, business rules, concurrency, and recovery are tested.

```mermaid
flowchart LR
    subgraph FrontendTests["React frontend<br/>tests"]
        FUnit["Utility unit<br/>tests"]
        FComponent[Component tests]
        FRouter[Routing tests]
        FResponsive["Responsive<br/>layout tests"]
        FBrowser["Playwright<br/>browser tests"]
    end

    subgraph BackendTests[".NET backend<br/>tests"]
        DUnit["Domain unit<br/>tests"]
        AUnit["Application<br/>handler tests"]
        ApiTests[API tests]
        HubTests["SignalR hub<br/>tests"]
        WorkerTests[Worker tests]
    end

    subgraph DataTests["Data and<br/>security tests"]
        Migration[Migration tests]
        Transaction["Transaction<br/>tests"]
        Concurrency["Concurrency<br/>tests"]
        Security["Authorization<br/>tests"]
        Isolation["Cross-room<br/>isolation tests"]
    end

    subgraph OperationalTests["Operational<br/>tests"]
        Smoke[Smoke test]
        Load[Load test]
        Stress[Stress test]
        Soak[Soak test]
        Chaos["Reconnect and<br/>failure test"]
    end
```

[← Documentation index](../00-index.md)
