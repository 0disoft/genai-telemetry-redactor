# Architecture

Status: Product-shaping

## Boundary

This repository owns the in-process boundary between GenAI calls and telemetry export.
It consumes model-provider request/response objects, tool-call payloads, redaction
policies, detector hooks, and optional OpenTelemetry span/event writers.

It emits sanitized metadata, replacement content when capture is explicitly enabled,
redaction summaries, and structured failure results. It must not own model routing,
telemetry storage, provider credentials, customer data storage, or legal compliance
claims.

The reusable SDK stores configuration and callbacks. Each invocation owns
its execution budget. The optional run helper calls the application function
once and keeps its raw return value separate from telemetry. Provider
credentials, retries and cancellation remain application responsibilities.

The SDK provider parser validates one decoded event at a time. With
independent delivery enabled, it queues fragments and completion signals
in provider order. The part processor shares the invocation budget across
rolling Chat cursors and complete text or JSON passes. The SDK owns source
cleanup, backpressure and the single terminal report. See
[ADR 0020](docs/adr/0020-independent-provider-parts.md).

[ADR 0021](docs/adr/0021-incremental-tool-arguments.md) describes the
optional per-tool parser, active part limits and queued output accounting.

## Shared OpenAI processing in 1.3

The Chat and Responses adapters own their envelope checks. Both use
`packages/openai-compatible/src/adapter-common.ts` for operation state,
scope-aware value handling, report accounting and final deadline checks.
Neither adapter imports the other.

Buffered and incremental tools keep separate grammars and execution
boundaries. Each maps its tree or flat index onto the source ranges in
`packages/openai-compatible/src/json-edits.ts`. The editor visits direct
children in source order, removes adjacent omissions with one separator
and splices changed values. A replaced subtree is never edited twice.
These internal modules add no package exports.

## Structural policy execution in 1.4

The core builds a path trie for each validated profile with field rules.
A weak map keyed by immutable rule snapshots lets SDK and adapter passes
reuse the index. Inline configurations are snapshotted on every call and
indexed on demand. Prefixes shared by several rules share nodes. Active
branches are local to traversal. Structural counts go directly to the
report accumulator after the hidden subtree passes validation.

`analyzeRedactionPolicy` checks configuration separately using the same
profile validation. It never participates in the per-value execution path.

## Scoped execution in 1.5

Core profiles retain a frozen base selection and prepare the additions
for each content scope. A weak cache associates each validated scope
snapshot with its base detector array and combined plan. The operation
budget caches only the base selection. Rolling Chat output and complete
tool calls can alternate without changing each other's detector sets.
Profile descriptions expose counts and restrictions only. The SDK
consults the same frozen description before enabling rolling output.

## Runtime Flow

1. Caller passes an LLM request, response, streamed chunk, or tool-call argument through
   the redaction wrapper.
2. The wrapper applies built-in detectors and caller-provided detector hooks.
3. Matching values are replaced with stable redaction tokens such as
   `[REDACTED:api_key]` or `[REDACTED:url]`.
4. The mapper emits OpenTelemetry GenAI metadata with content capture disabled.
   A separate optional writer validates attributes for a caller-owned span.
5. The result includes redaction counts, detector reason summaries, and warnings when
   a payload shape is only partially understood.
6. If redaction fails, the safe default is to skip content export rather than pass raw
   prompt, completion, or tool arguments through telemetry.

## Quality Attributes

- Security: content capture is off by default, raw content is never logged by the
  library, and detector failures fail closed for content export.
- Maintainability: provider-specific adapters must sit behind a stable core redaction
  pipeline so new provider shapes do not rewrite detector policy.
- Compatibility: public exports, replacement-token semantics, and metadata fields must
  follow semver and migration guidance.
- Observability: redaction summaries must be useful without leaking the values that
  triggered them.
- Honesty: documentation must state that this is not complete DLP and cannot guarantee
  detection of every sensitive value.

## Stream consumers in 1.6

The SDK normalizes progressive controls in `stream-options.ts` before
provider iteration. The consumers in `collect-stream.ts` share a part
assembler keyed by kind, index and tool index. Full collection keeps
start order and checks cumulative budgets before growth. Closing-order
delivery keeps open payloads and closed keys and pauses at each yield.
Both consumers leave the provider terminal report unchanged.

## Responses stream validation in 1.7

The SDK routes Responses to `responses-events.ts`. This parser shares
plain-data checks with Chat and Anthropic parsers and owns response,
item and content transitions. Repeated snapshots validate deltas without
duplicating detector work. Existing buffering, item delivery, report and
cancellation paths remain shared. See [ADR 0022](docs/adr/0022-responses-streams.md).

## Stream observability in 1.8

The SDK keeps optional usage snapshots and diagnostics local to one stream.
Provider closures release active references. The terminal report carries
only aggregate measurements. The OTel mapper and span writer share key
definitions and validate at their own boundaries. The drift runner reads
official keys from that registry and compares exact upstream revisions.

## Policy evaluation in 1.9

Core policy documents resolve registered IDs locally and reuse profile
validation. Evaluation allocates a private audit record on each fresh
execution budget. Traversal records ordinal locations and structural
actions. Text processing records selected UTF-16 ranges and reasons.
Neither path records matching substrings. Ordinary redaction allocates
no audit record. The repository quality runner composes the public APIs
and uses the same range scoring as the built-in detector suite.
