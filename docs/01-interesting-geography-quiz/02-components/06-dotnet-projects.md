# 06. Projects in the .NET solution

An arrow between projects represents a dependency. The API and worker are entry points.

```mermaid
flowchart TB
    Solution[GeographyQuiz.sln]

    Api[GeographyQuiz.Api]
    Application[GeographyQuiz.Application]
    Domain[GeographyQuiz.Domain]
    Infrastructure[GeographyQuiz.Infrastructure]
    Contracts[GeographyQuiz.Contracts]
    Worker[GeographyQuiz.Worker]
    UnitTests[GeographyQuiz.UnitTests]
    IntegrationTests[GeographyQuiz.IntegrationTests]
    ArchitectureTests[GeographyQuiz.ArchitectureTests]

    Solution --> Api
    Solution --> Application
    Solution --> Domain
    Solution --> Infrastructure
    Solution --> Contracts
    Solution --> Worker
    Solution --> UnitTests
    Solution --> IntegrationTests
    Solution --> ArchitectureTests

    Api --> Application
    Api --> Infrastructure
    Api --> Contracts

    Worker --> Application
    Worker --> Infrastructure

    Application --> Domain
    Application --> Contracts

    Infrastructure --> Domain
    Infrastructure --> Contracts

    UnitTests --> Domain
    UnitTests --> Application
    IntegrationTests --> Api
    IntegrationTests --> Infrastructure
    ArchitectureTests --> Solution
```

[← Documentation index](../00-index.md)
