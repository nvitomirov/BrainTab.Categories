# 06. Projects in the .NET solution

An arrow between projects represents a dependency. The API and worker are entry points.

```mermaid
flowchart TB
    Solution["GeographyQuiz.<br/>sln"]

    Api["GeographyQuiz.<br/>Api"]
    Application["GeographyQuiz.<br/>Application"]
    Domain["GeographyQuiz.<br/>Domain"]
    Infrastructure["GeographyQuiz.<br/>Infrastructure"]
    Contracts["GeographyQuiz.<br/>Contracts"]
    Worker["GeographyQuiz.<br/>Worker"]
    UnitTests["GeographyQuiz.<br/>UnitTests"]
    IntegrationTests["GeographyQuiz.<br/>IntegrationTests"]
    ArchitectureTests["GeographyQuiz.<br/>ArchitectureTests"]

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
