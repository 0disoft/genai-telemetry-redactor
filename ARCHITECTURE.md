# Architecture

The [product contract](docs/product/02-spec.md) covers an in-process library.
The application supplies data and policy, runs provider calls and controls
the exporter. The package returns redaction results and metadata. It never
persists the exchange.

## Request path

1. [SDK](packages/sdk/src/telemetry-redactor.ts) selects the adapter and
   creates an operation budget. Direct core calls can skip provider handling.
2. [Chat and Responses](docs/adapters/openai-compatible-shape.md) and
   [Messages](docs/adapters/anthropic-messages-shape.md) validate their own
   shapes. Unknown variants fail closed. For Messages, the opt-in
   [extended block handler](packages/anthropic-messages/src/extended-blocks.ts)
   validates supported non-streaming blocks before removing them as units.
3. [Core](packages/core/src/index.ts) applies field and scope rules, checks
   detector ranges and produces counts. The caller receives a projection
   only when all requested redaction steps succeed.
4. [OpenTelemetry](packages/otel/src/index.ts) maps the report to metadata.
   A caller can apply validated attributes to an existing span. Neither
   raw nor redacted content enters the mapper.

See the [runtime diagrams](diagrams/README.md) and
[package boundaries](docs/library/package-boundaries.md).

## Execution and ownership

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

## Shared OpenAI processing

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

## Structural policy execution

The core builds a path trie for each validated profile with field rules.
A weak map keyed by immutable rule snapshots lets SDK and adapter passes
reuse the index. Inline configurations are snapshotted on every call and
indexed on demand. Prefixes shared by several rules share nodes. Active
branches are local to traversal. Structural counts go directly to the
report accumulator after the hidden subtree passes validation.

`analyzeRedactionPolicy` checks configuration separately using the same
profile validation. It never participates in the per-value execution path.

## Scoped execution

Core profiles retain a frozen base selection and prepare the additions
for each content scope. A weak cache associates each validated scope
snapshot with its base detector array and combined plan. The operation
budget caches only the base selection. Rolling Chat output and complete
tool calls can alternate without changing each other's detector sets.
Profile descriptions expose counts and restrictions only. The SDK
consults the same frozen description before enabling rolling output.

## Stream consumers

The SDK normalizes progressive controls in `stream-options.ts` before
provider iteration. The consumers in `collect-stream.ts` share a part
assembler keyed by kind, index and tool index. Full collection keeps
start order and checks cumulative budgets before growth. Closing-order
delivery keeps open payloads and closed keys and pauses at each yield.
Both consumers leave the provider terminal report unchanged.

## Responses stream validation

The SDK routes Responses to `responses-events.ts`. This parser shares
plain-data checks with Chat and Anthropic parsers and owns response,
item and content transitions. Repeated snapshots validate deltas without
duplicating detector work. Existing buffering, item delivery, report and
cancellation paths remain shared. See [ADR 0022](docs/adr/0022-responses-streams.md).

## Stream observability

The SDK keeps optional usage snapshots and diagnostics local to one stream.
Provider closures release active references. The terminal report carries
only aggregate measurements. The OTel mapper and span writer share key
definitions and validate at their own boundaries. The drift runner reads
official keys from that registry and compares exact upstream revisions.

## Policy evaluation

Core policy documents resolve registered IDs locally and reuse profile
validation. Evaluation allocates a private audit record on each fresh
execution budget. Traversal records ordinal locations and structural
actions. Text processing records selected UTF-16 ranges and reasons.
Neither path records matching substrings. Ordinary redaction allocates
no audit record. The repository quality runner composes the public APIs
and uses the same range scoring as the built-in detector suite.

## Raw text streams

[Buffered redaction](packages/core/src/buffered-stream-redactor.ts) waits
for close. [Built-in rolling](packages/core/src/rolling-stream-redactor.ts)
releases proven prefixes. [Window redaction](packages/core/src/window-stream.ts)
uses a separate fixed-width predicate in Unicode code points. Each has its
own lifecycle and failure tests. See the [streaming evidence](docs/testing/streaming-risk.md).
