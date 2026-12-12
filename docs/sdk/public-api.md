# SDK Public API

Status: Product-shaping
Repository Type: sdk

## Repository Type Contract

This repository type owns public API, compatibility, examples, versioning, and consumer migration.

## Source of Truth

- Product decision: make safe integration the default path for callers.
- Technical owner: repository owner
- Related ADR: docs/adr/0001-initial-architecture-boundaries.md

## Required Decisions

- SDK ownership boundary: adapter helpers for GenAI request/response boundaries, not
  model routing or telemetry storage.
- SDK public contract: `withRedactedTelemetry`, provider adapter hooks, detector
  configuration, capture policy, and redaction report callbacks.
- SDK non-ownership: provider credentials, retry policy, routing, tenant
  authorization, telemetry exporter configuration, and prompt storage stay with the
  caller.
- SDK validation evidence: examples must use fake sample values and fixture-backed
  expected redaction reports.
- SDK release or rollout policy: new provider wrappers ship behind explicit adapter
  selection.
- SDK compatibility and migration policy: wrapper behavior changes require migration
  notes and before/after examples.

## Initial SDK Use Cases

- Wrap an OpenAI-compatible or Anthropic Messages client call and emit
  metadata-only telemetry.
- Redact nested tool arguments before creating telemetry events.
- Register a custom detector for project-specific identifiers.
- Inspect redaction counts without reading raw content.

## Documented Export Inventory

<!-- sdk-api-inventory:start -->

### Export `./sdk`

- `createTelemetryRedactor`
- `RedactedTelemetryAdapter`
- `RedactedTelemetryReportCallback`
- `RedactedTelemetryReportContext`
- `TelemetryRedactionCall`
- `TelemetryRedactor`
- `TelemetryRedactorOptions`
- `TelemetryStreamEvent`
- `TelemetryStreamOptions`
- `PartRef`
- `collectTelemetryStream`
- `completedTelemetryParts`
- `progressiveStreamOptions`
- `ProgressiveStreamOptions`
- `TelemetryCollectionOptions`
- `CompletedTelemetryEvent`
- `TelemetryStreamPart`
- `withRedactedTelemetry`
- `WithRedactedTelemetryFailure`
- `WithRedactedTelemetryOptions`
- `WithRedactedTelemetryResult`
- `WithRedactedTelemetrySuccess`
- `WithRedactedTelemetryValue`

<!-- sdk-api-inventory:end -->

## Reusable redactors

`createTelemetryRedactor(options)` returns a frozen `TelemetryRedactor`.
Choose an adapter, optional adapter settings, inline profile configuration
or `{ profile }`, explicit telemetry defaults, `extractMetadata` and
`onReport`. Invalid adapter combinations and invalid profile configuration
throw a fixed TypeError at construction. Configure functions such as custom
detectors for concurrent use. The factory snapshots settings and retains
caller-provided functions. It keeps no request history.

- `redact({ request, response?, signal?, reportContext?, telemetry? })`
  follows the one-shot result contract. Each invocation creates a fresh
  budget shared by its request and optional response. Pass signals and
  retry context per call.
- `run({ request, execute, signal?, reportContext?, telemetry? })` invokes
  the supplied zero-argument function once, then redacts the pair.
  On success it returns `{ response, redaction }`. The original response
  belongs exclusively to application code, even when `redaction.ok` is
  false. Never serialize this pair into logs. Use a supported projection
  or use `redact` separately if the provider returns a richer object.
- If execution throws or rejects, the wrapper awaits request-only reporting
  with the default error class `model_call_failed` and rethrows the same
  error. It never reads the thrown value. Redaction status describes the
  redaction step only. Callback failures do not trigger retries.
- Execution latency is measured around `execute` only. The redaction
  timeout starts afterwards. A signal limits redaction only. The caller
  controls provider cancellation, timeouts, authentication and retries.
  Keep payloads stable through completion.
- `extractMetadata` defaults to true on instances and false on
  `withRedactedTelemetry`. Only successful adapter copies are inspected.
  Models pass through label validation. Use trusted model identifiers
  only, since arbitrary private identifiers can resemble valid labels.
  Provider identity is always explicit.
- Chat reads usage.prompt_tokens and usage.completion_tokens. Responses
  and Anthropic read usage.input_tokens and usage.output_tokens. All
  may read usage.total_tokens. Only nonnegative safe integers qualify.
  No total is inferred. Per-call metadata takes priority over instance
  defaults, then extracted or measured defaults, independently per counter.
  Invalid explicit values are dropped without recovering inferred values.

See [telemetry-redactor.ts](../../examples/telemetry-redactor.ts).

## Implemented SDK Surface

- `withRedactedTelemetry(options)`: explicit-adapter helper for already available
  OpenAI-compatible or Anthropic Messages request and optional response payloads.
