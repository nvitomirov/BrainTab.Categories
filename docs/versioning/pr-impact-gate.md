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

[Version impact](../../.github/workflows/version-check.yml) is the trusted
`pull_request_target` audit. It checks out only the base SHA and runs the
base-owned validator with contents/read and pull-request/read access;
no environment or repository secrets are supplied and no token has a write
scope. Title/body edits trigger it in addition to open/reopen/synchronize.
A separate [PR-head workflow](../../.github/workflows/version-check-head.yml)
uses ordinary `pull_request` so the eventual required status can be
associated with PR head/test-merge context, but checks out the same protected
base code. Group concurrency cancels superseded metadata validations within
each workflow; the final metadata reread rejects a changed input.

The trusted target audit runs in the base context and is **not** proof of a
head-associated required check. The PR-head workflow definition itself can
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
and [secure pull_request_target guidance](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target).
