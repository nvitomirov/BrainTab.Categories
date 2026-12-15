# Repository instructions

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

## Application handler structure

- Place state-changing handlers under `<Feature>/Commands/<Operation>/` and read-only handlers under `<Feature>/Queries/<Operation>/`.
- Keep operation-specific request and result types with their handler. Match namespaces to the folder structure.
- Keep shared helpers such as `Rounds/Reviews/ReviewMembership.cs` outside individual operation folders.
