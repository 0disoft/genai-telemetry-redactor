# Traversal and Limits

Status: Active

## Contract

Traversal must redact nested plain JSON-like data without creating a
denial-of-service path or leaking raw tool arguments. Supported values are
JSON primitives (finite numbers, booleans, strings, and `null`), arrays, and
plain objects; provider SDK instances, `undefined`, non-finite numbers,
`bigint`, symbols, functions, `Date`,
`Map`, `Set`, `URL`, class instances, and other non-plain objects fail closed
instead of being coerced into `{}`.

## Implemented Limits

- Maximum string length: configurable through `maxStringLength`.
- Maximum total string length per JSON-like traversal, including object keys:
  configurable through `maxTotalStringLength`.
- Maximum object depth: configurable through `maxObjectDepth`.
- Maximum key count: configurable through `maxObjectKeys`.
- Maximum array length: configurable through `maxArrayLength`.
- Maximum total node count per JSON-like traversal: configurable through
  `maxTotalNodes`.
- Maximum total detector candidate count per operation: configurable through
  `maxTotalDetections`.
- Maximum detector count per text value or key check: configurable through
  `maxDetectors`.
- Maximum cumulative detector execution count per JSON-like traversal:
  configurable through `maxDetectorRuns`. Object key checks and string value
  checks both count against this budget.
- Maximum per-detector duration for async detectors: configurable through
  `maxDetectorDurationMs`.
- Maximum total redaction operation duration: configurable through
  `maxTotalDurationMs`.
- `maxStreamBufferLength` caps buffered text, retained rolling suffixes
  and pending provider input according to the [stream mode](../sdk/public-api.md#provider-streams).
  [Window predicates](public-api.md#fixed-width-custom-streaming-in-110) have separate limits.
- Circular reference behavior: fail closed with `circular_reference`.
- Non-plain object behavior: fail closed with `unsupported_json_like`.
- Getter, proxy, or iterator failures during JSON-like inspection: fail closed
  with `unsupported_json_like` without propagating original exception text.
- Content-bearing object key behavior: fail closed with `unsafe_object_key`.
- Shared reference behavior: when no pending path rule applies, reuse the
  completed clone for repeated references to the same object. This avoids
  repeating descendant redaction and double-counting detections. Circular references still fail closed
  with `circular_reference`.

The JSON-like traversal applies aggregate defaults to avoid turning redaction into
a denial-of-service amplifier:

- `maxTotalStringLength`: 1,000,000 UTF-16 code units.
- `maxTotalNodes`: 10,000 visited nodes.
- `maxTotalDetections`: 10,000 detector-returned detections before overlap
  resolution. The remaining allowance is checked before replacing each
  string. Reports count completed replacements, including on failure.
- `maxDetectorRuns`: 50,000 detector executions.

`redactText` uses `maxDetectors` to cap how many detectors may run for a single
input string. It does not interpret `maxDetectorRuns` as a detector-count limit.
`redactJsonLike` uses `maxDetectorRuns` as an aggregate traversal budget and
applies `maxDetectors` before each key or value detector pass.

Per-detector duration has no default timeout because existing synchronous
detectors cannot be preempted safely. When configured, async detectors receive an
abort signal and deadline and timeout with `detector_timeout`.

Total operation duration also has no default timeout. When configured,
`maxTotalDurationMs` bounds the whole redaction operation across traversal,
object-key checks, string redaction, and async detector work. Exceeding the total
budget fails closed with `max_total_duration_exceeded`; async detectors receive
the earlier of the per-detector deadline and the remaining total-operation
deadline. Synchronous detector or regex execution still cannot be interrupted
mid-call, so the total budget is checked before dispatch, after control returns,
and while moving between traversal steps.

Buffered stream redaction defaults to `maxStreamBufferLength` of 65,536 UTF-16
code units. Exceeding this limit fails closed with
`max_stream_buffer_length_exceeded` before any buffered content is returned.

Redaction reports may include `timings` with numeric operation duration,
detector duration, detector run count, visited node count, and processed UTF-16
string code-unit count. These metrics are safe summaries only and must not
include object paths, detector IDs, matched values, or raw content.

Inline operation options snapshot detector arrays, built-in selection, limits,
replacement policy, and abort signal at operation start. Mutating the caller's
option collections after dispatch does not change an in-flight operation.

A profile reuses its validated detector plan across operations. Inline calls
resolve detector methods once at first use per operation. The plan holds no
payloads, timers, cancellation signals or counters. Each regex scan has a
fresh cursor. Only internal built-ins without a caller signal or per-detector
timeout may skip asynchronous dispatch. Total deadlines, UTF-16 boundaries,
candidate limits and overlap checks still apply. Custom detectors always receive a fresh signal and output validation.
A cancellation race is only needed with a caller signal or a deadline.

Traversal enumerates own keys and enforces the object-key limit before reading
property values. Symbol keys, accessors, non-enumerable properties, and unsafe
`__proto__` handling fail closed; an own enumerable `__proto__` data property is
copied as data without changing the output prototype.

OpenAI-compatible string tool arguments use a bounded lossless JSON parser in the
adapter. Core `redactToolArguments` continues to accept already parsed JSON-like
values. Malformed strings fail closed with `malformed_tool_arguments`, and
duplicate object keys fail closed with `unsupported_json_like`; neither path
returns a partially inspected argument payload.

## Structural traversal

A suppressed subtree still consumes node and string budgets and undergoes
depth, shape, array, key count, cycle and cancellation checks. Its descendants
do not generate detector calls. Array elements must be enumerable own data
properties. References reached with pending path rules are traversed separately
to avoid reusing another path's decisions. Unrestricted references still reuse
their completed clones. Warning paths use ordinals only.

### Path indexes in 1.4

Profiles prepare a path index once. Traversal follows both the exact
segment and one wildcard edge, preserving the distinction between a
numeric index and a string key. The outermost replacement stops further
policy matching on that branch. At equal depth, omit wins over mask and
mask wins over redact. Each successful replacement contributes one count
after validation. Structural checks still apply to suppressed descendants.

The index holds configuration only. Its lifetime follows the frozen rule
snapshot. Every operation owns its own traversal state, limits and report.
Changing inline options affects subsequent calls without changing existing
profiles. Explicit policy analysis is separate from payload traversal.

## Safety Rules

- Preserve object shape when safe so callers can debug redaction location.
- Do not export raw object keys or full field paths in warnings or telemetry by
  default; paths can reveal business domain information or user-provided values.
- If traversal limits are exceeded, fail closed for content export and emit safe
  warnings.

## Review Blockers

- Limit failures return partially redacted content as safe.
- Telemetry summaries include sensitive field paths by default.
- Traversal flattens nested tool arguments without documented tradeoffs.
