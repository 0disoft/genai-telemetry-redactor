# Streaming Risk

Status: Active

## Contract

Streaming content export is unsafe by default because sensitive values can be
split across chunk boundaries. OpenAI-compatible streaming telemetry remains
metadata-only unless a caller explicitly uses a reviewed buffered redaction
helper.

## Required Evidence Before Content Export

- Rolling buffer policy.
- Chunk-boundary fixtures where secrets are split across chunks.
- Maximum buffer and latency behavior.
- Fail-closed behavior when chunks exceed limits.
- Warnings that tell callers content was omitted.

## MVP Behavior

- Emit safe stream metadata only.
- Emit `streaming_content_omitted` or equivalent warning.
- Do not export raw chunks.

## Explicit Buffered Prototype

`createBufferedTextStreamRedactor` is provider-agnostic and final-flush only.
`push(chunk)` omits content and reports `streaming_content_omitted`; `close()`
redacts the full buffered text. Buffer overflow fails closed with
`max_stream_buffer_length_exceeded` and detector failure returns no partial
content. Calls to `push()` after close return `stream_closed`; repeated close
calls return `stream_already_closed` without changing terminal state.

## Built-in Rolling Helper

`createBuiltInRollingTextStreamRedactor` may return content only through a
reviewed whitespace boundary. It retains `Bearer`, `Token`, or `Basic` plus the
following whitespace so the next token is inspected with its required context.
Custom detectors, profiles, and empty built-in selection fail closed. Long
whitespace-free segments remain buffered and fail closed at
`maxStreamBufferLength`; the implementation never substitutes an arbitrary
fixed holdback length.

The split corpus runs every UTF-16 chunk boundary for email, URL, API-key, and
bearer-token examples. Cumulative limits and overlapping async calls are also
tested so chunking cannot reset budgets or race content out of the buffer.

## Provider streams in 1.x

[ADR 0018](../adr/0018-provider-streams.md) defines the reviewed subset.
Atomic streams limit the sum of retained text and JSON fragments to
maxStreamBufferLength (65,536 UTF-16 code units by default). The raw
sum and decoded traversal must each fit maxTotalStringLength. Each event,
Chat choice and tool delta consumes a node before content traversal.
Numeric indexes and arrays are bounded by maxArrayLength. Truncated
streams, duplicate JSON keys, invalid deltas and exhausted budgets produce
no buffered parts. All parts share detector, detection and traversal limits.

Single-choice progressive streams apply the buffer cap to the retained suffix. They accept
only Chat text on choice zero and use the existing core detector budget.
With progressiveParts, each default Chat text choice has independent
prefix state. The shared buffer cap covers unfinished suffixes and other
open text and JSON fragments. The SDK defers custom policies to whole
choices or blocks. A malformed sibling invalidates that provider event.
Cancellation may interrupt a batch between deliveries.
Earlier emitted prefixes cannot be recalled. Provider cancellation and
timeouts request iterator.return without waiting on stalled reads. The
caller must also cancel its network client. A blocked report callback
must be bounded by its owner.

The SDK suite covers every UTF-16 split for text with emoji, combining
marks, email and URL, authorization context and lossless tool JSON.
It also checks interleaving, incomplete termination, backpressure, early
return, late events, cancellation, failed producers and callback isolation.

Incremental JSON tests compare full output with the buffered parser
across every UTF-16 split and single-unit fragments. They cover escaped
keys, adjacent deletions, interleaving and malformed suffixes. Exercise
both limits at equality and overflow. A rejected batch must emit no
prefix even if a preceding tool in that batch was valid.

## Stream compatibility since 1.3

`scripts/stream-compatibility.ts` compares buffered and incremental events
for 256 deletion combinations, 112 UTF-16 split cases across Chat and
Anthropic, and five invalid calls after a prior delivery. Synthetic cases
include interleaving, escaped strings and exact numeric tokens. Compare
only cases with equivalent publication boundaries. A malformed input can
otherwise stop incremental processing before another tool completes.

The aggregate SHA-256 digest covers event order, content, part references,
reports and telemetry excluding durations. It was recorded against the
1.2.0 tarball. Verify the source in the test suite and the installed package
during compatibility checks. Review individual changes before updating
the digest. Never derive the expected digest from the candidate under test.

## Consumer boundaries in 1.6

Verify cumulative limits across closed parts, replacement expansion, surrogate
pairs and empty parts. Compare first-start and closing order on interleaved
choices. Check that early return closes the source, a late error drops open
parts and both consumers reject reordered deltas or reopened identities.

## Responses evidence in 1.7

`packages/sdk/test/responses-stream.test.ts` checks every text split,
interleaved lossless JSON, repeated snapshots, gaps, abort, limits and
late failure. Confirm that output is withheld until the item closes in
independent mode and through EOF in atomic mode. Verify that provider
identities and private comparison data stay out of reports.

## Observability evidence in 1.8

Use synthetic usage trailers and cumulative counters. Check invalid counters,
zero overrides, missing completion, callback snapshots and failures. Exercise
provider wait, delayed consumption, independent and atomic peaks and absent
first output with a controlled clock. A mutated stream attribute must stop
the entire span write. Default streams retain the reviewed compatibility digest.

## Review Blockers

- Streaming chunks are redacted independently without boundary tests.
- A streaming example includes raw content in telemetry.
- The SDK hides streaming omission warnings from callers.
- A fixed holdback length is claimed to cover unbounded built-in or custom
  matches.
- A provider adapter treats the core whitespace proof as provider stream-shape
  proof.

The [window detector](../adr/0024-window-detectors.md) has a separate
code-point holdback proof. See `packages/core/test/window-stream.test.ts`
for every partition of a synthetic Unicode sample, overlapping masks,
abort, reentry and output limits. Never use it for variable-width detection.
