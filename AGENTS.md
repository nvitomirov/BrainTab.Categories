# Repository instructions

## Documentation

- Write all documentation in English, including Markdown prose, headings, tables, diagrams, captions, and documentation file and directory names.
- When changing existing documentation, keep links and references valid and translate any affected non-English text.
- Preserve technical identifiers, code, proper names, and explicitly specified game content when translation would change their meaning.

## Trello backlog

- When the user requests work with a distinct goal, search the entire `BrainTab.Categories` Trello board once for matching work before starting the task. This applies to documentation and maintenance as well as new tasks in the same conversation.
- Do not read the board for questions, clarifications, or plan approval. When continuing the same task, use the known card without searching again.
- Reuse a matching card even if it has moved out of `Backlog`. If none exists, create one in `Backlog` before implementation.
- Write card titles, section headings, and descriptions in Serbian using the Latin alphabet. Keep technical identifiers unchanged. Repository documentation remains in English.
- Use `BE-XX — <action and outcome>` or `FE-XX — <action and outcome>`. Find the next unused number in the relevant sequence across the board, including archived cards. Number BE and FE independently, with at least two digits.
- Apply `BackEnd` or `FrontEnd` according to scope. For shared work, use one card with the primary area's prefix and both labels. Add `BUG` for defects.
- Include the following sections in this order. Use one proposed priority and write concrete, testable acceptance criteria.

| Card field | Required content |
| --- | --- |
| **Proposed priority** | One of `P0`, `P1` or `P2` |
| **Problem** | Describe the problem and its impact. |
| **Acceptance criteria** | List expected behavior, edge cases and the tests or checks that demonstrate completion. |
| **Documentation and implementation** | Link relevant documentation, source files and the PR when available. |

- Leave the card in its current list during research and planning. When implementation starts after plan approval, move the matching Trello card to `Doing` before the first file change, including writing a test. If the card is already in `Doing`, leave it there.
- When implementation is complete, push the task branch and open a PR targeting `main`. If the task already has an open PR, update the existing PR instead of creating a duplicate.
- Move the matching card to `Code Review` only after confirming that the PR is open and all applicable tests have passed for its latest commit. Keep the card in `Doing` while tests are pending or if any test fails, is canceled, or cannot be verified. Recheck the results after each new commit. If the card is already in `Code Review`, skip the move.
- After confirming that the PR completing the task has been merged, add or update its link under **Documentation and implementation** using the PR number as the link text (e.g. `PR #123`). Avoid duplicate links. Move the matching Trello card to `Done`. Do not move the card to `Done` if the PR is still open or was closed without merging.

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
- For approved tasks, the agent has standing permission to push only the task branch and to open or update its PR.
- Do not commit or push directly to `main` or merge into `main` without an explicit user instruction.
- Do not use a browser, including browser automation.
- Do not use computer-control tools to interact with the user's desktop, windows, applications, keyboard, or mouse.
