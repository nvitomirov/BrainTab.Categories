# BE-31: release candidate dry-run and publisher decision

This implementation is a pure candidate and publication-intent planner against
synthetic metadata. It does not contain a repository client, token, shell/Git
execution, file writer, tag creator, Release API call, PR publisher, workflow
dispatch or deploy. The following operational gates are **not** activated.

## Release Please comparison

Reviewed the upstream [manifest releaser](https://github.com/googleapis/release-please/blob/main/docs/manifest-releaser.md)
and [customization](https://github.com/googleapis/release-please/blob/main/docs/customizing.md)
documentation. The manifest strategy combines component release updates in one
PR, but its normal artifact model uses per-component version/tag tracking.
Removing component prefixes creates a shared tag namespace; independent
components can then collide when they need different next versions. Skipping
a component GitHub Release requires other tagging infrastructure, and
linked-versions intentionally synchronizes groups to the highest version.
Neither is the desired independent BE/FE plus one jointly versioned product
contract without an additional adapter.

An isolated, credential-free prototype installed `release-please@17.13.1`
from the public npm registry with lifecycle scripts disabled; no package was
added to this repository. Package lock SHA512 integrity:
`sha512-D3vsibUdYFpEQb5ya931YTRcVkNURtnB684lr1bjPh2wAXqfDvWY19UDUYZZmfZ29MtjLwBt+gNXh6WjOV+WYQ==`.
Ran the actual library's pure `parseConventionalCommits`,
`DefaultVersioningStrategy({bumpMinorPreMajor:true})` and `Version.parse`
on synthetic commits with manually routed component histories. An empty
component history was kept unchanged by the prototype. No manifest execution,
GitHub read/write, release-pr, or publish command was run. The observations
are a comparison of the version strategy, not a claim that the complete
release-please manifest/publisher was rehearsed.

| Fixture, starting all at 0.1.0 | Release Please raw version strategy (BE / FE / product) | Existing reviewed impact calculator |
| --- | --- | --- |
| FE-only fix | 0.1.0 / 0.1.1 / 0.1.1 | same |
| BE feature + FE fix | 0.2.0 / 0.1.1 / 0.2.0 | same |
| One mixed breaking commit routed to both paths (BE breaking, FE compatible patch) | 0.2.0 / 0.2.0 / 0.2.0 | 0.2.0 / 0.1.1 / 0.2.0 |
| Raw `Release-As: 1.0.0` in a backend fix | 1.0.0 / 0.1.0 / 1.0.0 | Reject ambiguous override; promotion requires separate verified approval |

The raw strategy cannot decide different explicit component impacts for one
mixed commit by path routing alone. Existing calculator already implements the
project's 0.x breaking rules, independent component versions, reviewed reverts,
packaging-only product impact, no shipped effect, and explicit promotion
targets. **Recommend the existing reviewed Node calculator as the sole future
product publisher's calculation mechanism**; avoid a second competing tagger.
Release Please may inform design but is not configured in the project.

## Pure planner contracts

The [planner](../../scripts/release-candidate-plan.mjs) and
[fixture tests](../../tests/release-candidate-plan.test.mjs) take only
structured metadata and return data:

- Select the highest numeric stable annotated product tag reachable from the
  supplied exact main snapshot, with a matching published non-draft GitHub
  Release and version tuple. Missing or conflicting Release/tag records block
  further computation. Recheck the complete baseline in both preparation and
  final publication planning; a concurrent higher published tag or incomplete
  publication makes an earlier proposal stale.
- Calculate candidate versions from reviewed ordered commit SHAs and explicit
  component impacts using `calculate` from `version.mjs`. Preserve commit
  titles, bodies, `!` and `BREAKING CHANGE:` metadata. Reject a raw
  `Release-As:` override. Preserve prior manually recorded notes in the
  single existing release-PR slot. A changed source or candidate digest
  invalidates prior approval. No shipped change yields no release intent.
- Produce structured manifest, backend version, package and lock updates
  exclusively by setting version values; verify every other structured
  package/lock property is unchanged, including dependency versions. Do not
  run `prepare --write` or mutate current files. The immutable digest covers
  schema version, repository identity, exact source SHA, baseline, non-release
  tree digest, reviewed history, candidate version-only files, changelog
  addition, manual notes and migration inventory. Candidate digest is not a
  signature; actual source evidence and approval must come from independent
  trusted infrastructure.
- Keep promotion and publication authority outside that candidate. A
  **fixture** authority input binds a verified reviewer from a separately
  trusted ID list to the repository, exact source SHA and requested promotion
  targets. A later publication authority input binds exact candidate digest,
  repository, source SHA, final merged SHA and promotion targets. It is not
  part of the hashed candidate, avoiding the impossible self-referential base
  hash. These values are test inputs, not real proof of authorization. The
  final state must match the complete version-only files, generated changelog
  addition, allowed changed-path set, non-release tree digest and migration
  inventory, plus required check success at the exact final main SHA.
- Produce **only intent data** for one annotated product tag and one Release
  record containing all three versions, final SHA, ordered migration IDs,
  exact repository verification run and candidate digest. Initial tag creation requires the approved final SHA still be current main.
  A matching exact annotated tag already created at an approved final SHA
  reachable from newer main allows only the missing Release intent;
  matching complete publication yields no-op preserving its original
  verification run. The current main and approved final ancestry must be
  verified even on retries. Conflicting tags, orphan Release, conflicting record,
  or stale baseline stop. Do not overwrite any tag.

The fixture caller supplies the verified ancestors, source and final tree
digest, complete tag/Release inventory, exact reviewed impact history,
open release-PR inventory, structured canonical version files, check records,
and externally verified approval. In the synthetic fixtures these are
deliberate inputs. A future independently reviewed adapter must obtain
authoritative complete GitHub/Git history, compute non-release tree digest
from sorted blob/path/mode identities excluding only the verified release
metadata paths, reject symlinks/truncated inventory/duplicate JSON keys,
validate exact generated changelog addition and structured package/lock
content, independently parse the actual GitHub Release body/notes and compare
its complete canonical content with intended notes and metadata rather than
trusting provided metadata alone, obtain the approval from a protected owner-controlled authority
rather than PR text or bot-like login, and prove effective permissions in
an isolated test repository. Never store credentials or owner approval in
the candidate being hashed.

## Outstanding activation / acceptance

At the time of this work, the real annotated v0.1.0 tag points to
64c26e443daeba9c80210e795734a6f90be224dd, but the GitHub Release-by-tag
lookup returned 404. The planner must block next-release calculation from
the actual incomplete publication until the owner separately authorizes
and reconciles BE-33. BE-30's routine PR version exemption remains disabled;
do not enable it by referencing this candidate's own hash from its base tree.

Before any actual release automation, implement and independently review
the trusted adapter and protected authority, prove required checks on the
final main SHA and actual fork permissions, serialize the release slot and
publication lock, verify trigger behavior in an authorized test repository,
and grant contents write solely to a narrowly scoped publication job
after independent owner approval. No live permission, tag, publication,
release PR, version file, merge, deploy or rollback was changed here. Card
BE-31 remains partial until those separately approved operational checks
are demonstrated.
