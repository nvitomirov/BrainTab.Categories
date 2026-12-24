# Structured logging guidelines

The [Serilog implementation plan](serilog-implementation-plan.md) defines provider configuration, delivery stages and acceptance tests. These conventions apply to every destination, including bootstrap output.

Use stable event names and structured message templates. Record one completion event per operation at the boundary that knows its outcome. Log an exception once at the handling boundary. Distinguish expected rejection, cancellation, transient failure and final failure.

| Severity | Use |
|---|---|
| Trace | Short-lived local diagnostics with synthetic data |
| Debug | Internal decisions and successful polling when investigating a problem |
| Information | Meaningful committed transitions and lifecycle changes |
| Warning | Recoverable failure, scheduled retry or abnormal delay |
| Error | Failed operation requiring investigation |
| Critical (Serilog Fatal) | Startup failure or system-wide loss of service or integrity |

Use Information as the initial application threshold outside development. Filter noisy framework categories. Aggregate frequent successful requests, idle polls and connection churn into metrics. Rate-limit repeated identical errors while preserving counts.

## HTTP request completion

The API records one `HttpRequestCompleted` event (ID 2001) for each eligible request at or above the application log level. Measurement starts after routing and includes authentication, authorization and endpoint execution. The middleware records the registered route template, never the actual path. For example, use `/api/rooms/{code}/start` to find operations across rooms.

| Field | Meaning |
|---|---|
| `requestMethod`, `routeTemplate` | Known method or `OTHER`, registered template or `unmatched`. Successful Swagger requests use `swagger` when enabled |
| `statusCode` | Final response status. Omitted when an exception escapes before the response starts |
| `durationMs`, `isSlow` | Monotonic elapsed milliseconds and whether the configured threshold was exceeded |
| `outcome` | Success, Redirected, Unauthorized, Forbidden, NotFound, Conflict, RateLimited, Rejected, Failed or Cancelled |
| `@tr`, `@sp` | Compact JSON trace and span IDs when available |

Ordinary responses use Information. Rate limits and slow responses use Warning. Server failures and unhandled exceptions use Error even when slow. An operation cancelled with the request cancellation token signalled uses Debug, which the default Information threshold suppresses. An internal timeout without request cancellation counts as Failed. After a streaming response starts, check the outcome even when the recorded status is 200.

Configure [appsettings.json](../../src/BrainTab.Categories.Api/appsettings.json) under `Logging.HttpRequests` or override these settings before startup.

| Environment variable | Default | Effect |
|---|---|---|
| `Logging__HttpRequests__Enabled` | true | Controls only HTTP completion events |
| `Logging__HttpRequests__SlowRequestThresholdMs` | 500 | Positive integer. Exactly 500 ms at the default threshold is within budget |
| `Logging__HttpRequests__LogSuccessfulHealthChecks` | false | Include successful health probes and redirects |
| `Logging__HttpRequests__LogSuccessfulSwaggerRequests` | false | Include successful Swagger UI and schema requests and redirects |

Failed health and Swagger requests remain visible. SignalR negotiation is included. The `/hubs/game` transport endpoint is excluded to keep connection lifetimes out of request timings. No option enables raw URLs, query strings, credentials, bodies or exception text.

## Correlation and enrichment

Every console event includes `serviceName`, `environment`, `serviceVersion` (assembly version), `serviceInstanceId` (generated once per process) and `processRole` (`api` or `migration`). Hosted workers share the API identity. Use `workerName` to distinguish their work.

| Question | Fields to use |
|---|---|
| Which logs came from one HTTP attempt? | The server-generated `requestId` and active W3C trace and span identifiers (`@tr`, `@sp`) |
| Was a command submitted again? | Compare validated `commandId`, `commandName` and `commandOutcome` across request IDs. Command IDs are unique only within a participant's receipt history |
| Which game was affected? | Internal `roomId` and `roundId` when resolved from game state. Ignore missing fields on rejected requests and receipts without those IDs |
| Which publication was retried? | Group by `outboxMessageId` and inspect `outboxEventType`, `attemptNumber` and the activity for each attempt |
| Did connection cleanup fail? | Look for `workerName=RoomLifecycleWorker` and `errorCode=room_lifecycle_sweep_failed` |
| Did delivery of a room lifecycle notification fail? | Filter by `workerName=OutboxWorker` and `outboxEventType=RoomLifecycle`. Inspect `outbox_publish_failed`, `operation_timeout` or `outbox_payload_invalid` |

The [host filter](../../src/BrainTab.Categories.Api/Observability/Logging/HostLogging.cs) uses the same list of known workers for context retention and duplicate suppression. Within a recognized worker scope it suppresses selected EF Core error events when the worker reports the failure. The same events remain visible outside an owning worker or request scope. Keep connection IDs, tokens and raw message contents out of diagnostics.

`Executed` follows a committed command, `Replayed` follows a matching saved receipt, `Rejected` covers expected client errors and `Failed` covers server failures. A successful mock response provides no evidence of a commit. HTTP status describes delivery of the response independently of the transaction outcome.

Use structured `ILogger.BeginScope` properties with a bounded lifetime. Dispose scopes even on failure and cancellation. Keep command details for completion in the request scope. Do not place participant IDs, invitation codes, bodies, payloads or arbitrary header values in scopes. Outbox attempts use independent activities. A durable link to the original HTTP trace requires the separate [tracing work](tracing.md).

### When to introduce X-Correlation-ID

