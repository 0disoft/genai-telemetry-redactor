# Versioned projections and part delivery

Status: Accepted for 1.0.0. Updates the consumer protocol in ADR 0018.

## Decision

Return widened string types for telemetry projections. Require an explicit
policy version before interpreting omit as deletion. Convert legacy omit to
mask for callers who need stable positions. Keep the same report category
for both actions to preserve the existing metadata contract.

Match original indexes before compacting arrays. For serialized tool
arguments, keep internal deletion slots until the lossless parser can
remove complete member ranges and their separators. Never expose those
slots to consumers.

Use one part protocol for both atomic and progressive delivery. A terminal
event contains the operation report and metadata. The SDK emits the final
text fragment through the same channel as earlier fragments. Continue
to default to metadata only and retain the provider limits from ADR 0018.

## Consequences

Legacy consumers can use the collector to reconstruct complete parts.
It buffers the output. Progressive delivery cannot revoke earlier deltas.
Cancel or drain existing operations before rolling back the caller and policy
together. See the [migration guide](../library/migration-guide.md#100).
