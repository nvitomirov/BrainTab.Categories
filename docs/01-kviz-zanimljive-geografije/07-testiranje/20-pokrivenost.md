# 20. Pokrivenost po slojevima

Gde se proveravaju browser, poslovna pravila, konkurentnost i oporavak.

```mermaid
flowchart LR
    subgraph FrontendTests["React frontend testovi"]
        FUnit[Utility unit tests]
        FComponent[Component tests]
        FRouter[Routing tests]
        FResponsive[Responsive layout tests]
        FBrowser[Playwright browser tests]
    end

    subgraph BackendTests[".NET backend testovi"]
        DUnit[Domain unit tests]
        AUnit[Application handler tests]
        ApiTests[API tests]
        HubTests[SignalR hub tests]
        WorkerTests[Worker tests]
    end

    subgraph DataTests["Data and security testovi"]
        Migration[Migration tests]
        Transaction[Transaction tests]
        Concurrency[Concurrency tests]
        Security[Authorization tests]
        Isolation[Cross-room isolation tests]
    end

    subgraph OperationalTests["Operativni testovi"]
        Smoke[Smoke test]
        Load[Load test]
        Stress[Stress test]
        Soak[Soak test]
        Chaos[Reconnect and failure test]
    end
```

[← Indeks dokumentacije](../00-indeks.md)
