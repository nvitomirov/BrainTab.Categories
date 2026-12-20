# Changelog

## 0.1.0 — Unreleased

This first release pairs backend 0.1.0 with frontend 0.1.0 in one Docker image.

### Backend 0.1.0

- Players can create anonymous profiles, join private rooms by code and recover their sessions. Each player can save private answers until the round closes.
- Answer review advances when all eligible players have voted or the deadline passes. Retrying a vote with the same command ID returns the recorded result. See [PR #54](https://github.com/nvitomirov/BrainTab.Categories/pull/54), [PR #58](https://github.com/nvitomirov/BrainTab.Categories/pull/58) and [PR #59](https://github.com/nvitomirov/BrainTab.Categories/pull/59).
- A unique answer earns 10 points and a duplicate earns 5. Empty and rejected answers earn no points. Players can review the scores and confirm readiness for the next round.

### Frontend 0.1.0

- Players can choose an avatar, follow an invitation and play through all seven screens, from the home screen to round results. See [PR #64](https://github.com/nvitomirov/BrainTab.Categories/pull/64).
- The client retries room updates when it receives an older snapshot than the version announced over SignalR. It also recovers from stalled requests. See [PR #61](https://github.com/nvitomirov/BrainTab.Categories/pull/61) and [the request timeout fix](https://github.com/nvitomirov/BrainTab.Categories/commit/49f881e8df4577d73dec2b0838d566a45fb13139).
- Players can choose English, Serbian Latin or the device language. The browser remembers the choice. Changing the interface language preserves the game letter, category names and player answers. See [PR #66](https://github.com/nvitomirov/BrainTab.Categories/pull/66) and [PR #67](https://github.com/nvitomirov/BrainTab.Categories/pull/67).

### Compatibility and operations

- A single Render service hosts the client, API, SignalR hub and workers. The deployment workflow validates the Supabase target and uploads an encrypted backup before applying migrations. See [PR #65](https://github.com/nvitomirov/BrainTab.Categories/pull/65).
- The candidate uses the same 17 migrations as the existing test deployment. The [release record](docs/versioning/releases/0.1.0.md) lists the migration IDs, compatibility checks and recovery steps.
