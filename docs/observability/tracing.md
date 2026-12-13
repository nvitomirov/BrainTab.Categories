# Tracing commands and live updates

Use W3C trace context across supported HTTP boundaries. Validate incoming context and keep authorization independent of it. Start a fresh root when context is absent or invalid. Do not forward arbitrary baggage.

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
2. Store validated trace context with the outbox record in the same transaction. Plan a backwards-compatible nullable field or metadata envelope and a migration test. Older messages must remain deliverable.
3. Start one dispatch activity per attempt. Link it to the enqueue context when available. Preserve the event ID across retries and record attempt, age and outcome. Keep polling outside the original request lifetime.
4. Measure hub invocations, group subscription and broadcast independently of long-lived connection duration. Record send completion separately from client receipt and application.
5. Correlate the client acknowledgement with the event and state version. For synthetic trials use a common clock or record clock uncertainty. Server-observed acknowledgement includes return latency. Label it separately from one-way propagation.

## Client reporting

Start with React error boundaries, unhandled errors, failed profile requests and session renewal. Add load and lobby timings, reconnect, resync and applied-version events as those features ship. Include the frontend revision. Validate a small schema at the API, limit report size and rate, sanitize error details and drop reports when offline queues fill. Prevent reporting failures from triggering recursive reports. Never embed exporter credentials in client code.

## Investigation example

For a late review, locate the round transition by internal round ID and UTC window. Follow the database span to commit, compare the outbox creation and dispatch timestamps, then check subscription state and the last client-applied version. If a sampled trace is absent, use the event ID in structured logs and compare aggregate delays on the [dashboards](metrics-catalog.md).
