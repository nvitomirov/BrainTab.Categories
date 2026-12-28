# Phase-two build identity acceptance (BE-09)

Product and frontend versions are public manifest/package values, not evidence that a release was published. The About this build disclosure on the home screen shows both versions, a development or revision-build label and the validated full SHA when available. The labels are localized; no arbitrary environment or private setting values are exposed. Development builds resolve the clean local Git checkout SHA if available; explicit Docker SHA identifies a candidate build without implying a published tag. If no validated revision is available, diagnostics say unknown.

The backend generates one validated informational-version SHA suffix after SDK source-control initialization and uses it only when no configured revision was supplied. Invalid explicit revision remains unknown. Existing liveness/startup/readiness response fields are unchanged. Structured logs retain service identity and revision, adding a bounded release version from the built manifest.

## Acceptance checks

- `node --test tests/build-diagnostics.test.mjs` tests the local/archive identity helper, invalid values and mismatched actual bundle markers. Frontend localized disclosure tests, typecheck, lint and build run in normal CI.
- The dedicated phase-two local job builds from the clean checked-out Git tree without a supplied SHA, verifies the actual JS and JSON against checkout SHA, and runs focused backend revision/logging tests. It also tests an exact no-Git source archive with **no** explicit SHA and requires unknown rather than a fabricated identity.
- The separate phase-two image job builds from an exact source archive (no Git metadata) with the explicit checkout revision, builds a separate stale JS candidate without changing version inputs, then verifies the stale bundle is rejected despite the expected tuple. A disposable PostgreSQL and 512 MiB API container prove actual liveness/startup/readiness, packaged JS marker, JSON tuple, browser-visible product/FE version, and structured release-version/revision logs before and after restart. The image never contacts hosted Render/Supabase.
- The PR checks remain the existing full application and deployment acceptance gates. A successful isolated test is not publication, deployment, or pilot approval.

Initial backend red evidence: dedicated workflow run 52022346420 at PR #125's initial head returned unknown for the untagged local API checkout and omitted the structured releaseVersion property; the clean frontend build and exact JS marker step passed. Completion requires exact-head passing local and archive image evidence and independent review.
