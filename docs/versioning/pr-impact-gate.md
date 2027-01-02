# PR version impact validation

The metadata-only validator checks the current PR title and body, complete
paginated file list (including both sides of renames), and the four canonical
version inputs obtained as data from exact base/head Git commit trees. It
does not execute a file, install a dependency, or build the PR checkout.
Missing metadata, inaccessible fork objects, oversized/truncated inventory,
unsafe canonical paths (including symlinks), invalid version values and a
changed head, base or title/body during validation cause rejection. The
trusted GitHub reader is fixed to the GitHub API origin; it does not follow
redirects, print titles/bodies or use them as shell fragments.

## Declaration rules

- Conventional `feat` infers minor, `fix` and `perf` infer patch for a
  single matching runtime component. A `!` marker or `BREAKING CHANGE:`
  footer requires a breaking component. Contradictory explicit trailers fail.
- Mixed FE/BE paths, shared configuration, runtime title/scope mismatches
  and ambiguous changes require both `Backend-Impact` and
  `Frontend-Impact` values. Test-only/doc paths can be none. Runtime
  `none` requires an explicit nonempty component-specific explanation
  (`Backend-Impact-Reason:` or `Frontend-Impact-Reason:`).
- Runtime packaging-only Dockerfile changes require `Product-Impact: patch`
  and component none. This is distinct from local Compose, CI, tests and
  other non-shipped tooling changes. Package dependency changes are allowed
  if root component versions remain consistent; ordinary PRs may not change
  the canonical release/BE version files or any version value.
- Release exceptions are disabled: the trusted base policy must be empty;
  even a fixture that supplies plausible same-repository bot identity, title,
  branch and version metadata is rejected. A policy checked into a base tree
  cannot pin its own Git commit hash (that creates a self-referential hash);
  it cannot preauthorize a future descendant SHA either. BE-31 must establish
  a separately reviewed, non-circular trusted candidate source before any
  release exemption is enabled. Validate the exact candidate's identity,
  verified version calculation, changed path set and structured canonical
  version-only changes, not arbitrary dependency changes. A bot-like string,
  branch name, label or title alone never authorizes a version change.

## Two read-only checks and onboarding

The [PR-head check](../../.github/workflows/version-check-head.yml) runs on
`pull_request` for open, edit (including title or body only), reopen and
synchronize events targeting `main`. It checks out the base SHA and can
supply a check associated with the PR head or test merge.

GitHub [restricts `pull_request_target` by default in affected public repositories](https://github.blog/changelog/2026-12-02-github-actions-will-block-pull-request-target-by-default-in-affected-public-repo/).
The old audit reported `startup_failure` with
[zero jobs](https://github.com/nvitomirov/BrainTab.Categories/actions/runs/52338429219).
Check Actions policy insights for the exact policy decision. This audit
requires only read access to repository contents and pull requests.

The [independent audit](../../.github/workflows/version-check.yml) now
uses [`workflow_run`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run)
on completion of **Version impact on PR head**, regardless of its verdict.
GitHub runs the workflow from the default branch. The audit checks out that
exact SHA, disables credential persistence and package caching, and consumes
no PR code, artifacts or secrets. Both workflows give the validator a
read-only token. The audit verifies the source workflow name, path, event
and repository. It resolves a single open PR to `main` by head owner and
branch, then checks both repository identities, the branch and both SHAs.
This lookup also covers a fork run with no linked PR in the event. Any
provided link must agree. Missing, ambiguous or stale matches fail closed.
The validator rereads live metadata before returning its own verdict.

The audit starts only after this workflow definition reaches the default
branch. Until then the old trigger can still fail at startup. Onboarding
requires a fresh PR event after merge. Verify that the PR-head run finishes
and the resulting audit has a real job on the default branch. If `main` or
the PR has advanced, trigger a fresh check against the current revisions.
A missing or renamed upstream workflow can prevent the audit from starting.
The audit is associated with the default branch and cannot serve as the
required PR-head check. The PR-head workflow definition itself can
be proposed for change in a PR; a plain status name cannot establish that
its implementation is protected. The owner must protect the gate/workflow
definition with the applicable repository rules and review policy (or an
organization-level required workflow where available) before treating it as
an enforcement boundary. A real repository permission/branch-rule change
has intentionally not been made. On the one-time introduction PR, the
PR-head workflow reports **NOT ENFORCED** if its protected base does not
yet contain the validator. Do not select that bootstrap success as a
required enforcing check. The separate fixtures workflow tests the proposed
code in read-only unprivileged PR CI, not the protected gate.

After the owner approves and merges this implementation, use an isolated test
repository or explicitly approved test branch/PR to:

1. Verify both checks execute for an opened PR against a base that contains the
   validated implementation. Confirm the PR-head run is associated with the
   actual PR head/test-merge commit in the merge box.
2. Edit only the title/body to a malformed declaration, then restore it.
   Observe a new failed check, blocked merge once the owner configures the
   required branch rule, then a new successful check. Do not claim activation
   from a fixture or bootstrap run. Wait for the latest metadata run after
   an edit; a previous result on the same commit is not evidence of a
   subsequent title/body.
3. Verify a real fork PR has no repository/environment secrets and the
   effective token cannot write. Verify the trusted audit never executes fork
   code. Use only harmless PR metadata and synthetic files; do not print or
   attempt to obtain secrets, or attempt an unauthorized write to prove
   permissions. Inspect the granted permissions in the job log.
4. Require the appropriate verified PR-head check / protected workflow under
   the chosen repository rules. Recheck a malformed test PR is blocked.
   Treat an unreported or bootstrap-only check as not enforced. Do not merge
   an actual product PR to test failure.

The explicit owner rule/fork proof remains outstanding; no new enforcement,
real bot source, release number, tag, deployment or release is authorized by
this change. See GitHub's [required-check troubleshooting](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)
and [workflow security guidance](https://docs.github.com/en/actions/reference/security/secure-use).
