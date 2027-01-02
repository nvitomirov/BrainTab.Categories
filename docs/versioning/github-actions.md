# GitHub Actions design

[Plan index](README.md) · [Operator procedure](release-process.md)

## Gates and permissions

Keep [PR checks](../../.github/workflows/pr-checks.yml), [frontend CI](../../.github/workflows/frontend-ci.yml) and [reusable verification](../../.github/workflows/verify.yml). Keep automatic Render deploys off. Proposed workflow names below describe future work.

| Workflow | Trigger | Minimum access and result |
| --- | --- | --- |
| `version-check-head.yml` | PR opened, edited, reopened or synchronized | Candidate PR-head status with read-only contents and PR access. |
| `version-check.yml` | Completion of `Version impact on PR head` | Independent read-only audit on the default branch. See [gate onboarding and remaining checks](pr-impact-gate.md). |
| `prepare-release.yml` | Push to main, manual reconciliation | Read full history and tags. Limit branch and PR writes to the release job. Update one `chore/release-…` PR or report no bump. |
| `publish-release.yml` | Merge of an approved release PR into main, manual retry for that SHA | Verify with read-only permissions. Grant contents write only to the publishing job for tags and releases. |
| `deploy-render.yml` | Manual dispatch from main | Read contents. Only the deployment job receives `categories-test` secrets. |
| `rollback-render.yml` | Manual dispatch from main | Same environment and deployment lock. Select a verified compatible older pair and skip migrations. |

Use pinned action SHAs and a trusted workflow definition from main. Treat titles and dispatch inputs as untrusted data and pass them as data to validation scripts. Never execute PR code with a write token. Restrict tag changes with repository rules where available.

Evaluate [Release Please](https://github.com/googleapis/release-please) for changelog and release PR management. First demonstrate independent FE and BE bumps with one product tag, the initial version, mixed impacts and no component releases. If the tool cannot represent those rules, use a small tested Node script and GitHub CLI for the single manifest and PR. Choose one owner for tagging. Do not let two publishers race.

Validate [workflow triggering behavior](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow) in a test branch. Do not depend on a bot-generated tag push starting another workflow. Call verification directly with `workflow_call`. If automated PRs cannot receive the required checks with the default token, use a scoped GitHub App installation token for PR creation or explicit dispatch with equivalent checks. Do not waive required checks.

## Calculation and publication

1. Fetch full history and tags. Pick the highest valid stable product tag reachable from main that has a matching release record. Detect an orphan tag or incomplete publication and reconcile it before calculating another release.
2. Classify the commits after that tag with the [impact rules](versioning-strategy.md). Compare against versions **at the tag**. Validate the proposed manifest, lockfile and changelog in CI. Routine feature PRs leave release numbers alone.
3. Serialize release updates. Refresh the candidate when main changes. Recompute on the merged tree excluding the release commit's generated metadata. Validate the exact approved diff and checks again before writing the tag.
4. Tag the verified SHA explicitly. A tag at another SHA is a hard failure. A tag already at the same SHA allows a retry to create the missing release. A matching complete release is a successful no-op. Never force-push a tag.
5. Record all three versions, SHA, migration inventory and verification run link in the GitHub Release. Do not attach database backups to a release.

## One Docker image

Read version files from the exact checkout in both build stages. Update [Docker build context rules](../../docker/render/Dockerfile.dockerignore) and [COPY steps](../../docker/render/Dockerfile) so the manifest, backend version and proposed `Directory.Build.props` are available before restore and publish. Render builds from Git independently of the Actions runner. Values computed only on that runner cannot reach Render's build.

- MSBuild reads `src/VERSION.backend` for the four .NET projects. For BE `0.1.1` use `Version=0.1.1`, assembly and file versions `0.1.1.0` and informational version `0.1.1+sha.<short-sha>`. Prevent duplicate SDK revision suffixes.
- Vite reads the package version and exposes `VITE_APP_VERSION`, `VITE_RELEASE_VERSION` and the existing `VITE_BUILD_REVISION`. Display the FE and product versions in an About view. Bundle only public values.
- Read the product and paired FE versions from the built manifest in the API. Preserve existing fields in both health responses. Add `releaseVersion`, `backendVersion` and `frontendVersion` alongside the full `revision`. Log service-specific `serviceVersion` plus release and revision. Avoid exposing credentials or private configuration.
- Preserve `RENDER_GIT_COMMIT` for hosted builds and `BUILD_REVISION` for CI. Untagged builds must identify themselves as development builds with their own SHA. Use a separate publication record to distinguish releases because Docker cannot assume Git tags are present in its context.

## Deployment controls

Extend [deploy-render.yml](../../.github/workflows/deploy-render.yml) with a stable product tag input. Retain full SHA for explicit test builds and existing database bootstrap mode. Reject conflicting inputs. For release deployment require a published tag, resolve it to a commit, check ancestry on main, validate the manifest at that SHA and pass that same SHA to every checkout, build, migration and hook. Reject tags containing extra syntax.

Keep `categories-test-deployment` concurrency across deployment and recovery. Do not cancel in-flight migrations. Recheck the target after acquiring the lock. Verify before accessing secrets. Follow the [database gates](database-compatibility.md), then invoke the [Render hook](../../scripts/deploy-render.mjs) once. Wait for the expected SHA and all three versions. Fetch the real JS bundle and compare its embedded FE identity. Run the [hosted game test](../../scripts/smoke-render.mjs) over HTTPS and SignalR. Fail on mismatch, timeout or unsuccessful smoke checks.

Render rebuilds the same source revision. This verifies source identity, not byte-for-byte image equality. Record the Render deploy ID when available, workflow URL, previous and target pairs, UTC times, backup artifact ID and final status in the run summary. On an ambiguous hook timeout inspect Render before retrying.
