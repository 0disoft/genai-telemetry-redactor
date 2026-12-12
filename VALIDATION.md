# Validation

Use `pnpm run <name>` from the repository root after
`pnpm install --frozen-lockfile`. [Development](DEVELOPMENT.md) lists the
toolchain. Commands are defined in [package.json](package.json).

| Goal | Command |
| --- | --- |
| Run the main CI gate | `pnpm run check` |
| Run the focused suite | `pnpm run smoke` |
| Verify packed consumers against npm | `pnpm run compatibility` |
| Review publish prerequisites | `pnpm run release-readiness` |
| Check the upstream mapping | `pnpm run otel-semconv:drift` |

Registry-backed checks and the upstream comparison require network access.
The contract check also uses npm to pack and install a local tarball.
List completed checks, failures, skipped checks with reasons and remaining
risk in the final report. A missing runner cannot count as a pass.

## Configured Runner Commands

- format: Prettier check for package, TypeScript, and runner files.
- lint: TypeScript no-emit check.
- typecheck: TypeScript no-emit check.
- build: TypeScript emit to ignored `dist/` for package artifact validation.
- test: Vitest test suite.
- contract: live-looking secret guard across docs, packages, scripts, and the
  final built `dist/` package plus
  package export-surface, public API documentation, dry-run artifact, and packed
  consumer import and executable example guards.
- compatibility: packs the current package and runs the same ESM runtime and
  TypeScript declaration fixture against the pinned npm baseline and current
  tarball. Checks packed stream events against the reviewed 1.10.0 digest.
  Pass `--previous-tarball <trusted-1.9.0.tgz>` to install and check the
  prior 1.x consumer as well. The 1.2.0 through 1.8.0 tarballs are also accepted using the original 1.2.0 digest.
- release-readiness: npm staged-publish blocker check for package metadata,
  required release files, publishing policy, and trusted publishing workflow
  readiness.
- otel-semconv-drift (`pnpm run otel-semconv:drift`): compare the pinned OpenTelemetry GenAI semantic-convention
  commit with upstream `main`. This validation requires network access and reports
  drift without changing the pin. It compares mapped definition blocks in
  both exact registry snapshots and reports changed, unchanged or missing keys.
- detector-quality: verify exact synthetic ranges, replacements, per-category
  precision, recall, F1 and overlap outcomes.
- policy-quality: run the synthetic policy acceptance suite with
  `pnpm run policy-quality examples/policy-quality.json`. See
  [suite format and exit codes](docs/library/public-api.md#policy-tools-in-19).
- performance: run bounded synthetic 16 KiB text, 100-item nested tool-argument,
  whitespace-rich rolling-stream, and one-code-unit whitespace-free rolling-stream
  benchmarks plus profile, object-key, sparse, dense, adapter, provider stream and async cases.
  Include indexed and dense field policies, plus buffered and incremental
  multi-tool total and seal latency.
  Check median and p95 ceilings and sample heap growth. The performance
  command enables Node GC for separate open-tool heap diagnostics. An optional
  `--output artifacts/<file>.json` argument writes bounded trend evidence without
  payload content. Use `--compare artifacts/<file>.json` for a matching sample.
- docs: live-looking secret guard for documentation surfaces.
- smoke: focused core text, JSON-like redaction, buffered and built-in rolling
  streams, reusable profile, provider adapters, OTel metadata mapper, and SDK
  wrapper and provider stream smoke tests.
- check: format, typecheck, test, contract, migration-check, detector-quality, policy-quality,
  performance, and docs.

## Hygiene Validation

Repository hygiene file changes must check line-ending churn, binary diff pollution,
tracked secret files, ignored build/cache artifacts, and generated-output drift.
