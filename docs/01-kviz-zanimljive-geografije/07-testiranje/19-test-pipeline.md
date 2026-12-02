# 19. Provere od pull requesta do produkcije

Koje provere prethode buildu, staging pilotu i odluci o produkciji.

```mermaid
flowchart TB
    Change[Pull request]

    Static[Static checks]
    Unit[Domain unit tests]
    Component[React component tests]
    Integration[.NET integration tests]
    Database[PostgreSQL and migration tests]
    Security[RLS/auth/security tests]
    Contract[API contract tests]
    E2E[Playwright E2E]
    Smoke[Staging smoke test]
    Load[Load and stress tests]

    Change --> Static
    Change --> Unit
    Change --> Component
    Change --> Integration
    Change --> Database
    Change --> Security
    Change --> Contract
    Change --> E2E

    Static --> Build[Build artifacts]
    Unit --> Build
    Component --> Build
    Integration --> Build
    Database --> Build
    Security --> Build
    Contract --> Build
    E2E --> Build

    Build --> DeployStaging[Deploy staging]
    DeployStaging --> Smoke
    Smoke --> Load
    Load --> ProductionApproval[Production approval]
```

[← Indeks dokumentacije](../00-indeks.md)
