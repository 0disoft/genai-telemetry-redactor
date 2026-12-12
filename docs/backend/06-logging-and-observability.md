# Logging and observability

The application decides which traces to sample, where to send them and
how long to retain them. The library maps validated metadata in memory.
It has no authentication service, tenant policy, HTTP error model or database.

## What belongs on a span

1. Choose the provider explicitly. Use trusted model labels or set
   `extractMetadata: false` on a reusable redactor. A label can be syntactically
   valid and still identify a customer.
2. Pass only `result.telemetry` to `applyRedactionMetadata(span, metadata)`.
   For provider streams, use the terminal event. See the
   [attribute list and writer contract](../otel/genai-mapping-policy.md).
3. Handle a `false` writer result. A writer may throw after starting a write.
   Never retry with a payload or serialize the original exception.

The mapper accepts `captureContent?: false`. It never records message text,
tool arguments, field paths, reasoning, media or redacted projections.
`genai_redactor.content_capture.enabled` is always false. Use aggregate
status, reason counts and timings for diagnostics.

## What stays in the application

Keep the original provider exchange, credentials, private URLs, callback
context and stream parts outside the span writer. In particular, `run`
returns the original provider response even if redaction fails.
The caller controls provider cancellation and must also bound report callbacks.

If a payload is unsupported, record the [failure category](../security/redaction-failure-policy.md)
and omit the content. For [progressive streams](../sdk/public-api.md#provider-streams),
stop consuming parts on error. Earlier deliveries cannot be withdrawn.
Successful redaction does not authorize export to another destination.
