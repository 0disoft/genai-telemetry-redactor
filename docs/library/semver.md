# Semantic versioning

Treat exports, detector signatures and defaults, warning codes, result
fields, replacement tokens and telemetry attributes as public contracts.

- Optional adapters and additive APIs can ship in a minor release. Stricter
  detection can be minor when it only extends safe redaction. Show synthetic
  before and after behavior and explain changes to counts.
- Removing or renaming public fields or changing adapter contracts requires
  a major release. Review runtime floor changes explicitly.
- Document security fixes, deprecations and the effect of mapping revisions
  in the [migration guide](migration-guide.md). Keep provider fixtures and
  [consumer examples](../sdk/examples-and-samples.md) aligned.

## Automated migration gate

`pnpm run migration-check` compares the package against
`scripts/migration-baseline.json`, including exports, API inventory,
runtime floor, default detectors, tokens, warning codes and the pinned
GenAI convention commit. The package version and the [compatibility
baseline](compatibility.md) must match their recorded versions. Include
a substantive migration section for the release.

## Review Blockers

- Public exports change without semver and migration notes.
- Compatibility claims lack runtime or consumer evidence.
- Package artifacts drift from documented public API.
- A release changes redaction behavior without fixture-backed release notes.
