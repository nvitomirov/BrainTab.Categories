# Categories versioning and release plan

**Status** — Phase 1 implements [version validation and calculation](versioning-strategy.md#local-version-commands). Publication, build integration and tag-based deployment are planned. The initial values do not mark a published release. Follow the [current deployment runbook](../deployment/render-supabase.md) until the release workflows exist.

The backend (BE) and frontend (FE) each start at **0.1.0** and advance independently. A single product release **v0.1.0** identifies the first tested combination. Every deployment builds both components from one commit into one Docker image. ASP.NET Core serves the Vite output, API and SignalR hub and runs the workers in one Render web service.

| Question | Identifier | Example |
| --- | --- | --- |
| Which backend behavior is running? | BE version | `0.1.1` |
| Which UI is in this browser? | FE version embedded in its bundle | `0.2.0` |
| Which combination did we publish? | Product tag | `v0.2.0` |
| Which source built the running instance? | Full Git SHA | SHA resolved from the tag |
| Which attempt changed an environment? | GitHub run ID and attempt, Render deploy ID | Recorded per deployment |

A release can exist before it reaches Render. An unchanged component retains its version even when rebuilt with a new revision. A browser tab may still run the previous bundle after a rollout.

## Read in order

1. [Version rules and ownership](versioning-strategy.md) defines the files, change classification and examples.
2. [Release process](release-process.md) covers the first release, later releases and operator decisions.
3. [GitHub Actions](github-actions.md) specifies triggers, permissions, checks and failure handling.
4. [Database compatibility](database-compatibility.md) defines migration and backup evidence.
5. [Rollback](rollback.md) explains how to recover one deployed pair.
6. [Implementation checklist](implementation-plan.md) orders the work and acceptance tests.

## Current baseline

The [frontend package](../../src/BrainTab.Categories.Web/package.json) already declares `0.1.0`. That alone does not establish a released pair. The [Dockerfile](../../docker/render/Dockerfile) embeds a shared revision. The [manual deployment workflow](../../.github/workflows/deploy-render.yml) selects a commit from main, runs [verification](../../.github/workflows/verify.yml), backs up the database, migrates and optionally deploys. Retain these controls and the same public origin for cookies and SignalR.

The [longer-term release plan](../01-interesting-geography-quiz/08-plan/27-release-and-rollback.md) describes additional environments. This plan targets `categories-test` on one Render Free service with Supabase. Splitting services and promoting to production are outside this rollout.
