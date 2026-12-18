# Repository instructions

## Documentation

- Write all documentation in English, including Markdown prose, headings, tables, diagrams, captions, and documentation file and directory names.
- When changing existing documentation, keep links and references valid and translate any affected non-English text.
- Preserve technical identifiers, code, proper names, and explicitly specified game content when translation would change their meaning.

## Plan approval and test-driven development

- Before editing repository files, present a plan that describes the proposed changes, the affected areas, and how the changes will be tested. Wait for the user's explicit approval before editing. Read-only investigation may be used to prepare the plan.
- Test-driven development (TDD) is mandatory for implementation changes. For new behavior or a bug fix, write the test first and verify that it fails for the expected reason. Then make the smallest change that passes the test and run the relevant test suite before and after refactoring.
- For a refactor that preserves behavior, establish a passing baseline with tests that cover the affected behavior. Add and run any missing characterization tests before changing the implementation.

## Branch naming

- Name branches `<type>/<short-description>` using lowercase English words separated by hyphens.
- Use `feature/` for new functionality, `fix/` for bug fixes, `docs/` for documentation-only changes, and `chore/` for maintenance work.
- Describe the change, not the author or tool. Never use `codex/` or another agent name as a branch prefix.
- Example: `docs/english-documentation`.

## Semantic versioning and pull requests

- Follow the [Categories versioning rules](docs/versioning/versioning-strategy.md). Use Conventional Commits for PR titles and squash commits, for example `fix(be): restore a player session` or `feat(fe): filter round results`. Preserve `!` and `BREAKING CHANGE:` footers.
- Classify backend and frontend impacts independently against the last published product tag. Use `patch` for compatible fixes and performance improvements, `minor` for new capabilities and deprecations, and `breaking` for incompatible contracts. Use `none` for changes with no shipped effect.
- For mixed, shared or ambiguous changes, include reviewed `Backend-Impact:` and `Frontend-Impact:` trailers and explain any `none` on runtime changes. Use `Product-Impact: patch` for packaging-only fixes. Resolve unclear impacts before preparing a release.
- Apply the highest impact once per component and once to the joint product release. Preserve unchanged component versions. A breaking change bumps MINOR before 1.0 and MAJOR thereafter, evaluated separately for each target. Require explicit approval for each promotion to 1.0.0.
- Leave version files unchanged in routine PRs. During release preparation, use the [version commands](docs/versioning/versioning-strategy.md#local-version-commands) to keep the manifest, backend version, frontend package and lockfile aligned. Publish one immutable product tag for the pair and deploy both together in one Docker image.
- When changing version inputs or release tooling, run `node scripts/version.mjs check` and `node --test tests/version.test.mjs` from the repository root.

## Application handler structure

- Place state-changing handlers under `<Feature>/Commands/<Operation>/` and read-only handlers under `<Feature>/Queries/<Operation>/`.
- Keep operation-specific request and result types with their handler. Match namespaces to the folder structure.
- Keep shared helpers such as `Rounds/Reviews/ReviewMembership.cs` outside individual operation folders.

## AI agent boundaries

- The agent may create a branch for its work and commit only the changes it makes to that branch.
- The agent may update its branch from `main` and run the project's tests.
- Leave pre-existing uncommitted changes untouched unless the user explicitly asks to work on them.
- Do not commit directly to `main`, push changes, or merge a branch into `main` without an explicit user instruction.
- Do not use a browser, including browser automation.
- Do not use computer-control tools to interact with the user's desktop, windows, applications, keyboard, or mouse.
