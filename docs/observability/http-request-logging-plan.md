# Phase 2 — HTTP request logging

**Proposed implementation** on `feature/http-request-logging`, following the Serilog foundation. Allow one engineering day including tests and documentation.

Record one `HttpRequestCompleted` event per eligible request. A start-game conflict should be diagnosable from the operation, final HTTP status, elapsed time and trace context without exposing the invitation code. Preserve existing response contracts and middleware behavior.

## Event contract

Example of a slow request after normalization

```json
{
  "eventName": "HttpRequestCompleted",
  "requestMethod": "POST",
  "routeTemplate": "/api/rooms/{code}/start",
  "statusCode": 409,
  "durationMs": 845.34,
  "outcome": "Conflict",
  "isSlow": true
}
```

Use a stable numeric logging event ID, source category and the existing Compact JSON timestamp, level and trace fields. Preserve the active activity's trace and span IDs when present. Measure elapsed time with `Stopwatch.GetTimestamp()` and `Stopwatch.GetElapsedTime()`. Store milliseconds as a nonnegative number.

| Condition | Outcome | Default level |
|---|---|---|
| 2xx | Success | Information |
| 3xx | Redirected | Information |
| 401, 403 | Unauthorized, Forbidden | Information |
| 404, 409 | NotFound, Conflict | Information |
| 429 | RateLimited | Warning |
| Remaining 4xx | Rejected | Information |
| 5xx or unexpected exception | Failed | Error |
| Confirmed client cancellation | Cancelled | Debug |

For completed requests above the configured threshold, set `isSlow` and raise Information to Warning on the same event. Preserve Error severity. Treat the threshold as a diagnostic for individual requests. Evaluate the [pilot p95 target](service-level-objectives.md) separately. The configured minimum level can suppress Debug events.

## Pipeline and privacy

1. Register a dedicated `HttpRequestLoggingMiddleware` in the [API host](../../src/BrainTab.Categories.Api/Program.cs) after routing and before authentication and authorization. Verify ordering against implicit ASP.NET Core middleware. Limit host edits to registration and necessary ordering changes.
2. Capture the registered `RouteEndpoint.RoutePattern.RawText` immediately after routing. Use `unmatched` for missing templates and a bounded fallback for unknown methods. Never fall back to the request path.
3. Call the remaining pipeline once. Record the final result after endpoint filters have mapped expected errors. Keep any exception response handler inside the logging boundary. Centralized exception diagnostics belong to phase 4.
4. Emit from one completion path, including exceptions and cancellations. Rethrow unhandled exceptions unchanged. If no status was committed and the request aborted or threw, omit the status instead of reporting a default 200. Preserve the actual sent status when streaming has begun. Classify cancellation as client-driven only with evidence from `RequestAborted`.
5. Use typed `ILogger<T>` and source-generated events. Pass only approved fields into the event. Extend the [console formatter](../../src/BrainTab.Categories.Api/Observability/Logging/HostLogging.cs) with typed HTTP fields scoped to the completion event. Avoid a second request logger or duplicate framework completion output.

Exclude actual paths, route values, query strings, headers, cookies, credentials, IP addresses, bodies, player answers and exception text from both the structured event and rendered output. Apply the [logging guidelines](logging-guidelines.md) even in development. A dedicated middleware avoids attaching a raw path before filtering.

## Configuration and coverage

Proposed section under the existing `Logging` configuration

```json
{
  "HttpRequests": {
    "Enabled": true,
    "SlowRequestThresholdMs": 500,
    "LogSuccessfulHealthChecks": false,
    "LogSuccessfulSwaggerRequests": false
  }
}
```

Bind typed options, validate a positive threshold at startup and support environment overrides such as `Logging__HttpRequests__SlowRequestThresholdMs`. Keep privacy rules unconditional. Disabling request events must leave lifecycle logging intact.

Include API requests, unmatched routes and SignalR negotiation. Exclude long-lived SignalR transports from command timing. Suppress successful health and Swagger responses by default, including Swagger JSON. Retain failures. Match recognized probes and documentation endpoints narrowly so unrelated paths cannot bypass logging.

Keep middleware, options, registration extensions, outcome classification and event definitions under `src/BrainTab.Categories.Api/Observability/Logging/`. Add tests to `tests/BrainTab.Categories.ApiTests/`. Leave the Domain project unchanged.

## Test-driven delivery

Follow the [repository TDD rules](../../AGENTS.md#plan-approval-and-test-driven-development). Start with a passing baseline. For each row, demonstrate the expected failure, implement the smallest change and rerun affected tests before and after refactoring.

| Cycle | Acceptance checks |
|---|---|
| Completion | One parseable event for success with method, template, status, duration and event identity |
| Classification | Verify every row in the outcome table, including 400, 409, 429, 500 and 503. Distinguish unmatched 404 from a matched resource lookup |
| Privacy | Generate unique markers at runtime for path, query, authorization, cookie, answer body and exception cases. Inspect captured events and serialized output |
| Filtering | Cover successful and failed probes and Swagger, negotiation, disabled logging, invalid options and threshold boundaries without timing sleeps |
| Faults | Cover client disconnect, internal timeout, exceptions before and after response start, unchanged exception propagation and no duplicate completions |
| Integration | Interleave requests with distinct trace contexts. Verify authentication failures, application filters, lifecycle events and unchanged response contracts |

Run `dotnet test BrainTab.Categories.sln --configuration Release`, check the diff and verify Gitleaks on the proposed merge. Record results in the implementation PR. Defer business correlation, exception details, worker instrumentation, Seq and OTLP to the [remaining logging stages](serilog-implementation-plan.md).
