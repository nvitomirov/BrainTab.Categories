# 28. Frontend implementation plan

The first playable milestone is a shared lobby. Two participants create separate profiles, enter the same room, see the same membership, and retain their places after a refresh. The next milestones add live updates, timed entry, review, results, and recovery.

This plan expands the [prototype development phases](23-development-phases.md) for `src/BrainTab.Categories.Web`. The [MVP rules](21-rules-and-scope.md) define the intended game behavior.

## Starting point

The [React project](../../../src/BrainTab.Categories.Web/README.md) targets the session API in `064141f`. The room integration notes also cover the separate backend work reviewed at `4fe0863` on `feature/room-management`. Verify that the integration checkout includes that work before testing persisted lobbies.

| Area | Retained implementation | Work remaining |
|---|---|---|
| Design | All seven React layouts, CSS, typography, local logo and five avatars, countdown display | Check responsive layouts and keyboard use. |
| Profile | Cookie-based profile creation and restoration, loading and retry states, read-only existing profile | Handle renewal and expiry during a game. |
| Create and join | Room settings, category selection, code input, and invitation prefill | Replace availability notices with commands and validation feedback. |
| Lobby, entry, review, results | Development previews with controlled data | Bind each screen to server data and remove demo actions and calculations. |
| Verification | Screen rendering, local assets, profile requests and session tests | Add behavioral tests for integrated gameplay. |

The original Node game server and WebSocket client are excluded. The imported `gameTypes.ts` still defines their messages. Remove these types as the screen models are separated from the API contracts. Development previews must remain isolated from live sessions and production builds.

## Application structure

React, TypeScript, Vite, Tailwind CSS, Vitest, and Testing Library are already in place. The additional libraries below are proposals to introduce as each feature needs them. See the [React component diagram](../02-components/03-react-components.md).

| Location under `src/` | Responsibility | Proposed tools |
|---|---|---|
| `app/` | Routing, providers, session checks, phase selection | React Router |
| `api/`, `contracts/` | HTTP requests, response validation, errors, mapping to screen data | Fetch, Zod |
| `features/session/`, `features/lobby/`, `features/round/`, `features/review/`, `features/results/` | Player actions, form state, server queries, local drafts | TanStack Query, React Hook Form, Zustand where shared local state is needed |
| `realtime/` | Room subscription, reconnect, refresh after notifications | SignalR JavaScript client |
| `screens/`, `components/`, `assets/` | Layouts, reusable controls, accessible feedback, images | React and Tailwind CSS |
| `design/` | Preview fixtures and render checks | Vitest and Testing Library |

Keep one cached copy of each personalized server snapshot. Keep unsaved edits and connection status separately. The server owns phase changes, permissions, deadlines, vote eligibility, scoring, and readiness. Screen components receive display data and callbacks.

## API dependencies

