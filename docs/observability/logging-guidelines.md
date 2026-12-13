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

## Privacy checks

Exclude cookies, session identifiers and tokens, authorization headers, invitation codes, nicknames, answers, passwords, connection strings, SQL parameters, raw paths, query strings, payloads and screen recordings. Apply the same rules to exception messages, span tags, baggage, frontend reports and automatic instrumentation. Prefer safe exception types and error codes over unrestricted exception text.

Test with distinctive synthetic secrets in requests, SQL failures and exceptions. Inspect captured console output, exported logs, metrics and spans, including framework events. Fail the test if any marker survives. Never use high-cardinality identifiers as metric dimensions or indexed log labels.
