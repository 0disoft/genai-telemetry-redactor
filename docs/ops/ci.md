# Continuous integration

[CI](../../.github/workflows/ci.yml) runs on pull requests and pushes to
`main` with read-only repository permissions. The matrix covers Node.js
22.14.0 and 24.x. Each job installs the frozen lockfile with pnpm 12.29.0,
runs `pnpm run check` and `pnpm run smoke`, then collects a performance sample.

## Required gates

The [validation reference](../../VALIDATION.md) lists the individual
checks. In particular, `docs` scans for live-looking secrets. The separate
`contract` step checks named exports against both API inventories, inspects
the tarball and runs the TypeScript examples. A documentation scan alone
cannot establish API or example compatibility.

## Consumer and release jobs

[Compatibility](../../.github/workflows/compatibility.yml) exercises Node.js
22.14.0 and the latest 22.x patch against a [fixed npm baseline](../library/compatibility.md)
and the current tarball. Release verification uses Node.js 24.x and a
pinned npm CLI. The [tag workflow](release.md) is the only publisher.

## Advisory mapping check

[Semantic convention drift](../../.github/workflows/otel-semconv-drift.yml)
runs weekly or on manual dispatch. It records the compared revisions and
maintains a single review issue. It has no permission to update the pin.
See [the mapping policy](../otel/genai-mapping-policy.md).

## Artifact Policy

CI artifacts must not include raw prompts, completions, tool arguments, bearer
tokens, API keys, private URLs, or customer identifiers.

The CI matrix retains a performance-result JSON artifact for 30 days. It is
limited to synthetic timing measurements and bounded runtime/workflow metadata.
Artifact history is diagnostic evidence only; it never promotes a new checked-in
performance baseline automatically.

## Validation

Failing tests, unsafe examples or unreviewed detector default changes block release.
