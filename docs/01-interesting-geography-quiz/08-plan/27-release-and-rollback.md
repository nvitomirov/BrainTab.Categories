# 27. Release, monitoring, and rollback

## Environments and release

1. Run the React dev server, .NET API, and worker locally with separate PostgreSQL and Redis instances. Prepare reproducible test seed data.
2. On a pull request, check frontend types, lint, and build; .NET build; domain, API contracts, integration, migrations, and Playwright flow. Tie frontend, API, worker, and migration versions to the same source revision.
3. Apply a compatible migration to staging first. Deploy the API and worker, then the static React build. Provide HTTPS, SPA fallback for invitation URLs, SignalR connection forwarding, and suitable session affinity if multiple instances use transport negotiation.
4. Check availability, database access, worker operation, inter-instance traffic, and the smoke scenario. Run agreed load tests. Record results with the candidate version.
5. After approval, promote the same artifacts to production with production configuration. Check backup status, direct-link entry, one control game, and post-release errors.

## Monitoring and rollback

Use the proposed [pilot indicators and alert rules](../../observability/service-level-objectives.md) to evaluate a release and the [incident runbooks](../../observability/runbooks/README.md) to investigate failures.

Monitor command duration and errors, active SignalR connection count, reconnections, room count by phase, deadline-to-transition time, and transaction duration. Correlate room, round, and command IDs to trace a flow. Keep session data, secrets, and answer text out of logs.

If the release disrupts the game, stop further promotion and restore the previous frontend, API, and worker versions compatible with the active schema. Check an existing room and creation of a new one. If a migration caused the problem, choose a tested corrective migration or recovery procedure after assessing data created since the release. Preserve finalized results. Schedule destructive schema changes only after the compatibility window ends.

## Pilot criteria

Invitations and refresh work on phones and desktops. All participants share the same deadline and letter. Other players' answers remain private until review. The server produces explainable 0, 5, or 10 point scores. Repeated commands and connection loss leave results consistent. Smoke and stress checks meet agreed targets, and the team has rehearsed rollback on staging.

[← Documentation index](../00-index.md)
