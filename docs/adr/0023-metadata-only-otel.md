# 0023. Keep OpenTelemetry metadata-only

Status: Accepted

## Decision

Do not implement content capture in the OTel mapper or span writer.
A successful redaction establishes that the configured policy ran. It
cannot prove the remaining content is suitable for an arbitrary exporter.
A structurally typed result can also be reconstructed by a caller.
Neither an SDK stream nor a redacted payload grants export permission.

No string, provider object, redaction result value or stream part is an
eligible content input. The content field allowlist is empty, its cumulative
byte budget is zero and there are no content events. Do not truncate,
serialize, hash or sample content into metadata. Only the reviewed
[metadata mapping](../otel/genai-mapping-policy.md) applies.

## Cases and consequences

- Prompt, system and completion text may retain personal details even after
  detection. Never attach them to attributes or events.
- Tool arguments, results and URLs may encode data in keys, nested values,
  query strings or fragments. Never serialize them, including oversized
  structures and values presented as already redacted.
- Reasoning, signatures, media, unknown blocks and opaque provider data have
  no telemetry representation. Detector failure or missing provenance
  cannot trigger a fallback to content.
- The span helper rejects unrecognized attributes before calling the writer.
  A writer exception returns false. Do not retry with a payload or interpret
  success as an exporter receipt. Review semconv drift under ADR 0009 before
  changing the allowlist, even if upstream adds sensitive attributes.

The only supported capture setting remains false. A runtime request for
true is reported through droppedMetadataKeys when the mapper processes the
option. The disabled capture attribute and aggregate report are the audit
signals. No migration, new option or follow-up implementation is required.
Applications retaining redacted data separately own their explicit consent,
access, retention and export policies. A future change needs a superseding
decision, separate fixture-backed implementation proposals and migration review.