The table records the historical baseline. For the current [HTTP contract](../../../src/BrainTab.Categories.Api/README.md#rooms), use the same personalized room read on entry and after reconnecting.

| Capability | Status at the baseline | Consequence for the client |
|---|---|---|
| Profile and renewal | Persisted | Use the session cookie for all calls. Renewal returns a participant and expiry. |
| Create, join, read room | Fixtures in `064141f`, persisted in `4fe0863` | Create and join wrap the snapshot in a command response. GET returns the snapshot directly. |
| Active game and recovery | Room GET can return `inGame` with a null round. Start, answer save, resync, and leave use fixtures. | A complete round snapshot and persisted commands are required for live entry and recovery. |
| Review | Current review and vote submission use real handlers | Use `answerId`, `columnId`, and `canVote`. Confirm how to restore a previous vote and display missing author names. |
| Results and continuation | Fixtures | Confirm the final score breakdown, readiness and next-round contracts before integration. |
| SignalR | Group subscription and unsubscription only | Authorized subscriptions and published change notifications are required for live updates. |

The profile's `playerId` identifies a participant. In the [room snapshot](../../../src/BrainTab.Categories.Api/Contracts/RoomSnapshot.cs) returned by the persisted room endpoints, `currentPlayerId`, `hostPlayerId`, and member `playerId` values identify room memberships. Compare IDs within the same scope. Use stable column IDs for commands and labels for display.

## Delivery phases

Each phase includes a suggested branch and an acceptance check. FE-01 and FE-02 establish the foundation. FE-03 requires the persisted lobby endpoints. Track leave, live updates, and game commands against their respective backend dependencies.

### FE-01 — Consolidate the imported screens

Branch `feature/frontend-foundation`. Establish a passing characterization baseline. Extract shared controls where duplicated, separate view models from transport types, and remove unused demo messages. Keep all seven previews usable with local fixtures. Verify the logo and avatars are included in the production build.

**Check** — Each preview renders the expected controls and sample content without API calls. The test suite, type check, and production build pass.

### FE-02 — HTTP, navigation, and session lifecycle

Branch `feature/frontend-session`. Centralize cookie handling, response validation, and user-facing errors. Extend the existing session hook with `POST /api/session/renew`. Treat an initial 401 as a new visitor. On expiry during play, stop protected actions and recover the intended route after identification. Keep temporary service failures retryable.

| Route | Behavior |
|---|---|
| `/` | Restore or create a profile. |
| `/create` | Edit room settings. |
| `/join` | Enter a room code. |
| `/join/:code` | Preserve the invitation through profile creation. |
| `/room/:code` | Load a personalized snapshot and select the screen by phase. |

**Check** — Refresh retains the same participant. A new visitor keeps the invitation code. Renewal, expiry, invalid responses, and a temporary outage each produce the expected state.

### FE-03 — Room management

Branch `feature/frontend-room-management`. Connect creation, join, and room reads. Map capacity, duration, and ordered column IDs and names. Use the returned invitation path, show members and host controls, and support copying the invitation. Handle invalid settings, missing rooms, full rooms, and games in progress. Enable leave when the backend persists departure.

**Check** — Two independent sessions can [enter the same lobby](../05-sequences/12-create-and-join.md). After a fresh read, both see the same configuration and members, with the correct personalized controls. Refresh preserves membership. Verify departure separately once supported.

### FE-04 — Live updates and synchronization

Branch `feature/frontend-realtime`. Configure the development proxy for `/hubs/game`. Subscribe after membership is confirmed and unsubscribe on departure. Use public change notifications to refresh the personalized HTTP snapshot. Rejoin the group and reload state after reconnect. Ignore stale responses and events for a previous room. Keep private draft text out of shared events.

**Check** — The host sees a new member without refreshing. A missed event, duplicate notification, or delayed response cannot roll the room back to an older version.

### FE-05 — Timed answer entry

Branch `feature/frontend-round-entry`. Enable start for an eligible host. Display the server letter and deadline, correcting for clock skew using an agreed server time source. Replace the imported global save indicator with per-cell state keyed by room, round, and column. Debounce typing, serialize writes per cell, and track local revisions. A late acknowledgement may confirm only the revision it represents. Offer early submission only if the server supports it.

| Event | Expected behavior |
|---|---|
| Player edits a saved answer | Mark it dirty and schedule a save. |
| Player edits during a write | Keep the latest edit pending until its own acknowledgement arrives. |
| Save fails or the connection drops | Preserve the edit and show its unsaved status. Reconcile before retrying. |
| Countdown reaches zero | Lock entry and pause writes. Keep the matching draft until the server confirms submission or a phase change. |
| The local clock moves back after expiry | Keep entry locked and preserve saved answers and pending edits until a GET started after expiry confirms time remains. Retry a failed check before resuming writes. |

**Room clock** — [FE-06](https://trello.com/c/G14tuL5h) uses the HTTP `Date` header on room reads and round starts. The [clock helper](../../../src/BrainTab.Categories.Web/src/shared/serverClock.ts) adds half a second for header precision and half the round-trip time. A difference within one second resets the correction to zero. A missing or invalid date or a round trip of at least three seconds preserves the last reliable correction for that room. Without a sample the client uses local time.

Entry, review, command checks, refresh scheduling and player return countdowns use this estimate. The client timestamps samples with `performance.now()` when the headers arrive. A delayed round-start response cannot replace a newer measurement or a personalized room read of the same version.

On wake, the client checks elapsed time on both the device and monotonic clocks. If the device clock moved behind the last check or either clock indicates at least 15 seconds elapsed, the client renews the session and resumes SignalR. It then reads the room again before unlocking commands. The server decides which phase and category are active. Leaving the room, losing membership or replacing the tab still clears private drafts.

**Check** — With a controlled clock, exercise fast typing, out-of-order responses, disconnection, and expiry. A saved label always refers to the current edit. Two players can read only their own drafts.

### FE-05A — Prepare localization

Branch `feature/frontend-i18n` (P0). After integrating FE-05, migrate existing screens to the [Serbian catalog and error mapping](frontend-localization-and-monitoring.md#fe-05a-localization). Apply the same rules to review and results. Keep the MVP in Serbian Latin.

**Check** — All screens and accessible labels resolve their keys. Session expiry and validation messages retain their meaning.

### FE-05B — Capture client failures

Branch `feature/frontend-observability` (P0). Add [local error handling and measurements](frontend-localization-and-monitoring.md#fe-05b-client-diagnostics) before FE-06. Remote collection is optional for gameplay.

**Check** — A failed save produces one sanitized event and a localized retry action. A broken reporter cannot interrupt play.

### FE-06 — Review and voting

Branch `feature/frontend-review`. Load the active category and render the server deadline. Respect `canVote` for each answer. Keep abstention distinct from acceptance. Submit the decision for the active column and answer, and reconcile rejected or late requests. Remove the demo host action that advances voting. Follow server phase transitions.

**Check** — A player can vote only on eligible answers. A late response from a previous category cannot update the current category. Verify the [entry and review sequence](../05-sequences/13-play-and-review.md).

### FE-07 — Results and continuation

Branch `feature/frontend-results`. Display server-provided points, reasons, examples, totals, and ranks, including ties. Show only vote counts supported by the response. Subtracting rejections from eligible voters would count abstentions as acceptances. Submit readiness, display outstanding confirmations, and enter the next round when the server announces it.

**Check** — A multi-round scenario displays 0, 5, and 10 point cells, a tie, and a missing example correctly. Repeated confirmations lead to one [next round](../05-sequences/14-scoring-and-continuation.md).

### FE-08 — Recovery and release checks

Branch `feature/frontend-recovery`. Exercise two tabs, interrupted saves, lost responses, server restarts, host departure, and expired sessions. Reuse a command ID for retries only where the server guarantees deduplication. Otherwise, reconcile state before repeating an operation. Add frontend checks to CI and record accessibility, mobile, and desktop verification separately.

**Check** — Follow the [reconnection](../05-sequences/15-disconnect-and-reconnect.md) and [command retry](../05-sequences/16-command-retry.md) scenarios. Confirm that recovery preserves acknowledged answers and prevents duplicate actions. Record any outstanding visual checks before the [staging smoke test](25-smoke-test.md).

### FE-09 — Centralize monitoring

Branch `feature/frontend-monitoring` (P1). Connect FE-05B to [validated telemetry ingestion](frontend-localization-and-monitoring.md#fe-09-central-monitoring) once the API and monitoring stack are available.

**Check** — Trace a synthetic failure from the client to the dashboard and verify bounded reporting during an outage.

### FE-10 — Offer additional interface languages

Branch `feature/frontend-localization` (post-MVP). Build the [language selector and persistence](frontend-localization-and-monitoring.md#fe-10-language-selection) on FE-05A independently of FE-09.

**Check** — Switching language during a round preserves drafts, deadlines and game rules. Reload restores the preference.

## Verification workflow

Follow [repository TDD requirements](../../../AGENTS.md#plan-approval-and-test-driven-development). For each new behavior, run the failing test first, implement the smallest passing change, and rerun the relevant suite before and after refactoring. Cover existing behavior with characterization tests before moving it.

From `src/BrainTab.Categories.Web`, use `npm ci` for a clean installation, `npm test` for component and client tests, and `npm run build` for TypeScript and production bundling. Verify integrated flows against ASP.NET Core and PostgreSQL with independent cookie sessions. Record fixture checks, real API checks, and browser verification separately. The repository restricts agent browser use, so visual checks remain a manual review item.

[← Documentation index](../00-index.md)
