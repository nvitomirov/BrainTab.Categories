# Version rules and ownership

[Plan index](README.md) · [Release procedure](release-process.md)

## Canonical inputs

| Planned file | Owner and purpose |
| --- | --- |
| `src/VERSION.backend` | One plain SemVer string for API, Application, Domain, Infrastructure, background workers and EF migrations. |
| `src/BrainTab.Categories.Web/package.json` | The existing `version` is authoritative for the browser application. Update both root version fields in `package-lock.json` with it. |
| `release-manifest.json` | Authoritative product version and generated copies of both component versions. Reject drift in CI. |
| `CHANGELOG.md` | Reviewed release history grouped by backend, frontend, operations and compatibility. |

Initial manifest at the repository root:

```json
{
  "release": "0.1.0",
  "backend": "0.1.0",
  "frontend": "0.1.0"
}
```

Use plain version strings in files. Prefix only product Git tags with `v`. Find any pair with `git show v0.1.0:release-manifest.json` after publication. The manifest cannot contain its own commit hash. Store the resolved SHA in the release record and deployment evidence. Do not create separate component tags or duplicate the product version in a root VERSION file.

## What constitutes a change?

Apply [SemVer 2.0.0](https://semver.org/spec/v2.0.0.html) to each component's public contract. For BE this includes API and SignalR messages, session behavior and supported gameplay rules. For FE it includes user-visible features, invitation links, supported browser behavior and persisted client state. The product contract covers the experience of using the two together.

| Change | Before 1.0 | From 1.0 |
| --- | --- | --- |
| Compatible bug, security or performance fix | PATCH | PATCH |
| Backward-compatible capability or deprecation | MINOR | MINOR |
| Incompatible contract | MINOR with a breaking-change note | MAJOR |
| Tests, documentation or internal refactor with no shipped effect | None | None |

These pre-1.0 increments are project conventions. Reset lower fields on an increase. Compare numbers numerically. Apply the highest required increase **once per component** over all changes since the previous product tag. Apply the highest resulting impact to the previous product version once, using the product's own stability rules. Never take the maximum of the two version strings. A runtime packaging fix may increase only the product PATCH. Any exception needs an explanation in the release PR.

| Successive release | BE | FE | Change since previous row |
| --- | --- | --- | --- |
| v0.1.0 | 0.1.0 | 0.1.0 | First verified pair |
| v0.1.1 | 0.1.0 | 0.1.1 | Fix a mobile layout |
| v0.1.2 | 0.1.1 | 0.1.1 | Fix a server timer |
| v0.2.0 | 0.1.1 | 0.2.0 | Add a frontend-only results filter |
| v0.3.0 | 0.2.0 | 0.2.1 | Add an optional API field and fix a label |
| v0.3.1 | 0.2.0 | 0.2.1 | Correct runtime certificate packaging |

## Classifying pull requests

Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) titles and squash functional PRs with their validated titles. Examples include `feat(fe): filter round results`, `fix(be): restore a session` and `feat(be)!: replace the vote payload`. Recognize both `!` and a `BREAKING CHANGE:` footer. Preserve footers in the final commit.

- Map `src/BrainTab.Categories.Web/**` to FE and the four .NET project trees to BE. Include lockfiles and migrations in review.
- Use `feat` for MINOR and `fix` or `perf` for PATCH. Review `build`, `ci`, `chore`, `refactor`, `docs` and `test` for actual shipped effects. A filename alone cannot establish impact.
- For mixed changes, shared build files or mismatched scopes, require reviewed trailers in the squash body, for example `Backend-Impact: minor` and `Frontend-Impact: patch`. Accept `none`, `patch`, `minor`, `breaking`. Explain any `none` on changed runtime files. Require `Product-Impact: patch` for packaging-only fixes.
- A missing or ambiguous classification blocks preparation. Resolve it with a reviewed override keyed by commit SHA in the release PR. Do not silently omit commits. Ignore generated release bookkeeping. Review reverts against the last published behavior.

## Stability

Moving a component or the product to 1.0.0 is an explicit decision. For product 1.0 require stable gameplay, versioned contracts, tested reconnect and draft recovery, mobile and desktop coverage, a rehearsed restore and rollback, agreed performance targets and no critical open defects. Record the supported component versions and upgrade policy. Later prereleases may use `v0.4.0-alpha.1`, `v0.4.0-beta.1` and `v0.4.0-rc.1`. Keep them out of stable baseline discovery. Initially reject prerelease publication until its tests and promotion rules are implemented.