Phase 3 ignores `X-Correlation-ID`. Use W3C `traceparent` for trace propagation and the local request ID for an individual attempt. Revisit the header during the design of the first gateway or partner integration that requires a shared support reference and cannot propagate W3C context, or when support needs one public reference across multiple independent traces. Adding a collector or another service alone does not trigger this change.

Before adoption, document the issuing authority, trust boundary, propagation destinations, response behavior and retention. Accept a single nonempty UUID only from an authenticated trusted gateway. Generate a fresh value at the boundary for untrusted, missing, duplicate or malformed input if the contract requires a reference. Never echo raw input. Keep the external reference separate from trace identity, authorization and idempotency. Test spoofing, concurrent isolation, retries and log redaction before enabling forwarding.

## Exception ownership

Unexpected HTTP failures produce one `RequestFailed` diagnostic event. The HTTP completion event uses the same `requestId` and records the status, duration and outcome. Count failures using completion events when HTTP request logging is enabled. The diagnostic event continues to work when completion logging is disabled.

Before the response starts, the API returns HTTP 500 with a generic problem document, the public code `internal_error` and a server-generated request ID. After the response starts, the API aborts the stream and keeps the status already sent. Confirmed request cancellation or host shutdown cancellation does not produce a server error diagnostic. An internal timeout uses the diagnostic code `operation_timeout`. Expected business rejections retain their status and response shape. Some validation and conflict descriptions use fixed public wording.

The logging sink sanitizes events before handing them off to the output sink. Keep this boundary in front of any future output. It removes raw exception objects, rendered messages, payloads and arbitrary scope properties. Store controlled diagnostics for Outbox retries and invalid payloads using `operation_timeout` and `outbox_payload_invalid`. Older `LastError` values may contain exception text. Treat them as sensitive and keep them out of support exports.

## Example event

This is a logical event after normalization. Compact JSON, Seq and OTLP may encode built-in fields differently. Keep custom field names in lower camel case. Use a stable `eventName` separate from the numeric logging event ID. Reserve `outboxMessageId` for the durable message identifier.

```json
{
  "timestamp": "2026-12-12T18:42:15.123Z",
  "level": "Information",
  "service": "braintab-categories-api",
  "environment": "Production",
  "version": "1.2.0",
  "eventName": "RoundExpired",
  "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
  "spanId": "00f067aa0ba902b7",
  "roomId": "room-123",
  "roundId": "round-456",
  "durationMs": 43,
  "expirationDelayMs": 125,
  "outcome": "Success"
}
```

Use UTC timestamps and stable units. Map service, environment and version to the [resource attributes](architecture.md) in OTLP. Include trace and span IDs when available. Add internal room, round, command and event IDs only where needed. Validate client-supplied identifiers before using them. Record route templates, status codes and bounded reason codes.

## Proposed event vocabulary

| Area | Events |
|---|---|
| Session | `SessionCreated`, `SessionRenewed`, `SessionExpired` |
| Room | `RoomCreated`, `PlayerJoined`, `PlayerLeft`, `RoomClosed` |
| Game | `GameStarted`, `GameCompleted`, `GameAbandoned` |
| Round | `RoundStarted`, `RoundExpired`, `RoundTransitionDelayed` |
| Answers | `AnswersSubmitted`, `AnswerSubmissionRejected` |
| Review | `ReviewStarted`, `VotingCompleted`, `ReviewCompleted` |
| Scoring | `ScoresCalculated`, `ResultsFinalized` |
| SignalR | `ConnectionOpened`, `ConnectionClosed`, `SubscriptionFailed`, `BroadcastCompleted`, `BroadcastFailed` |
| Outbox | `OutboxMessageDispatched`, `OutboxDispatchFailed`, `OutboxRetryScheduled`, `OutboxMessageInvalidated` |
| Workers | `WorkerStarted`, `WorkerStopped`, `RoundExpirationFailed` |
| Host | `HostStarted`, `HostStopped`, `StartupFailed`, `MigrationCompleted`, `MigrationFailed`, `HttpRequestCompleted` |

Add each event with its real implementation. Mark simulated interactions explicitly and exclude them from production totals. Never count an attempted transaction as a successful transition.

## Committed operations and background work

Count a command only after its receipt transaction commits. `CommandCommitted` reports a new receipt, not necessarily a state change. `GameStarted` replaces that generic event for a committed start. Only the transaction owner emits the start event. A matching receipt produces `CommandReplayed` instead. A conflict or rollback produces no new success. A diagnostic stream is not an audit ledger.

The dispatcher reports `OutboxMessageDispatched` (ageMs and durationMs), `OutboxRetryScheduled` (nextAttemptAt) or `OutboxMessageInvalidated` after persistence. `OutboxDispatchFailed` identifies poll, publish or commit failures. Count delivery attempts by message ID and attempt number, never by payload. A successful dispatch does not prove that a client received the event.

`RoundTransitionCommitted` carries transitionDelayMs from the applicable round, review or early completion deadline to the completed transaction. Idle polls produce no business events.

## Privacy checks

Exclude cookies, session identifiers and tokens, authorization headers, invitation codes, nicknames, answers, passwords, connection strings, SQL parameters, raw paths, query strings, payloads and screen recordings. Apply the same rules to exception messages, span tags, baggage, frontend reports and automatic instrumentation. Prefer safe exception types and error codes over unrestricted exception text.

Test with distinctive synthetic secrets in requests, SQL failures and exceptions. Inspect captured console output, exported logs, metrics and spans, including framework events. Fail the test if any marker survives. Never use high-cardinality identifiers as metric dimensions or indexed log labels.
