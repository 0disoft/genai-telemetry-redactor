# Validation

Status: Active

## Validation Source of Truth

This document owns stable validation names for the GenAI telemetry redaction
library and SDK scaffold.

## Standard Validation Names

- format
- lint
- typecheck
- build
- test
- contract
- release-readiness
- migration-check
- compatibility
- otel-semconv-drift
- detector-quality
- policy-quality
- performance
- smoke
- docs
- check

## Required Final Report

Final responses must list executed validations, passed validations, skipped validations, skip reasons, and remaining risk.

## Runner Policy

Task runner files are optional. Runner `none` means no executable task runner is generated.
If a runner is generated, runner command names must match this document.
Unconfigured runner commands must fail, not pass with a fake success.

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
- otel-semconv-drift: compare the pinned OpenTelemetry GenAI semantic-convention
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

## Scope

backend validation routes must stay stack-neutral unless a runner file explicitly defines a command.

## Repository Shape

library, sdk validation must stay repository-shape focused and must not imply generated application source code.
