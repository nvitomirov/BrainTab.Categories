# Local repository instructions

Follow the [plan approval and test-driven development requirements](AGENTS.md#plan-approval-and-test-driven-development) before making repository changes.

## Documentation

- Write all documentation in English, including Markdown prose, headings, tables, diagrams, captions, and documentation file and directory names.
- When changing existing documentation, keep links and references valid and translate any affected non-English text.
- Preserve technical identifiers, code, proper names, and explicitly specified game content when translation would change their meaning.

## Branch naming

- Name branches `<type>/<short-description>` using lowercase English words separated by hyphens.
- Use `feature/` for new functionality, `fix/` for bug fixes, `docs/` for documentation-only changes, and `chore/` for maintenance work.
- Describe the change, not the author or tool. Never use `codex/` or another agent name as a branch prefix.
- Example: `docs/english-documentation`.

## AI agent boundaries

- The agent may create a branch for its work and commit only the changes it makes to that branch.
- The agent may update its branch from `main` and run the project's tests.
- Leave pre-existing uncommitted changes untouched unless the user explicitly asks to work on them.
- Do not commit directly to `main`, push changes, or merge a branch into `main` without an explicit user instruction.
- Do not use a browser, including browser automation.
- Do not use computer-control tools to interact with the user's desktop, windows, applications, keyboard, or mouse.
