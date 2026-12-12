# Migration Guide

Status: Product-shaping
Repository Type: library

## Repository Type Contract

This repository type owns public API surface, package compatibility, semantic versioning, migration guidance, distribution artifacts, and consumer-facing deprecation policy.

## Source of Truth

- Product decision: migrations must explain redaction behavior changes before API
  changes.
- Technical owner: repository owner
- Related ADR: docs/adr/0001-initial-architecture-boundaries.md

## Required Decisions

- Public API ownership: exported redaction and mapping contracts.
- Semantic versioning policy: public output and default detector changes require
  migration notes.
- Runtime and platform compatibility: document runtime floor changes when introduced.
- Package artifact and export surface: document import path and export changes.
- Deprecation and migration policy: include before/after examples with fake sample
  secrets only.

## Review Blockers

- Public exports change without semver and migration notes.
- Compatibility claims lack runtime or consumer evidence.
- Package artifacts drift from documented public API.
- Migration examples contain realistic live-looking credentials or private identifiers.

## 1.10.0

Use `createWindowTextStreamRedactor` only for a single fixed-width custom
predicate. Existing detector profiles stay on buffered final flush. Roll back
by returning to the buffered API and the corresponding full-input detector.

Anthropic callers may enable `extendedBlocks: "omit"` for telemetry only.
Remove that option to restore rejection. Keep original messages for replay.

Allow both `150760c6252a` and `203e363943bd` in dashboards filtering the
default GenAI convention label or source URL during rollout. The six
official attribute names and types are unchanged. New provider labels
include `ollama` and `mistral` (formerly `mistral_ai`). Existing labels
are never rewritten. Keep the earlier filters if rolling back to 1.9.0.

## 1.9.0

