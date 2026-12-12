# Security Baseline

Status: Active

## Contract

Apply the [failure policy](../security/redaction-failure-policy.md) to
unsupported input and failed redaction. Check the [logging boundary](../backend/06-logging-and-observability.md)
before sending metadata to a caller-owned span. Use [synthetic fixtures](../security/fixture-safety-policy.md)
for success and failure cases.

## Required Evidence

- Source of truth: docs/product/02-spec.md, docs/library/public-api.md,
  docs/sdk/public-api.md, docs/backend/06-logging-and-observability.md
- Owner: repository owner
- Merge-blocking validation: VALIDATION.md
- Related checklist: CHECKLIST.md

## Review Blockers

- A change bypasses the redaction policy source of truth.
- A change weakens default redaction or allows content in the OTel mapper or writer.
- A change hides skipped detector, streaming, nested-object, or provider-shape checks.
- A built-in rolling stream accepts a batch detector, or a custom window
  predicate relies on context outside its declared width. See
  [ADR 0024](../adr/0024-window-detectors.md).
- A change adds examples, fixtures, logs, or telemetry with live-looking secrets or
  private identifiers.
- A change claims complete PII/DLP/compliance coverage.
- A change adds or recommends custom regex detectors without considering
  `docs/security/custom-regex-redos-guidance.md`.
