# Frontend localization and monitoring

This proposal extends the [frontend delivery plan](28-frontend-implementation.md). Use the integrated round and submission flow from [PR #28](https://github.com/nvitomirov/BrainTab.Categories/pull/28) as the baseline. Ship the catalog and local diagnostics before voting. Translation work and central reporting can proceed independently.

## FE-05A Localization

Initialize i18next and react-i18next once in `src/i18n/index.ts` under the Web project. Bundle local JSON files from `src/i18n/locales/sr-Latn/` and `src/i18n/locales/en/`. Derive key types from the Serbian Latin resources in `resources.ts`. Use `common`, `errors`, `profile`, `lobby`, `game`, `review` and `results` namespaces. Set the document language and title to match the resolved locale.

1. Record passing tests for existing profile, invitation, lobby and round behavior. Inventory messages in HTTP helpers, hooks, schemas and components, including placeholders, accessible names, status announcements and image descriptions.
2. Return structured failures from the API client. Prefer stable server codes. Until available, classify by operation, HTTP status and transport or schema failure. Never match server prose. An initial profile 401 opens identification. A protected action returning 401 during play triggers session recovery.
3. Store the error code and safe parameters in state. Resolve the key at render time so a language change also updates visible errors. Use a generic localized fallback for unknown codes. Never display raw server details.
4. Migrate screens incrementally. Translate whole sentences with named parameters and plural forms. Format display values with Intl. Preserve protocol values, player input, category identifiers and server timestamps.

| Condition | Client code | Translation key | Diagnostic event |
|---|---|---|---|
| Session expires during play | `SESSION_EXPIRED` | `errors:sessionExpired` | `session.expired` |
| Save fails offline | `NETWORK_ERROR` | `errors:saveUnavailable` | `round.answer_save_failed` |
| Invalid response shape | `INVALID_RESPONSE` | `errors:invalidResponse` | `http.invalid_response` |

These are proposed client identifiers. Test missing keys, unknown errors, interpolation and Serbian plural forms with counts 1, 2, 5, 11 and 21. Fail CI on missing default resources. Require new screens to use typed keys.

## FE-05B Client diagnostics

Keep the shared logger, event schema, sanitization, performance observers, React error boundary and reporting adapter in `src/observability/`. Start with a local development sink and a disabled remote adapter. Route production diagnostics through the logger. Keep event names stable in English across locales.

| Owner | Capture | Verification |
|---|---|---|
| React root | Render failures, uncaught errors and unhandled rejections | Show a localized fallback for render failures and deduplicate global reports. |
| HTTP and session | Operation, status class, duration and renewal outcomes | Distinguish expected visitor responses from failed renewal. |
| SignalR | Disconnect, reconnect attempts, resync outcome and recovery duration | Simulate interruption and verify one recovery outcome per cycle. |
| Game features | Lobby load, draft save, submission and vote outcomes | Preserve unsaved edits and distinguish expected rejections from outages. |
| Performance adapter | Load timing, LCP, INP and CLS where supported | Missing browser capabilities leave gameplay unaffected. |

Assign one owner per failure. For a save failure the HTTP layer records duration and the feature emits the failure event. Register global listeners once and remove them on teardown. Test remounts and throwing sinks.

Allow only known event names, severity, build revision, operation, bounded numeric fields, safe codes and approved correlation fields. Exclude answers, names, room codes, cookies, tokens, bodies, full URLs, raw exceptions and arbitrary metadata. Test with sentinel secrets and inspect serialized output.

## FE-09 Central monitoring

Coordinate with [observability phase 7](../../observability/implementation-plan.md) and [tracing guidance](../../observability/tracing.md). Agree on a versioned same-origin API contract and server limits before enabling export. Validate the allowlist again on the server. Keep collector credentials server-side.

- Batch asynchronously with a bounded in-memory queue. Define and test queue capacity, payload size, rate limits and retry budget at their boundaries. Drop excess reports and exclude the reporting endpoint from instrumentation.
- Correlate a failed command using a server-provided trace ID when available. Keep unique IDs out of metric labels. Forward sanitized events through the backend logging and telemetry pipeline.
- Compare synthetic counts with dashboard totals for failed saves, reconnect outcomes and session renewal failures. Inspect latency percentiles by operation and release. Verify a trace lookup and repeat with ingestion unavailable, rate limited and disabled.

## FE-10 Language selection

The [language selector](../../../src/BrainTab.Categories.Web/src/components/LanguageSelector.tsx) is available in the first-visit dialog and next to the profile in the header of all seven screens. While the dialog is open, it contains the only selector. A selection takes effect immediately, even if the player cancels profile creation. The profile API continues to receive only the nickname and avatar.

The [language resolver](../../../src/BrainTab.Categories.Web/src/i18n/language.ts) stores an explicit choice in `localStorage` under `braintab.categories.language`. This preference applies to the current browser and origin. Opening the menu leaves storage unchanged. Selecting a language saves it even if it matches the current suggestion. On startup, use the first available match in this order.

1. A saved language with a registered catalog.
2. Serbian Latin (`sr-Latn`) if the request comes from Serbia.
3. English (`en`) for all other countries and missing, ambiguous or invalid country information.

If storage is blocked, the choice still applies until the page reloads. The menu offers only Serbian Latin and English, using their names from the language resolver and the catalogs registered in [resources.ts](../../../src/BrainTab.Categories.Web/src/i18n/resources.ts). The header button shows the active language's round flag. The menu highlights that language with a mint background and a check mark. Country detection runs in the background.

### FE-25 Country detection

The [country resolver](../../../src/BrainTab.Categories.Api/Deployment/HeaderCountryResolver.cs) reads only the [configured proxy header](../../deployment/render-supabase.md#country-header-for-the-initial-language), which defaults to `CF-IPCountry`. The [ASP.NET Core host](../../../src/BrainTab.Categories.Api/Deployment/DeploymentHosting.cs) suggests Serbian (`sr-Latn`) for a single `RS` value, ignoring case. Missing, repeated, comma-separated, malformed and other values select English (`en`). The country is a display hint only. Language selection requires no IP storage or external lookup.

The host sets `lang` and `data-default-language` on the [HTML root](../../../src/BrainTab.Categories.Web/index.html) without exposing the country. A manual choice in `localStorage` takes precedence. The interface updates `lang` while preserving the original suggestion in `data-default-language`. Standalone Vite and static hosting default to English.

After deployment, send GET and HEAD requests to `/`, `/index.html`, `/join/ABC123` and `/room/ABC123` from Serbia and from another country without injecting headers. Check the GET response HTML for `data-default-language="sr-Latn"` and `data-default-language="en"` respectively. Confirm that both methods return `Cache-Control: private, no-cache, no-store` and HEAD returns no body. If requests from Serbia also return English, verify that the proxy overwrites and forwards the selected header to the service.

Update both catalogs when adding an interface message. Preserve named parameters and markup such as `<code>{{code}}</code>` in the invitation. English uses `_one` and `_other` for counts. Serbian also uses `_few`. The [catalog tests](../../../src/BrainTab.Categories.Web/src/i18n/localization.test.ts) check the English resources directly so fallback text cannot hide missing translations. The [screen tests](../../../src/BrainTab.Categories.Web/src/design/DesignPreview.test.tsx) exercise all seven screens with the bundled English catalog.

### BE-21 Room language

The [creation form](../../../src/BrainTab.Categories.Web/src/screens/CreateRoomScreen.tsx) initially follows the host's resolved interface language. Selecting either game language explicitly fixes that choice for the form. Changing the game language updates the alphabet badge and built-in labels while preserving selected IDs, order, custom text and any unfinished input. Only the interface preference is stored in the browser.

The host sends `configuration.gameLanguage` with the ordered columns. The server stores it in `rooms.game_language` and returns it in every room snapshot. All members see the same category names and round letter, including after reconnecting or switching the interface language.

### BE-25 Game language catalog

The creation form fetches `GET /api/game-languages` once per visit and offers a retry when the catalog is unavailable. It displays the native language name and counts the individual entries in the supplied alphabet. The lobby reads `configuration.alphabet` and the columns from the room snapshot. Later catalog changes apply only to new rooms. See [adding a game language](../../../src/BrainTab.Categories.Api/README.md#adding-a-game-language) for a database example.

The server owns game language, letters, validation, examples and category rules. Switching the interface language must never change those values or restart a round. Test two players with different locales in one room, switching during an unsaved edit, refresh, fallback, keyboard navigation and long labels on narrow screens.

For each phase, write failing behavior tests first, run the relevant Web suite and production build, and record any unverified integration or visual checks. Add API contract tests for ingestion in FE-09.

### Translation regression checks

The Web test suite runs translationParameters.test.tsx against all preview fixtures in Serbian and English. A test-only i18next postprocessor reports the screen and translation key for missing values, including accessible attributes. User text is never used as a translation template. Keep the static durationTitle separate from duration (roundDurationSec). Check the live settings value and the waiting room at 30, 90 and 300 seconds.