Existing profiles, defaults and redaction outputs require no migration.
Export a prepared profile, review its [declarative settings](redaction-policy.schema.json)
and bind detector IDs to trusted local implementations on import. Keep
custom replacements in application code. Verify a synthetic round trip and
review changes with [policy tools](public-api.md#policy-tools-in-19) before rollout.

For rollback keep the original application configuration and the previous
detector implementations. Remove 1.9 imports and the new CI step, reinstall
1.8.0 and recreate profiles from the saved configuration. Do not pass
detectorIds directly into the older profile factory.

## 1.8.0

Existing stream calls retain explicit telemetry and no stream diagnostics.
Enable `extractUsage` and `streamDiagnostics` separately per call. Remove
manual additive token aggregation before enabling extraction. Check which
explicit counters override the new defaults. Confirm span consumers accept
the optional genai_redactor.stream attributes before enabling diagnostics.

To roll back, remove the two flags from stream and preset calls, restore
caller-supplied usage and remove reads of report.timings.stream before
installing 1.7.0. The pinned OTel convention and public exports are unchanged.

## 1.7.0

The SDK now consumes supported Responses streams when explicitly selecting
atomic or independent progressive mode. Previous versions rejected these
modes for Responses before reading. Review any shared mode configuration
and keep metadata-only mode where content must stay omitted. The default,
export list and normalized part schema are unchanged.

Project decoded events using the [supported subset](../adapters/openai-compatible-shape.md#responses-event-streams).
Validate with synthetic data before enabling early delivery. For rollback,
drain or cancel active streams, select metadata-only for Responses and
disable downstream part processing before reinstalling 1.6.0. Already
delivered parts cannot be withdrawn.

## 1.6.0

Existing calls require no changes. Use `progressiveStreamOptions()` for
independent parts with incremental tool parsing. Handle local `RangeError`
when enabling cumulative collection limits. Only process completed parts
early if a later error can leave previously delivered output in place.

To roll back, drain active streams, restore explicit progressive options
and remove 1.6 imports and collection options before installing 1.5.0.
Keep equivalent caller-side limits where required. Full collection delays
delivery until success and returns parts in first-start order.

## 1.5.0

Existing policies keep their detector selections and stream delivery
boundaries. To add a detector to one scope, keep its action set to
`redact` and supply `additionalBuiltIns`. Check the effective counts with
`describeRedactionProfile(profile)` before sizing detector limits.

For independent progressive Chat streams, opt in with `profileRolling: true`.
An eligible profile can emit content before the choice ends. Later failures
cannot retract it. Use atomic mode if partial delivery is unacceptable.
[Review the restrictions](../sdk/public-api.md#profile-rolling-in-15).

Before reverting to 1.4.0, drain active streams and remove the new helper
imports and stream flag. Move required additions to the global selection
or suppress affected content before removing `additionalBuiltIns`.
Recreate profiles with the target version and check the new limits.
Older releases reject unknown scope settings.

## 1.4.0

Existing profiles, inline rules and SDK calls need no changes. Profiles
now index field paths during creation. Reuse a profile for repeated calls.
Original array indexes, wildcard matching, action precedence and report
counts are unchanged. No additional warnings appear during redaction.

To check a configuration before using it, call `analyzeRedactionPolicy`
with the same configuration you pass to `createRedactionProfile`.
Review [diagnostics](public-api.md#field-rule-analysis-in-14) in your own
configuration tooling. Findings never remove rules automatically.
Before reverting to 1.3.0, remove imports of this helper and its types.
Recreate profiles in the target version. No data conversion is required.

## 1.3.0

No caller changes are required. Keep existing profiles, stream options and
imports. Tool JSON parsers now share a source-range editor. Chat and
Responses share adapter state and redaction accounting. The parsers still
validate at their original boundaries, so an incremental stream may detect
invalid JSON earlier than a buffered stream. Responses streaming remains
metadata-only.

Compare the candidate against the 1.2.0 stream snapshot with
`pnpm run compatibility`. To replay the previous package locally, append
`--previous-tarball <path-to-trusted-1.2.0.tgz>`. The original registry
consumer pin is retained. For rollback, drain or cancel in-flight streams
and use the previous package for new calls. No persisted data needs migration.

## 1.2.0

Existing 1.1 calls keep their defaults. For independent delivery, start
with `{mode:"progressive", progressiveParts:true}` and optionally add
`incrementalToolArguments:true`, `maxActiveParts:8` and
`maxPendingOutputLength:65536`. Choose limits that accommodate concurrent
tools and replacement expansion. See [stream controls](../sdk/public-api.md#stream-controls-in-12).

Invalid JSON can now terminate an opted-in stream before the closing
event. A limit violation discards the current batch. Prior batches may
already have been delivered. For rollback, drain or cancel active calls,
remove the three options and start new streams with 1.1.0. Use atomic
mode when downstream consumers cannot tolerate partial delivery.

## 1.1.0

No changes are required for 1.0 callers. To release independent Chat
choices, completed tool arguments and Anthropic blocks, pass
`{mode:"progressive", progressiveParts:true}` to the SDK stream.
Track each part by kind, index and toolIndex when present. Use its own
sequence counter. Order of first delivery can differ from provider order.
Use `collectTelemetryStream` when only complete operations are acceptable.

Previously released deltas cannot be revoked. A late failure still yields
a terminal error with delivery set to partial. Disable the option and use
atomic mode for new calls before reverting to 1.0.0. Drain or cancel active
streams before changing versions. Registry comparison remains pinned to
0.5.2. See the [SDK contract](../sdk/public-api.md#independent-delivery-in-11).

## 1.0.0

Three contracts change from the local 0.11.0 development package. The
registry comparison remains pinned to 0.5.2. The six imports, Node floor,
default detectors, report counters and metadata-only default stay unchanged.

1. Replace input-type annotations for sanitized values with `Redacted<T>`.
   Narrow dynamic policy results. Keep the original response from `run`
   separate from telemetry.
2. Preserve old markers with `migrateV0Policy(oldOptions)` before creating
   a profile. Rebuild profiles from their original configuration. An
   unversioned omit now fails closed. To opt into removal, review the
   target and set `policyVersion: 1` with `action: "omit"`. Array positions
   compact after matching. Check omitted tool roots before reading value.
3. Replace buffered with atomic and rolling with progressive. Consume
   part-start, part-delta and part-end by reference. Never append a tail
   from complete. Read delivery on error. Old mode strings are rejected.

```ts
// Before
const oldOptions = {scopes: {system: {action: "omit"}}} as const;
// After, retaining the v0 marker
const redaction = migrateV0Policy(oldOptions);
const sdk = createTelemetryRedactor({adapter:"openai-compatible",redaction});
const result = await collectTelemetryStream(sdk.stream(events,{mode:"atomic"}));
if (result.type === "complete") consume(result.parts);
```

For rollback, drain or cancel v1 streams and restore the saved 0.11.0
package, lockfile, original policies and consumer together for new calls.
Never switch event protocols within a stream. Removed data cannot be
recovered from the telemetry projection. Do not retain raw inputs for rollback.

## 0.11.0

Existing helpers keep their defaults. The factory now includes `stream`.
Add that method to handwritten TelemetryRedactor test doubles. For an
existing event feed, replace separate per-event calls with
`redactor.stream(events)` for a single omission report or explicitly select
`{ mode: "buffered" }` for supported content. Check terminal event type
before using parts. Never concatenate different choice or tool indexes.

[Rolling mode](../sdk/public-api.md#provider-streams) can release prefixes
before a later failure. Prefer buffered mode for all-or-nothing delivery.
Disable stream content before rolling back to local 0.10.0. The published
compatibility baseline remains 0.5.2.

## 0.10.0

Existing `withRedactedTelemetry({ adapter, request, response })` calls keep
their metadata defaults. Opt in with `extractMetadata: true` or use
`createTelemetryRedactor({ adapter }).redact({ request, response })`.
For equivalent manual metadata control set `extractMetadata: false` on the
factory. Move signals and report context to individual calls.

When switching to [run](../sdk/public-api.md#reusable-redactors), remove the
separate model invocation. The returned response is raw application data.
Pass only `redaction.telemetry` to `applyRedactionMetadata`. See the
[example](../../examples/telemetry-redactor.ts). Roll back to the one-shot
helper and caller-owned span writes before restoring local 0.9.0. The
registry compatibility baseline remains 0.5.2.

## 0.9.0

Add `"openai-responses"` to exhaustive switches on `RedactedTelemetryAdapter`.
Use this adapter for Responses item arrays. Keep `"openai-compatible"` for
Chat Completions and generic input. Previously, a generic input array was
one input boundary. With the new explicit selection, a developer message
uses system policy and each function call parses its own JSON arguments.
Review field rules relative to each part or arguments root before switching.

The new helpers are available from the package root and `/openai-compatible`.
See [the example](../../examples/openai-responses.ts) and
[accepted shapes](../adapters/openai-compatible-shape.md#responses-projections).
Default detectors, replacement tokens and existing adapter selection are unchanged.
For rollback disable Responses content export before returning to local 0.8.0.
The published compatibility baseline remains 0.5.2.

## 0.8.0

The four default detectors and existing text tokens stay unchanged. The
new optional detector names and fixed structural reasons expand the
`BuiltInDetectorName` and `RedactionReason` unions. Update exhaustive switches.
Profiles and inline options accept field rules and scope policies. See the
public API and `examples/structural-policy.ts` for the matching boundaries.

Previously, a numeric tool field was always typed as a number. A whole-field
rule can now replace it with a string marker. JSON and provider helper
results retain the inferred input shape for statically plain options.
Structural policies and broadly annotated options or profiles now return an
`unknown` success value. Narrow this value before use, or use `satisfies
RedactionOptions` instead of a broad annotation for a plain configuration.
Array accessors and sparse arrays fail closed. No raw input should be used
as a fallback. Rolling streams reject new detectors and structural policies.
Use final-flush text for optional detectors and adapters for scoped policies.

To roll back, remove new options and restore the previous local 0.7.0 build
and lockfile. Disable exports relying on structural rules first. Registry
compatibility remains pinned to the latest published baseline, 0.5.2.

## 0.7.0

Built-in and profile-backed redaction now reuse validated detector plans.
Inline operations capture custom detector methods at the first detector pass
and use those methods for the rest of the traversal, including both sides of
an SDK call. Previously, a detector edited during traversal could change the
next field. Supply a fresh configuration on the next operation to change
policy. Profiles still capture methods at creation. Caller-owned detector
state remains the caller's responsibility.

No export, default detector, replacement token or limit changes are required.
The 0.6.0 changes below also apply when upgrading from the last published
baseline, 0.5.2. To roll back locally, restore the prior 0.6.0 build and
lockfile. Registry users can pin 0.5.2 with the accounting caveats below.

## 0.6.0

Each operation now charges detector candidates before resolving overlaps.
A request and its response share one budget, including nested tool arguments.
For example, two fields with two same-start candidates each used to fit a
limit of three when each field produced one replacement. Now the second
field fails with `max_total_detections_exceeded` before replacement. The
failure report counts only completed replacements, so counts on failed
traversals may be lower. Review overlapping detectors before adjusting limits.
Rolling streams also charge every candidate across flushes.

The SDK gives `onReport` independent snapshots. Previously, editing callback
arguments could change the returned result. Apply caller-specific changes
to a local copy instead. Throwing SDK option accessors now produce structured
failures even after an asynchronous boundary. Public exports, types, default
detectors and replacement tokens are unchanged.

To roll back, pin 0.5.2 and restore the previous lockfile. This restores
the earlier accounting and shared callback references.

## 0.5.2

The default OpenTelemetry GenAI mapping provenance now pins upstream commit
`150760c6252a4bb63c49c9915bad11997d316a15`. The three reviewed upstream
commits changed only dependency manifests and lockfiles under reference
scenarios; semantic-convention definitions and the six official attributes
emitted by the mapper are unchanged. Mapper option and output shapes remain
compatible, while the observable semconv label and source URL identify the new
audited snapshot.

## 0.5.1

Credential-shaped detector IDs and telemetry labels now also reject GitLab PAT,
PyPI token, and compact JWT shapes. The release contract scans the final built
`dist/` package in addition to source and documentation surfaces.

The built-in rolling stream avoids rescanning its retained buffer when an
appended chunk contains no whitespace, because that chunk cannot introduce a
new reviewed flush boundary. Retention, fail-closed limits, bearer context, and
final output semantics are unchanged. Public exports and option shapes are
unchanged.

## 0.5.0

The package adds `createBuiltInRollingTextStreamRedactor`,
`BuiltInRollingTextStreamOptions`, `RollingTextStreamChunk`, and
`RollingTextStreamRedactor` from the root and `./core` exports. This opt-in
helper may emit redacted content before close only through reviewed whitespace
boundaries. It retains bearer-scheme context and final-flushes the remaining
suffix.

The rolling helper rejects custom detectors, reusable profiles, and empty
built-in selection with `invalid_redaction_options`. Long whitespace-free
segments fail at `maxStreamBufferLength` instead of using a guessed fixed
holdback. Concurrent `push()` or `close()` calls fail closed with the new
`stream_operation_in_progress` code, and cumulative limits do not restart after
each flush.

Existing `createBufferedTextStreamRedactor` behavior is unchanged and remains
the required path for custom detectors and profiles. OpenAI-compatible stream
events and SDK streaming remain metadata-only.

## 0.4.0

The package adds the explicit `./anthropic-messages` export with
`redactAnthropicMessagesRequest`, `redactAnthropicMessagesResponse`,
`AnthropicMessagesOptions`, and `AnthropicMessagesRedactionOptions`.
`withRedactedTelemetry` now accepts `adapter: "anthropic-messages"` and the
optional `anthropicMessages.redactToolNames` policy.

The adapter supports top-level system prompts, string and text-block message
content, assistant `tool_use.input`, and user `tool_result.content`. Unknown or
unreviewed block types fail closed with `unsupported_provider_shape`; callers
that need image, document, search-result, thinking, or server-tool blocks should
keep those payloads out of telemetry until a later adapter contract adds them.

Existing OpenAI-compatible APIs remain source-compatible. Adapter-specific SDK
option bags are now rejected when used with the other provider adapter instead
of being silently ignored.

## 0.3.1

The default OpenTelemetry GenAI mapping provenance now pins upstream commit
`c26a2c21d1ee70d5231bd440c7b48d3c94ee506a`. The reviewed upstream range did
not change the six official attributes emitted by the mapper, so mapper option
and output shapes are unchanged. The observable
`genai_redactor.otel.genai.semconv.label` and source URL now identify the new
snapshot.

The scheduled drift workflow now writes a job summary, reopens the single drift
review issue when drift returns, and closes that issue after the pin catches up.

## 0.3.0

The OpenTelemetry GenAI mapper now pins its Development provenance to upstream
commit `93a59e48a9b4ea162a4d76edac4ace2d415a759e` instead of moving `main`.
`gen_ai.usage.input_tokens` and `gen_ai.usage.output_tokens` now reject values
that are not non-negative safe integers. The upstream snapshot does not define
`gen_ai.usage.total_tokens`, so a valid `tokenUsage.totalTokens` value now maps
to `genai_redactor.usage.total_tokens`. Mapper function signatures are unchanged.

## 0.2.7

The release workflow now submits packages through npm staged publishing instead
of moving `latest` directly. It runs the pinned `0.2.6` baseline and current
packed-artifact consumer fixture before staging. A maintainer must approve the
stage with npm 2FA, then rerun the tag workflow to verify the exact public
registry version. Package exports and runtime behavior are unchanged.

## 0.2.6

Consumer compatibility automation now verifies the pinned `0.2.5` npm baseline
and the current packed artifact with one TypeScript declaration and ESM runtime
fixture. Pull requests and `main` run the current-tarball matrix; releases rerun
it against the exact published version. Public package behavior is unchanged.

## 0.2.5

Lossless JSON tool-argument reconstruction now applies all changed string tokens
in one forward pass instead of repeatedly copying the whole payload. A bounded
valid and invalid JSON corpus covers numeric forms, escapes, decoded duplicate
keys, and maximum-default-array redaction without changing the public API.

## 0.2.4

Malformed OpenAI-compatible JSON string tool arguments now fail closed with
`malformed_tool_arguments` and return no redacted provider payload. The previous
whole-string fallback could not reliably inspect escaped values inside malformed
JSON.

Buffered stream lifecycle misuse now has dedicated safe errors. `push()` after
close returns `stream_closed`, while repeated `close()` returns
`stream_already_closed`. A rejected push does not replace the terminal closed
state.

## 0.2.3

OpenAI-compatible JSON string tool arguments no longer pass numeric values
through JavaScript `number` conversion. The adapter now replaces only redacted
string tokens in the original JSON, preserving large integers, decimal and
exponent spellings, whitespace, and unchanged string escapes. Duplicate object
keys now fail closed so no shadowed or escaped value can bypass structured
inspection.

## 0.2.2

JSON-like traversal now accepts only JSON-serializable primitives and plain data
records. Object keys count toward the total string budget, key limits are checked
before values are read, and symbol keys, accessors, non-enumerable properties,
functions, `bigint`, `undefined`, and non-finite numbers fail closed. Own
`__proto__` data properties no longer change the output prototype.

Detector results are normalized from own data properties before range and reason
validation. Hostile accessors, oversized raw result arrays, and abort races now
produce safe failures without propagating detector exception text. Credential-
shaped detector IDs and telemetry labels are dropped or rejected.

OpenAI-compatible allowlisted metadata now receives runtime type validation, and
symbol or accessor properties fail closed instead of surviving a clone. SDK
`onReport` callbacks may return a promise; rejections add
`report_callback_failed` while preserving the redacted result. Release tags must
point to commits reachable from `main`.

## 0.2.1

OpenAI-compatible request and response helpers and the SDK
`withRedactedTelemetry` wrapper now accept profile-backed operations. This lets
applications create one validated policy and reuse it across core, adapter, and
SDK boundaries without rebuilding detector arrays for each call.

Inline operation options are now validated as a closed shape. JavaScript callers
with unknown option keys, malformed limits, invalid abort signals, or non-function
replacement policies receive `invalid_redaction_options` instead of having those
values silently ignored. TypeScript callers already matching `RedactionOptions`
need no change.

Core, adapter, SDK, and OpenTelemetry mapping boundaries now convert getter,
proxy, iterator, and detector-metadata inspection failures into safe results
without propagating original exception text. Profiles also snapshot detector
IDs, reasons, and function references, so replacing those properties after
profile creation no longer changes the validated policy.

OpenAI-compatible `response_format` and `usage` objects now pass through
JSON-like redaction instead of being copied as trusted metadata. Present
non-object values fail closed as unsupported shapes. The OpenTelemetry mapper
also allowlists report status and warning codes; unknown runtime values are
dropped rather than copied to telemetry attributes.

`maxTotalDurationMs` now uses one deadline across every field in an
OpenAI-compatible request or response and across both halves of an SDK
request/response operation. Earlier adapter calls effectively restarted this
budget for each nested core redaction.

`maxTotalDetections` and `maxDetectorRuns` now follow the same cumulative adapter
and SDK scope. A later field or response cannot reuse detection or detector-run
budget already consumed by earlier content.

Core reports now include safe `nodesVisited` and `stringCodeUnits` counters under
`timings`. Adapters use these counters to make `maxTotalNodes` and
`maxTotalStringLength` cumulative across fields and SDK request/response pairs.

## 0.2.0

`createRedactionProfile(config)` adds an immutable, reusable core policy for
detector selection, limits, and replacement behavior. Profile creation returns a
discriminated result and fails with `invalid_redaction_profile` when static
composition is unsafe.

Existing `RedactionOptions` calls remain compatible. Core callers may opt in by
passing `{ profile, signal? }` to `redactText`, `redactJsonLike`,
`redactToolArguments`, or `createBufferedTextStreamRedactor`. A profile-backed
operation cannot also override detectors, limits, or replacement behavior.

Profiles do not resolve partial detector overlaps. Callers with wider
field-level custom detectors should create a custom-only profile with
`builtInDetectors: false` instead of combining those detectors with overlapping
built-ins.

## 0.1.9

`createBufferedTextStreamRedactor(options)` is now available from the root and
`./core` exports. It is an explicit, provider-agnostic buffered streaming
prototype: `push(chunk)` returns omitted-content metadata only, and `close()`
redacts the complete buffered text before returning content.

`RedactionLimits.maxStreamBufferLength` bounds buffered UTF-16 code units for
this helper. Exceeding it fails closed with
`max_stream_buffer_length_exceeded`. OpenAI-compatible streaming adapters remain
metadata-only by default and continue to emit `streaming_content_omitted`.

## 0.1.8

`RedactionLimits` now accepts `maxTotalDurationMs` to bound the whole redaction
operation. When the budget is exceeded, core APIs fail closed with
`max_total_duration_exceeded` instead of returning partially redacted content.
Async detectors receive the earlier of their per-detector deadline and the
remaining total-operation deadline. Synchronous detector and regex execution
cannot be preempted mid-call, so callers should continue to pair this limit with
string length, detector-count, detector-run, and regex-safety controls.

The executable examples now include request-only OpenAI-compatible wrapping,
request-plus-response wrapping with timing assertions, and tool-call argument
redaction with a report callback. All examples use fake `.invalid` or
`*_example` values and are validated by the package contract runner.

## 0.1.7

`RedactionReport` can now include a `timings` object with safe numeric summaries:
`durationMs`, `detectorDurationMs`, and `detectorRuns`. The OpenTelemetry mapper
exports these under `genai_redactor.redaction.*` attributes. These fields do not
include raw content, matched values, field paths, or detector IDs.

JSON-like traversal now reuses the first redacted clone for repeated references
to the same object. This avoids double-counting descendant redactions and avoids
spending detector budget twice on the same shared object. Circular references
still fail closed with `circular_reference`.

CI now validates Node.js `22.14.0` and `24.x`.

## 0.1.6

`maxDetectorRuns` is now reserved for cumulative detector executions during
JSON-like traversal. It is no longer interpreted by `redactText` as a detector
count limit. Use `maxDetectors` when callers need to cap how many detectors can
run for one text value or object-key safety check.

Partial overlaps from different detector starts now fail closed with
`overlapping_detection`. Same-start overlaps still keep the longest range and
report omitted shorter ranges as warnings.

The SDK now preserves successful redaction results when `onReport` throws and
adds a `report_callback_failed` warning. Built-in token detection and the
repository secret scanner also cover more common cloud, source-control, Google,
Slack, and HTTP auth token shapes without requiring live-looking fixtures.

## 0.1.4

`createRegexDetector(options)` is now a public helper for regex-backed custom
detectors. Callers can provide an `id`, custom `reason`, and `pattern` without
manually calculating whole-match ranges. Callers that need to redact only a
capturing group can pass `toDetection(match)` and return explicit UTF-16 code
unit ranges.

Regex-backed detectors should still use synthetic fixtures and avoid patterns
with catastrophic backtracking on untrusted prompt, completion, or tool-argument
text.

## 0.1.3

Custom detector ranges are now explicitly validated as JavaScript UTF-16 code
unit ranges. Valid ranges are half-open `[start, end)` offsets and must not
split a surrogate pair. A detector that returns a range inside a surrogate pair
now fails closed with `invalid_detection_range` instead of producing a malformed
redacted string.

Custom detectors that calculate offsets by Unicode code point, grapheme cluster,
or byte position should convert those offsets to UTF-16 code unit indices before
returning detections.
