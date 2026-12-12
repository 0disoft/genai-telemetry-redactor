# Public API

Status: Product-shaping
Repository Type: library

## Repository Type Contract

This repository type owns public API surface, package compatibility, semantic versioning, migration guidance, distribution artifacts, and consumer-facing deprecation policy.

## Source of Truth

- Product decision: expose redaction and telemetry mapping contracts, not a gateway or
  storage service.
- Technical owner: repository owner
- Related ADR: docs/adr/0001-initial-architecture-boundaries.md

## Required Decisions

- Public API ownership: `redactText` first, then prompt/completion/tool argument
  helpers, provider adapters, detector hooks, replacement-token configuration,
  redaction result reports, and OpenTelemetry metadata mapper helpers.
- Package boundary ownership: core redaction must stay provider-agnostic; adapters
  own provider shapes; OTel helpers own safe metadata mapping; SDK helpers own caller
  ergonomics only.
- Semantic versioning policy: detector defaults, replacement token categories, result
  field names, and mapper output shape are public contracts once released.
- Runtime and platform compatibility: Node.js `>=22.14.0` with ESM-only
  TypeScript output; APIs must avoid assuming a server, database, or telemetry
  backend.
- Package artifact and export surface: library package with documented exports only.
- Deprecation and migration policy: breaking output-shape or default-detector changes
  require migration notes and corpus examples.

## Initial API Shape

- Input: provider payloads, plain strings, message arrays, tool argument objects, and
  optional policy.
- Output: sanitized value, redaction report, warnings, and safe telemetry metadata.
- Default: content capture disabled and raw input never written to logs.

## Documented Export Inventory

<!-- public-api-inventory:start -->

### Export `.`

- `AnthropicMessagesOptions`
- `AnthropicMessagesRedactionOptions`
- `BufferedTextStreamChunk`
- `BufferedTextStreamRedactor`
- `BuiltInDetectorName`
- `BuiltInRollingTextStreamOptions`
- `ContentScope`
- `createBufferedTextStreamRedactor`
- `createBuiltInRollingTextStreamRedactor`
- `createWindowTextStreamRedactor`
- `WindowDetector`
- `WindowTextStreamRedactor`
- `createBuiltInDetectors`
- `createRedactionProfile`
- `describeRedactionProfile`
- `RedactionProfileDescription`
- `RollingRestriction`
- `createRegexDetector`
- `defaultReplacementToken`
- `Detection`
- `DetectionContext`
- `Detector`
- `Redacted`
- `migrateV0Policy`
- `FieldRule`
- `analyzeRedactionPolicy`
- `compareRedactionPolicies`
- `evaluateRedactionPolicy`
- `exportRedactionPolicy`
- `importRedactionPolicy`
- `RedactionPolicyDocument`
- `PolicySample`
- `PolicyQualitySample`
- `PolicyQualityThresholds`
- `FieldRuleDiagnostic`
- `RedactionPolicyAnalysis`
- `ScopePolicy`
- `applyRedactionMetadata`
- `mapRedactionReportToGenAIMetadata`
- `RedactionMetadataSpan`
- `OpenAICompatibleOptions`
- `OpenAICompatibleRedactionOptions`
- `OpenAICompatibleStreamRedactionMetadata`
- `OtelAttributeValue`
- `OtelGenAIAttributeMap`
- `OtelGenAIMetadata`
- `OtelGenAIMetadataMapper`
- `OtelGenAIMetadataOptions`
- `OtelGenAITokenUsage`
- `createTelemetryRedactor`
- `RedactedTelemetryAdapter`
- `RedactedTelemetryReportCallback`
- `RedactedTelemetryReportContext`
- `RedactionLimits`
- `RedactionOperationOptions`
- `RedactionOptions`
- `RedactionProfile`
- `RedactionProfileConfig`
- `RedactionProfileCreationResult`
- `RedactionProfileExecutionOptions`
- `RedactionReason`
- `RedactionReport`
- `RedactionResult`
- `RedactionTimings`
- `RedactionWarning`
- `RedactionWarningCode`
- `redactAnthropicMessagesRequest`
- `redactAnthropicMessagesResponse`
- `RegexDetectorOptions`
- `redactJsonLike`
- `redactOpenAICompatibleRequest`
- `redactOpenAICompatibleResponse`
- `redactOpenAICompatibleStreamEvent`
- `redactOpenAIResponsesRequest`
- `redactOpenAIResponsesResponse`
- `redactText`
- `redactToolArguments`
- `ReplacementTokenPolicy`
- `RollingTextStreamChunk`
- `RollingTextStreamRedactor`
- `SafeRedactionError`
- `SafeRedactionErrorCode`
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

