# Redaction Failure Policy

Status: Active

## Contract

Any failure before telemetry export must fail closed for content-bearing fields.
Safe metadata may still be emitted when it does not include raw content.

## Failure Cases

- Operation policy contains unknown keys, malformed limits, a non-function
  replacement policy, or an invalid abort signal.
- Detector throws or times out.
- Custom detector returns invalid ranges.
- Traversal hits depth, key, array, or string limits.
- Serialization fails.
- Provider shape is unsupported.
- Provider shape or adapter option inspection throws.
- Streaming chunk redaction is not proven.
- OTel mapping fails after redaction begins.

## Required Behavior

- Omit content-bearing telemetry.
- Return `invalid_redaction_options` for malformed operation policy instead of
  ignoring it or silently applying default policy.
- Return or emit safe warning/error codes.
- Do not echo original exception messages when they may include raw input.
- Preserve enough metadata for diagnosis without raw content.

## Delivery boundaries

- A failed request or response projection returns no partial payload.
  `run` keeps the original provider response separate and rethrows original
  provider exceptions. Do not serialize either into telemetry.
- A failed report callback produces `report_callback_failed`. It does not
  invalidate a successful redaction or retry the provider call.
- A progressive stream can fail after earlier delivery. Check the terminal
  event and never substitute unprocessed input. Choose atomic mode for
  full input validation before delivery.
- The span writer returns `false` on invalid attributes or a writer exception.
  The caller owns any effects already performed by the span implementation.

## Review Blockers

- A failure path exports partially redacted content.
- A safe error includes raw input, detector match values, provider payloads, or
  live-looking secrets.
- A custom detector failure is ignored while content export continues.
