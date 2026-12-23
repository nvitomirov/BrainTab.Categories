# Tracing commands and live updates

Use W3C trace context across supported HTTP boundaries. Validate incoming context and keep authorization independent of it. Start a fresh root when context is absent or invalid. Do not forward arbitrary baggage.

## Current API spans

The API enriches the existing ASP.NET Core server activity with the HTTP method, route template and response status. Unmatched requests use a fixed label. It clears incoming trace state and baggage before application code runs. The request span shares the trace and span IDs used by request logs.

For each EF Core command against PostgreSQL, [HostTelemetry](../../src/BrainTab.Categories.Api/Observability/HostTelemetry.cs) creates one client span from the terminal event's start time and duration. The span uses a constant name, the database system and a bounded error or cancellation indication. It never reads command text, parameters or exception messages. Driver activities stay outside the trace provider. Npgsql owns the [duration histogram](metrics-catalog.md#in-process-api-measurements).

Run `dotnet test BrainTab.Categories.sln --configuration Release --filter FullyQualifiedName~TelemetryTests` to check the in-memory exports. The PostgreSQL cases require Docker and execute one parameterized statement per request with background polling disabled.

## Example future start-game flow

```text
POST /api/rooms/{code}/start
  AuthenticateParticipant
  StartGame
    LoadRoom
    ValidateCommand
    SaveChanges
      PostgreSQL transaction
      Outbox.Enqueue
  BuildRoomSnapshot

Outbox.Dispatch (link to enqueue context)
  LoadPendingMessage
  PublishGameStarted
    SignalR.Broadcast

Client.ApplyState (correlated through event and state version)
```

1. Capture the HTTP route template, status and duration. Add a command activity for the business operation. Instrument outgoing HTTP, EF Core and Npgsql with one owner per database span to avoid counting a call twice.
2. Capture the current span when the command creates an [outbox message](#outbox-trace-context). Commit the message and its context with the game state.
3. Start one dispatch activity per attempt. Link it to the enqueue context when available. Preserve the event ID across retries and record attempt, age and outcome. Keep polling outside the original request lifetime.
4. Measure hub invocations, group subscription and broadcast independently of long-lived connection duration. Record send completion separately from client receipt and application.
5. Correlate the client acknowledgement with the event and state version. For synthetic trials use a common clock or record clock uncertainty. Server-observed acknowledgement includes return latency. Label it separately from one-way propagation.

## Outbox trace context

The [outbox message](../../src/BrainTab.Categories.Infrastructure/Persistence/Outbox/OutboxMessage.cs) captures the active W3C activity ID at enqueue time. The nullable `outbox_messages.trace_parent` column stores the 55-character version 00 `traceparent` containing the trace ID, span ID and flags. The field excludes `tracestate`, baggage, tags and participant data. The event payload and the handler contract stay unchanged.

Apply the [EF Core migration](../../src/BrainTab.Categories.Infrastructure/Persistence/Migrations/20261222185759_AddOutboxTraceParent.cs) before starting the updated dispatcher. Existing rows keep a null value. A missing or non-W3C activity also leaves the column null. The dispatcher treats malformed stored values as absent and continues delivery. Each attempt keeps the original event ID and trace context, even when a new worker processes a retry. Rolling back the game transaction removes the message and its context together.

The dispatcher still starts a separate activity per attempt. Linking that activity to the stored context and exporting spans are planned in BE-14. The [PostgreSQL tests](../../tests/BrainTab.Categories.IntegrationTests/Outbox/OutboxDispatchTests.cs) cover upgrades with pending messages, retry after service recreation and transaction rollback.

## Client reporting

Start with React error boundaries, unhandled errors, failed profile requests and session renewal. Add load and lobby timings, reconnect, resync and applied-version events as those features ship. Include the frontend revision. Validate a small schema at the API, limit report size and rate, sanitize error details and drop reports when offline queues fill. Prevent reporting failures from triggering recursive reports. Never embed exporter credentials in client code.

## Investigation example

For a late review, locate the round transition by internal round ID and UTC window. Follow the database span to commit, compare the outbox creation and dispatch timestamps, then check subscription state and the last client-applied version. If a sampled trace is absent, use the event ID in structured logs and compare aggregate delays on the [dashboards](metrics-catalog.md).