### Export `./anthropic-messages`

- `AnthropicMessagesOptions`
- `AnthropicMessagesRedactionOptions`
- `redactAnthropicMessagesRequest`
- `redactAnthropicMessagesResponse`

### Export `./core`

- `BufferedTextStreamChunk`
- `BufferedTextStreamRedactor`
- `BuiltInDetectorName`
- `BuiltInRollingTextStreamOptions`
- `ContentScope`
- `createBufferedTextStreamRedactor`
- `createBuiltInRollingTextStreamRedactor`
- `createWindowTextStreamRedactor`
- `WindowDetector`
- `WindowTextStreamRedactor`
- `createBuiltInDetectors`
- `createRedactionProfile`
- `describeRedactionProfile`
- `RedactionProfileDescription`
- `RollingRestriction`
- `createRegexDetector`
- `defaultReplacementToken`
- `Detection`
- `DetectionContext`
- `Detector`
- `Redacted`
- `migrateV0Policy`
- `FieldRule`
- `analyzeRedactionPolicy`
- `compareRedactionPolicies`
- `evaluateRedactionPolicy`
- `exportRedactionPolicy`
- `importRedactionPolicy`
- `RedactionPolicyDocument`
- `PolicySample`
- `PolicyQualitySample`
- `PolicyQualityThresholds`
- `FieldRuleDiagnostic`
- `RedactionPolicyAnalysis`
- `ScopePolicy`
- `RedactionLimits`
- `RedactionOperationOptions`
- `RedactionOptions`
- `RedactionProfile`
- `RedactionProfileConfig`
- `RedactionProfileCreationResult`
- `RedactionProfileExecutionOptions`
- `RedactionReason`
- `RedactionReport`
- `RedactionResult`
- `RedactionTimings`
- `RedactionWarning`
- `RedactionWarningCode`
- `RegexDetectorOptions`
- `redactJsonLike`
- `redactText`
- `redactToolArguments`
- `ReplacementTokenPolicy`
- `RollingTextStreamChunk`
- `RollingTextStreamRedactor`
- `SafeRedactionError`
- `SafeRedactionErrorCode`

### Export `./openai-compatible`

- `OpenAICompatibleOptions`
- `OpenAICompatibleRedactionOptions`
- `OpenAICompatibleStreamRedactionMetadata`
- `redactOpenAICompatibleRequest`
- `redactOpenAICompatibleResponse`
- `redactOpenAICompatibleStreamEvent`
- `redactOpenAIResponsesRequest`
- `redactOpenAIResponsesResponse`

### Export `./otel`

- `applyRedactionMetadata`
- `mapRedactionReportToGenAIMetadata`
- `RedactionMetadataSpan`
- `OtelAttributeValue`
- `OtelGenAIAttributeMap`
- `OtelGenAIMetadata`
- `OtelGenAIMetadataMapper`
- `OtelGenAIMetadataOptions`
- `OtelGenAITokenUsage`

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

<!-- public-api-inventory:end -->

## Implemented Core Surface

- `redactText(input, options)`: async provider-agnostic text redaction.
- `createRedactionProfile(config)`: validates and snapshots one reusable core
  detector, limit, and replacement policy. Creation returns a discriminated
  result and fails with `invalid_redaction_profile` for unsafe static
  composition.
- `RedactionOperationOptions`: existing `RedactionOptions` or the mutually
  exclusive profile-backed `{ profile, signal? }` shape accepted by core
  redaction operations.
- Inline operation options reject unknown keys, malformed limits, non-function
  replacement policies, and invalid abort signals with
  `invalid_redaction_options` instead of silently falling back to defaults.
- `createBufferedTextStreamRedactor(options)`: explicit final-flush buffered
  stream redactor. `push(chunk)` omits intermediate content, and `close()`
  redacts the complete buffer before returning content. Calls to `push()` after
  close fail with `stream_closed`; repeated `close()` calls fail with
  `stream_already_closed`.
- `createBuiltInRollingTextStreamRedactor(options)`: built-in-only rolling
  helper that returns redacted content through proven whitespace boundaries,
  retains bearer-scheme context, and final-flushes the remaining suffix.
  Custom detectors, reusable profiles, empty built-in selection, retained
  buffer overflow, cumulative budget exhaustion, and overlapping operations
  fail closed without returning the retained suffix.