- `options.adapter` accepts `"openai-compatible"`, `"openai-responses"` and
  `"anthropic-messages"`. Provider wrappers remain explicit adapter selections.
  Both OpenAI modes use `openAICompatible.redactToolNames`. Responses expects
  [a supported projection](../adapters/openai-compatible-shape.md#responses-projections).
  On failure, drop content from both sides. See `examples/openai-responses.ts`.
- `options.redaction` accepts inline core detector and replacement configuration
  or a reusable `{ profile, signal? }` operation and passes it to the selected
  adapter.
- `options.redaction.limits.maxTotalDurationMs` spans the complete SDK operation,
  including both request and optional response redaction. The response receives
  only the duration left after request processing.
- `maxTotalDetections` and `maxDetectorRuns` also span request and response
  together; successful request usage is deducted before response redaction.
- `maxTotalNodes` and `maxTotalStringLength` follow the same request/response
  scope using internal execution counters. Each detector candidate is charged
  before overlap resolution. Reports count completed replacements only.
- `options.openAICompatible.redactToolNames` opts in to tool-name redaction when
  caller policy treats tool names as content-bearing.
- `options.anthropicMessages.redactToolNames` applies the same explicit policy
  to Anthropic `tool_use.name` values.
- Adapter-specific options are not allowed to override core redaction policy.
  For example, `openAICompatible` cannot disable built-in detectors; callers must
  use `options.redaction` for detector policy.
- Adapter-specific option bags are mutually exclusive. Passing an
  `openAICompatible` bag to the Anthropic adapter, or an `anthropicMessages` bag
  to the OpenAI-compatible adapter, fails with `invalid_redaction_options`.
- `options.telemetry` passes safe metadata candidates to the OTel metadata mapper.
- `options.reportContext` accepts caller-owned `operationId`, `attemptId`, and
  `idempotencyKey` values for retry-safe report callback writes. These values are
  treated as labels, not content; unsafe values are dropped and listed by key.
  The SDK preserves the key for caller-owned deduplication but does not keep an
  internal idempotency cache or suppress duplicate callback invocations.
- `options.onReport(report, telemetry)` receives redaction report and safe metadata
  only, not raw request or response payloads. The callback also receives safe
  report context so external metrics, logs, or audit writes can deduplicate
  retries without reading payload content. If the callback throws, the SDK keeps
  the redacted result and adds `report_callback_failed` to returned warnings and
  telemetry warning codes. Promise-returning callbacks are awaited and rejected
  promises follow the same safe warning path. All three callback arguments
  are independent snapshots, including nested arrays and objects. Changes to
  those snapshots cannot modify the returned result.
- Executable SDK examples cover OpenAI-compatible request-only wrapping,
  request/response wrapping, tool-call argument redaction, report callbacks, and
  timing metadata plus Anthropic Messages request redaction without storing raw
  payload content.
- On any redaction failure, the helper returns `ok: false`, safe error details,
  metadata, report, and warnings without returning partially redacted payloads.
- Unknown adapter names from untyped JavaScript callers return a safe failure
  instead of `undefined`.
- SDK option inspection failures from getters or proxies return
  `invalid_redaction_options` with metadata-only failure telemetry instead of
  rejecting with the original exception.

## Provider streams

`redactor.stream(events, options?)` consumes an AsyncIterable of decoded
provider events. Pass one operation per source. The returned async iterator
emits a sequence of parts and one terminal `complete` or `error`.
Only terminal events contain the cumulative report and telemetry. Pass
only telemetry to the span writer. Stream metadata uses explicit settings by default.

| Mode | Accepted input | Output |
| --- | --- | --- |
| metadata-only (default) | Any adapter | No parts, streaming_content_omitted warning |
| atomic | Chat Completions, projected Responses or Anthropic Messages | Start delivery after validation, exhaustion and reporting |
| progressive | Chat choice 0, text only, default settings or inline limits only | Release confirmed prefixes followed by any remaining text |

### Independent delivery in 1.1

Pass `{mode:"progressive", progressiveParts:true}` to opt in. The flag
defaults to false and is invalid when enabled in other modes. The event union and part identifiers do not
change. A part can finish before the report callback or source exhaustion.

- Chat text with default settings or inline limits uses a separate rolling
  cursor and delta sequence per choice. The choice finish flushes its suffix.
  By default, with a profile, field rules, scope policies, custom detectors or other
  detector settings, the SDK redacts the complete choice text at finish.
- Tool arguments wait for the Chat choice's tool_calls finish reason or
  the Anthropic content_block_stop. By default each tool is parsed and redacted as a
  whole. Fragments are never sent to detectors as standalone documents.
- Anthropic text waits for content_block_stop. Closing order may differ
  from starting order. All blocks still require a valid message_stop.
- The SDK validates the entire provider event and processes its edits
  before emitting its first part. No subsequent input is read between
  events delivered from that batch. Iterator exhaustion remains mandatory
  for success. If a later error occurs, discard incomplete part state.
- maxStreamBufferLength bounds the sum of unresolved suffixes and buffered
  content across parts. Released capacity can be reused. Cumulative raw and
  decoded string limits, detector runs, detections, nodes and the operation
  deadline do not reset. The limit excludes caller-owned data and collected
  output.

Each `part-start`, `part-delta` and `part-end` carries a `part` reference.
Use its kind and numeric index (Chat choice, Responses output item or Anthropic block) plus
toolIndex for tool_arguments. Deltas carry content and a zero-based
sequence per part. Tool arguments remain JSON strings. Omitted parts
emit no events. Completion never repeats content. Errors include
`delivery` equal to `none` or `partial` according to whether a delta
has been delivered. A partial failure cannot retract earlier output.
Use `collectTelemetryStream(redactor.stream(events, {mode:"atomic"}))` to
assemble ordered parts on complete and discard them on error. The helper
buffers all output and rejects incomplete or misordered event sequences.

### Stream observability in 1.8

`stream` and `progressiveStreamOptions` accept two optional booleans.
Both default to false, independently of the instance's non-streaming
`extractMetadata` option. Both work with metadata-only mode.

- `extractUsage` reads Chat prompt_tokens and completion_tokens from a final
  empty-choices usage trailer. Responses reads input_tokens and output_tokens
  from response.completed with completed status. Anthropic reads message_start
  message.usage and cumulative message_delta usage through message_stop.
  The last valid value wins per field. All three accept explicit total_tokens.
  No totals, cache counts or missing values are inferred.
- Only nonnegative safe integer data properties qualify. Call options take
  precedence over instance defaults, then extracted counters. Invalid explicit
  values are dropped without fallback. Failed validation and missing usage
  terminals suppress extraction. Metadata-only mode inspects usage envelopes
  without validating content. Supply one trusted provider stream per operation.
- `streamDiagnostics` attaches numeric aggregates to `report.timings.stream`
  and [OTel extensions](../otel/genai-mapping-policy.md#stream-observability-in-18).
  The callback receives a snapshot. No provider values become metric names.

| Field | Measurement |
| --- | --- |
| peakActiveParts | Concurrent text or tool parts from initial append until provider closure |
| peakRetainedLength | Peak retained input in UTF-16 units, including rolling suffixes |
| peakPendingOutputLength | Largest redacted batch awaiting delivery in UTF-16 units |
| completedParts | Finished output parts, including a validated atomic batch before delivery |
| firstOutputReadyMs | Elapsed time to the first safe batch before consumer delivery, absent without output |
| providerWaitMs | Elapsed time awaiting source reads including EOF |
| toolProcessingMs | Total tool finalization and policy processing time, excluding earlier incremental parsing |

The elapsed time to first output includes provider waits. Provider and tool
measurements exclude consumer pauses. Diagnostics cover work up to report
finalization and can accompany errors. Metadata-only mode has no content
parts. Peak lengths measure logical buffers and exclude caller-owned data,
collector storage and heap overhead.

### Responses streams in 1.7

With `adapter: "openai-responses"`, pass one decoded
[Responses projection](../adapters/openai-compatible-shape.md#responses-event-streams)
to `stream`. Default metadata-only mode still omits content. Atomic mode
validates through `response.completed` and source exhaustion before redacting
in output order. Use `progressiveStreamOptions()` to process items in
`response.output_item.done` order. The original single-choice progressive
mode and `profileRolling` remain Chat-only.

Each supported message produces one text part under output policy. Each
function call produces a lossless JSON part under tool_arguments policy.
The part index equals output_index. Tool parts also set toolIndex to this
index. Active item limits apply from item addition to item completion.
A late mismatch, failure or extra event can produce a partial error after
independent delivery. Check the terminal event before committing results.
Only the redacted content and numeric references are delivered. Stream
metadata omits names, IDs and validation digests. Usage requires explicit opt-in.

### Stream consumers in 1.6

`progressiveStreamOptions(input?: ProgressiveStreamOptions)` returns a shallow
frozen preset with independent progressive parts and incremental tool parsing.
Malformed tool JSON may fail earlier. Set `incrementalToolArguments: false`
to parse at closure. Profile rolling stays opt-in. Unknown keys, invalid
switches and invalid limits throw `TypeError`. The redactor still checks
adapter support when streaming begins. Direct stream defaults are unchanged.

`collectTelemetryStream(events, options?: TelemetryCollectionOptions)` returns
parts in first-start order on success or the original error without parts.
`maxCollectedParts` counts starts including empty parts and `maxCollectedLength`
counts UTF-16 units across all redacted deltas, including finished parts.
Both accept nonnegative safe integers, allow equality and default to unlimited.
Invalid options reject with `TypeError` before iteration. Overflow rejects
with `RangeError` before retaining the excess part or appending its content.
This closes the iterator and may stop the SDK before its terminal report.
The consumer adds no synthetic report. Provider cancellation can take time.

`completedTelemetryParts(events)` yields a `CompletedTelemetryEvent` at each
part end as `{ type: "part", part }` in closing order. It releases the
assembled payload and retains closed identities for duplicate detection.
It forwards the original complete or error event. An error discards open
parts. Delivery describes upstream deltas, so partial delivery is possible
even before the first completed part. Previously delivered parts remain
visible. Use full collection if downstream effects require whole-stream success.

Both consumers reject invalid sequences, duplicate starts, unfinished success
and missing terminal events with `TypeError`. Producer limits bound active
parts and pending output per provider event. Neither those limits nor
collection limits impose a total heap budget.

### Profile rolling in 1.5

With the OpenAI-compatible Chat adapter, pass
`{mode:"progressive", progressiveParts:true, profileRolling:true}`.
The default is false. Enabling the flag outside independent progressive
Chat streams returns `invalid_redaction_options` before reading input.
Existing default Chat rolling behavior is unchanged when the flag is off.

The SDK checks the actual output plan for a profile or inline configuration.
A nonempty subset of email, bearer_token, api_key and url can release
confirmed prefixes. Field rules, output masking or omission, a custom
replacement, a custom detector or an unreviewed output detector require
whole-choice processing. Ineligible profiles automatically wait for
choice completion with their configured policy intact. Use
`describeRedactionProfile(profile).restrictions` to inspect the reasons.

Additions on other scopes do not change output eligibility. Tool JSON
still waits for completion. Rolling can increase detector runs because
each released prefix and the final suffix are processed separately.
All parts share the same operation budget and cancellation signal.

### Stream controls in 1.2

With independent delivery enabled, each of these settings is optional.

- `incrementalToolArguments` defaults to false. When enabled, each tool
  tracks its own JSON tokens, nesting and source offsets. Invalid syntax
  can fail early. Detectors run only after the tool closes with valid JSON.
  Untouched numbers, whitespace and escapes retain their original spelling.
  The SDK retains the source and parsed state until close.
- `maxActiveParts` counts concurrent Chat text parts from the first content
  fragment, each distinct tool call and each open Anthropic content block.
  Empty fragments count. Closing a part frees its slot.
- `maxPendingOutputLength` counts UTF-16 code units across all redacted
  deltas queued by one provider event, including expanded replacements.
  The SDK checks the batch before emitting any of it.

Both limits accept nonnegative safe integers. Omit either for no additional
cap. Overflow returns `max_stream_buffer_length_exceeded`. Invalid settings
return `invalid_redaction_options` before reading input. The limits exclude
collector storage, parser overhead and caller-owned objects. They do not
bound total heap usage or replace the cumulative operation limits.

Stream options also accept signal, reportContext and telemetry. The callback
receives one terminal snapshot during normal consumption, including
provider failures. Breaking during provider reads requests source cleanup
without a terminal event or report. Atomic delivery and the legacy single-choice
progressive tail follow the report callback. Cancellation between events can suppress
further content after that snapshot. Atomic validates the full operation
before starting delivery. Consumers needing a single result should use the
collector and publish only on complete. Provider time and consumer pauses count
against maxTotalDurationMs while reading. Use a signal to interrupt a
pending read. See [limits and lifecycle](../testing/streaming-risk.md)
and [the example](../../examples/provider-stream.ts).

## Non-Ownership

- The helper does not invoke provider SDKs or HTTP clients.
- The helper does not own credentials, retries, routing, tenant authorization,
  telemetry exporter configuration, prompt storage, or model gateway behavior.
- One-shot wrappers do not interpret provider deltas. Only the explicit
  stream API assembles supported events. The SDK does not parse SSE bytes.

## Review Blockers

- SDK examples drift from public API.
- Compatibility claims lack runtime or consumer evidence.
- SDK behavior hides partial-redaction warnings from callers.
- SDK wrappers export streaming content before provider event ordering,
  cancellation, and content-shape redaction are proven.

## Structural policy boundaries

Pass `fieldRules` and `scopes` under `redaction` or in the reusable profile.
The selected adapter classifies each content boundary. A single execution
budget includes structural replacements in request and response. The report
callback receives aggregate categories without rule paths. The SDK maintains
metadata-only telemetry for all policies.

### Anthropic projection options in 1.10

`anthropicMessages.extendedBlocks: "omit"` enables [bounded block omission](../adapters/anthropic-messages-shape.md#optional-block-omission-in-110)
for one-shot calls, reusable redactors and run reports. It never changes
the response returned by execute or enables additional stream events.
