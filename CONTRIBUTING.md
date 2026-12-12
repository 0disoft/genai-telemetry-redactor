# Contributing

Start with the [product contract](docs/product/02-spec.md) and
[architecture](ARCHITECTURE.md). Check the [library](docs/library/public-api.md)
and [SDK](docs/sdk/public-api.md) contracts for the surface you plan to change.
For a suspected disclosure, follow [security reporting](SECURITY.md).

## Local checks

Follow the [development setup](DEVELOPMENT.md). Run `pnpm run check`
and `pnpm run smoke`. For changes to package exports or consumer behavior
also run `pnpm run compatibility`. See [validation](VALIDATION.md) for
network requirements and individual checks.

Describe affected provider shapes, expected failure behavior and evidence
in your pull request. Review [design questions](docs/engineering/01-design-review-questions.md)
and the [code checklist](docs/engineering/02-code-review-checklist.md).

## Contribution Rules

- Use fake examples only. Do not add live-looking tokens, API keys, private
  URLs, customer identifiers, prompts, completions, or tool arguments.
- Keep span attributes [metadata-only](docs/adr/0023-metadata-only-otel.md).
  Verify that progressive consumers handle late failures.
- Do not claim complete DLP, PII, or compliance coverage.
- Add fixture evidence when detector behavior, replacement tokens, provider
  shape support, or telemetry mapping changes.
- For contract changes, update [migration notes](docs/library/migration-guide.md)
  and record new boundaries in an [architecture decision](docs/adr/README.md).

## Review Blockers

- Raw sensitive content appears in docs, examples, fixtures, logs, errors, or
  telemetry samples.
- Public API behavior changes without migration notes.
- Detector default changes lack tests.
- A change expands the project into a telemetry backend, model gateway, prompt
  store, hosted API, or database without a product decision.