- `redactJsonLike(input, options)`: async JSON-like traversal that redacts string
  leaves and applies structural transformations when configured. Non-plain objects
  and content-bearing object keys fail closed instead of being coerced or echoed
  in warning paths.
- `RedactionLimits`: per-value and aggregate operation budgets for string length,
  object depth, object keys, array length, node count, redaction count, and
  detector count. JSON-like traversal additionally tracks cumulative detector
  executions with `maxDetectorRuns`, including object-key safety checks. Async
  detector duration can also be bounded with `maxDetectorDurationMs`, and the
  whole operation can be bounded with `maxTotalDurationMs`. Explicit buffered
  and rolling streaming can bound retained content with
  `maxStreamBufferLength`; rolling streaming also keeps total string,
  detection, detector-run, and duration budgets cumulative across flushes.
- `redactToolArguments(input, options)`: tool-argument redaction wrapper over
  JSON-like traversal.
- `createBuiltInDetectors(names)`: built-in detector construction.
- `createRegexDetector(options)`: helper for caller-owned regex detectors that
  defaults detections to whole-match UTF-16 ranges and allows explicit submatch
  range mapping.
- `defaultReplacementToken(reason)`: category-only replacement token policy.
  Unsafe custom reason labels fall back to a generic custom category instead of
  being echoed into redacted output.
- Public types for detectors, detections, warnings, reports, safe errors, and
  redaction results.
- `RedactionReport.timings`: safe numeric redaction metrics for operation
  duration, detector duration, detector run count, visited node count, and
  processed UTF-16 string code-unit count. Timings never include raw content,
  field paths, detector IDs, matched values, custom reason labels, or
  per-detector timing series.

## Implemented OpenAI-Compatible Adapter Surface

- `redactOpenAICompatibleRequest(input, options)`: structural request redaction for
  `messages`, `prompt`, and `input` fields without importing a provider SDK.
- `redactOpenAICompatibleResponse(input, options)`: structural response redaction
  for `choices`, completion text, message content, tool calls, and tool-call
  function arguments.
- `redactOpenAIResponsesRequest(input, options?)` and
  `redactOpenAIResponsesResponse(input, options?)` accept explicit Responses
  projections. Both use `OpenAICompatibleOptions` and the same structural
  result typing as the Chat helpers. See the [supported fields](../adapters/openai-compatible-shape.md#responses-projections).
- `redactOpenAICompatibleStreamEvent(input)`: metadata-only streaming helper that
  omits chunk content and emits `streaming_content_omitted`.
- `OpenAICompatibleOptions`: core redaction options plus explicit
  `redactToolNames` opt-in for tool names when caller policy treats names as
  content-bearing.
- `OpenAICompatibleRedactionOptions`: inline core options or the reusable
  profile-backed operation shape accepted by adapter request and response
  helpers.
- Malformed JSON string tool arguments fail closed with
  `malformed_tool_arguments` and return no provider payload.

## Implemented Anthropic Messages Adapter Surface

- `redactAnthropicMessagesRequest(input, options)`: structural request redaction
  for top-level `system`, message string content, `text` blocks, assistant
  `tool_use.input`, user `tool_result.content`, and content-bearing request
  metadata structures.
- `redactAnthropicMessagesResponse(input, options)`: structural response
  redaction for `text` blocks, assistant `tool_use.input`, and usage structure.
- The adapter has no Anthropic SDK dependency and owns no credentials, HTTP
  transport, retries, routing, telemetry export, or prompt storage.
- Tool names remain metadata by default and can be redacted through the explicit
  `redactToolNames` adapter policy.
- Unknown top-level fields, unknown content block types, role/block mismatches,
  accessors, symbols, and non-plain objects fail closed with
  `unsupported_provider_shape` and return no provider payload.
- Image, document, search-result, thinking, redacted-thinking, server-tool, and
  beta-only blocks are intentionally unsupported until dedicated fixtures and
  content policies are reviewed.

## Reusable SDK and span integration

- `createTelemetryRedactor(options)` exposes `redact` and `run` with independent
  call budgets. See [the SDK contract](../sdk/public-api.md#reusable-redactors).
- `applyRedactionMetadata(span, metadata)` validates mapped attributes and
  calls the caller's synchronous `setAttributes` method once. See the
  [writer contract](../otel/genai-mapping-policy.md#optional-span-writer).

## Implemented OpenTelemetry Metadata Surface

- `mapRedactionReportToGenAIMetadata(report, options)`: metadata-only mapper from
  redaction reports and safe GenAI metadata candidates to an attribute object.
- The mapper emits official OpenTelemetry GenAI attributes for operation,
  provider, request model, response model, and non-negative integer input/output
  token usage.
- `providerName` describes the actual provider, not the adapter shape. Callers
  should use the upstream well-known provider value when one applies.
- The mapper emits library-specific redaction, content-capture, semconv-source, and
  latency attributes under `genai_redactor.*`.
- Explicit or extracted total token usage is emitted as
  `genai_redactor.usage.total_tokens`; the pinned upstream convention does not
  define `gen_ai.usage.total_tokens`.
- Unsafe label-like metadata values are dropped and counted instead of exported.
- Warning paths, detector IDs, raw provider payloads, prompt text, completion text,
  tool arguments, credentials, and span writer objects are outside the mapper API.

## Stream observability in 1.8

`TelemetryStreamOptions` and `ProgressiveStreamOptions` accept `extractUsage`
and `streamDiagnostics`. Optional `RedactionTimings.stream` carries numeric
aggregates. See the [SDK contract](../sdk/public-api.md#stream-observability-in-18)
and [OTel policy](../otel/genai-mapping-policy.md#stream-observability-in-18).

## Stream consumers in 1.6

The package root and SDK expose `progressiveStreamOptions`,
`completedTelemetryParts` and an optional second parameter on
`collectTelemetryStream`. See [consumer contracts](../sdk/public-api.md#stream-consumers-in-16)
for ordering, cumulative limits, cleanup and late errors.

## Provider stream interface

The factory also exposes `stream(events, options?)` and the SDK exports
`TelemetryStreamOptions`, `TelemetryStreamEvent` and `TelemetryStreamPart`.
The [SDK contract](../sdk/public-api.md#provider-streams) defines opt-in modes.
Since 1.7 the Responses adapter accepts projected text and function events
in atomic and independent progressive modes. See [Responses streams](../sdk/public-api.md#responses-streams-in-17).
The standalone OpenAI stream event helper remains metadata-only.

## Implemented SDK Surface

- `withRedactedTelemetry(options)`: explicit-adapter helper that combines
  OpenAI-compatible or Anthropic Messages redaction and OTel metadata mapping.
- The helper returns redacted request/response payloads only when every requested
  redaction step succeeds.
- On failure, the helper returns safe metadata, report, warnings, and safe error
  details without returning partial payloads.
- Unknown adapter names from untyped callers return a safe failure, and
  adapter-specific option bags cannot override core detector policy.
- The helper accepts optional report callbacks that receive reports and metadata
  only. Callback exceptions are converted to a `report_callback_failed` warning
  so redacted payloads are not discarded after successful redaction.

## Review Blockers

- Public exports change without semver and migration notes.
- Compatibility claims lack runtime or consumer evidence.
- Package artifacts drift from documented public API.
- API examples include real secrets or private customer text.
- Core APIs accept provider SDK objects, telemetry exporters, or raw span writers
  directly.


## Output types in 1.0.0

Plain JSON and provider calls return `RedactionResult<Redacted<T>>`.
String literals, template strings and branded strings widen to string at
every level. The application owns the original model result. Do not pass
telemetry projections back as model requests. For versioned inline literal
field rules, `redactJsonLike` infers keys removed from objects, possible
string replacements and compacted array element types. Dynamic policies,
structural profiles and provider-specific structural transformations
can return unknown. Narrow the projected data before use.

## Structural policies in 1.0.0

`RedactionOptions` and `createRedactionProfile` accept `fieldRules` and
`scopes`. Each `FieldRule` has a nonempty path and an action. Paths start
at the JSON value supplied to core, or the structured content, metadata
value or tool argument submitted by an adapter. They do not address an
entire provider envelope. Each string segment matches a case-sensitive
property. An integer selects an array index. `"*"` matches one property
or array item. Recursive wildcards and expressions are unsupported.
Use at most 256 rules with 64 segments each and up to 256 UTF-16 code
units per nonempty name. Paths remain internal.

Field `redact` replaces the selected value with `[REDACTED:field]`.
`mask` keeps the key or position and writes `[REDACTED:omitted]`.
Both markers bypass the replacement callback. With `policyVersion: 1`,
`omit` removes the key or array element. Array rules always use original
indexes. Unversioned omit is rejected. Use `migrateV0Policy(options)` once
to convert legacy omit actions to mask before creating a profile. It
rejects already versioned configurations and invalid structural rules.

The outermost matching rule wins. At one path omit takes precedence over
mask, then redact. Each match consumes one detection. Masked and omitted
values both count as `omitted` for existing OTel dashboards. Hidden trees
are still validated without sending their content to detectors.

Scope `redact` uses normal field and detector processing. Scope `mask`
or `omit` wins before field rules. When `redactToolArguments` omits the
root, success has `omitted: true` and no value property. Check
`"omitted" in result` before consuming a successful tool result. The five
`ContentScope` values are `system`, `input`, `output`, `tool_arguments` and
`tool_result`. `redactToolArguments` supplies `tool_arguments`. Generic
`redactJsonLike` has no inferred scope. Plain text and buffered text have
no fields or scopes. Use a provider adapter when relying on message roles.
A policy without detectors must include a field rule or a masked or omitted scope
to form a profile. Only explicitly selected boundaries are protected in
such a profile.

`builtInDetectors` replaces the selection. The original four detectors are
still the default. Optional names are `jwt`, `phone`, `payment_card` and
`ip_address`. See `docs/library/detector-contract.md` for matching limits.

### Field rule analysis in 1.4

Call `analyzeRedactionPolicy(config)` from the root or core entry point
with the same configuration accepted by `createRedactionProfile`.
The synchronous `RedactionPolicyAnalysis` result has `ok: true` with
`value.ruleCount` and `value.diagnostics` or `ok: false` with a safe
error. No detector or replacement callback runs during analysis.

Each `FieldRuleDiagnostic` contains a code and two zero-based indexes
into the supplied fieldRules array. The first related rule in input order
is reported once per code per rule. No paths or field names are included.

| Code | Meaning of ruleIndex and relatedRuleIndex |
| --- | --- |
| duplicate_rule | An earlier rule has the identical path and action. |
| conflicting_actions | An earlier rule has the identical path and a different action. |
| shadowed_rule | A shorter rule covers every match of this path, regardless of declaration order. |

A wildcard in the shorter rule covers one segment. A specific segment
cannot cover a wildcard. Partial overlaps and scope-specific hiding are
outside the analysis. Findings are advisory and never alter execution
order, profile validity, report warnings or telemetry.

### Scoped detectors and profile descriptions in 1.5

A `ScopePolicy` with action `redact` can specify `additionalBuiltIns`.
The validated list accepts up to 256 entries. Duplicate names and built-ins
already selected globally run once. Additions retain declaration order.
Mask and omit reject additions. Use only built-in names. A custom detector
with a colliding ID cannot stand in for a built-in.

Call `describeRedactionProfile(profile)` from the root or core entry point
with a profile returned by this library instance. Invalid handles throw a
fixed TypeError. The frozen `RedactionProfileDescription` returns the
effective policy version (1), base `detectorCount`, `fieldRuleCount`,
`scopeDetectorCounts` for all five content scopes, `rollingEligible`
and a frozen list of `restrictions`. Suppressed scopes have zero runs.
No field names, patterns, custom labels or callbacks appear in the result.

Eligibility describes Chat output only. Each `RollingRestriction` identifies
one reason for whole-choice processing.

| Code | Meaning |
| --- | --- |
| custom_detector | Output uses a caller-supplied detector. |
| unsupported_builtin | An output detector requires complete text. |
| structural_policy | A field rule is configured or output is suppressed. |
| custom_replacement | Replacement uses a caller callback. |
| no_output_detectors | Output has no active detectors. |

See [profile rolling](../sdk/public-api.md#profile-rolling-in-15) for activation.

## Policy tools in 1.9

The root and `genai-telemetry-redactor/core` entries expose four functions.
Use only synthetic fixtures. Keep samples and registered detector code
stable while evaluating. These APIs operate on JSON-like content with
optional scope, before provider-specific envelope handling.

### Portable profiles

- `exportRedactionPolicy(profile)` produces a detached
  `RedactionPolicyDocument`. It records version 1, the resolved built-in
  selection in priority order, field rules, scopes, limits and up to 256
  custom detector IDs. Custom replacement functions cannot be exported.
  Treat rule paths and detector IDs as configuration data. Keep documents
  out of logs and telemetry.
- `importRedactionPolicy(document, registry?)` accepts an already parsed
  [v1 JSON object](redaction-policy.schema.json) and returns a prepared
  profile. Pass trusted local Detector objects as an array for detectorIds.
  Unknown or duplicate IDs, unknown settings, functions, accessors and
  inline patterns are rejected. No module loading or regex compilation is
  driven by document text. Registry code stays in the application.
- Both functions throw TypeError on unsupported policies. The schema
  checks structure. Runtime profile validation also enforces label safety,
  detector conflicts, effective detector limits and nonempty policies.
  JSON Schema string lengths count Unicode code points, while runtime
  path limits count UTF-16 units. Version 1 omit deletes a field or item.
  Convert unversioned legacy rules with migrateV0Policy before export.

### Comparing changes

`compareRedactionPolicies({baseline, candidate, samples})` takes prepared
profiles and a nonempty array of `PolicySample` objects. Each sample has
input and optional scope. Every profile and sample pair receives a fresh
execution budget. Comparison uses the same traversal, overlap resolution
and structural actions as production redaction.

- sampleCount includes all fixtures. failedSamples counts pairs with either
  side failing, with separate baselineFailures and candidateFailures.
  Failed pairs are excluded from change counts. detectorRunsDelta counts
  actual runs on all attempts, candidate minus baseline.
- changedSamples counts differences in successful outputs or edits.
  addedRedactions and removedRedactions count changes by input position
  and action, or by input position, UTF-16 range and reason. A replacement
  text change can affect output without changing edit counts.
- addedOmissions and removedOmissions count actual deleted locations.
  A move from mask to omit replaces one action and adds one omission.
  A deleted subtree counts once at its root.

### Quality gates

`evaluateRedactionPolicy({profile, samples, thresholds})` requires at
least one assertion per `PolicyQualitySample`. Choose expectedOutput for
exact deep equality, expectedOmissions for the number of actual deletions,
or expectedRootOmitted for a scope-level removal. For a string input,
expectedRanges checks the selected detections in increasing order by
start, exclusive end and reason. Offsets use UTF-16 boundaries. Use an
empty array for a negative example. For nested content, check the whole
expected output and deletion count.

The result contains passed, sampleCount, failedSamples, outputMismatches,
omissionMismatches, rangeSamples and ranges. Ranges are null without
successful annotated samples. Otherwise the result aggregates true and
false positives, false negatives, precision, recall and F1 across those
samples. An empty denominator contributes 1 to precision or recall.
`PolicyQualityThresholds` defaults to minPrecision and minRecall of 1,
maxOutputMismatches and maxOmissionMismatches of 0. Any execution failure
fails the gate. Invalid settings or samples reject with TypeError.

Both evaluators reject custom detectors and replacement callbacks unless
allowCustomCode is explicitly true. Trusted callbacks can observe input
and have side effects. Neither evaluator persists inputs or returns sample
outputs, field names, individual ranges, reasons or detector IDs.

### Repository CI

Run `pnpm run policy-quality examples/policy-quality.json` from a checkout.
The [example suite](../../examples/policy-quality.json) contains a policy
document, samples and optional thresholds. Include a baseline document to
add comparison. Optional comparisonLimits can cap maxChangedSamples,
maxAddedRedactions, maxRemovedRedactions, maxAddedOmissions and
maxRemovedOmissions. Unspecified change limits are unrestricted. Either
profile failing a comparison fails the suite. The CLI accepts declarative
policies without custom code and prints one aggregate JSON object to stdout.
Exit codes are 0 for pass, 1 for a failed gate and 2 for invalid or unreadable
input. Installed consumers can use the [API example](../../examples/policy-tools.ts).

### Anthropic projections in 1.10

The Messages adapter accepts `extendedBlocks: "omit"` for a [lossy telemetry projection](../adapters/anthropic-messages-shape.md#optional-block-omission-in-110).
The result value is unknown when this option is enabled. Omit the option to retain default rejection.

### Fixed-width custom streaming in 1.10

`createWindowTextStreamRedactor(detector, signal?)` takes one `WindowDetector`
with a safe id, a `custom:` reason, an integer width (1–128 Unicode code
points) and a synchronous pure `matches(window)` predicate. Invalid settings
throw TypeError. The returned `WindowTextStreamRedactor` has synchronous
`push(string)` and `close()` methods returning a redaction result for a rolling
chunk. Counts describe that call. No built-ins or batch profiles run here.
See [ADR 0024](../adr/0024-window-detectors.md) for overlap and release rules.
Chunks over 4096 UTF-16 units fail with max_string_length_exceeded. Input
or output over one million units fails with max_total_string_length_exceeded.
Create a fresh instance after failure or close.
