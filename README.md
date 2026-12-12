# GenAI Telemetry Redactor

Status: Active
Scope: backend
Repository Type: library
Addons: sdk

GenAI Telemetry Redactor is a library and SDK surface for redacting sensitive content
from LLM telemetry before it reaches logs, spans, events, or observability backends.

The project focuses on prompt, completion, and tool-argument boundaries. It keeps
content capture off by default, maps safe metadata to OpenTelemetry GenAI conventions,
and reports redaction counts and reasons without preserving raw user content.

## Install

```sh
npm install genai-telemetry-redactor
```

## Quick Start

```ts
import { withRedactedTelemetry } from "genai-telemetry-redactor";

const result = await withRedactedTelemetry({
  adapter: "openai-compatible",
  request: {
    model: "model_example",
    messages: [
      {
        role: "user",
        content: "Contact user@example.invalid with token_example_value",
      },
    ],
  },
  telemetry: {
    operationName: "chat",
    providerName: "openai",
    requestModel: "model_example",
  },
});

if (!result.ok) {
  throw new Error(result.error.code);
}

console.log(result.value.redactedRequest);
console.log(result.value.telemetry.attributes);
```

The helper returns redacted request and response payloads plus metadata-only
telemetry attributes. It does not call a model provider, own credentials, export
spans, store prompts, or guarantee perfect sensitive-data detection.

## Reuse a redactor across calls

```ts
import { createTelemetryRedactor, applyRedactionMetadata } from "genai-telemetry-redactor";

const redactor = createTelemetryRedactor({
  adapter: "openai-compatible",
  telemetry: { providerName: "openai" },
});

const { response, redaction } = await redactor.run({
  request,
  execute: () => clientCall(request),
});
applyRedactionMetadata(span, redaction.telemetry);
```

Keep the original `response` in your application. Never log the combined
result. Use `redactor.redact({ request, response })` for an existing pair.
The factory extracts model labels and token counters by default. Only use
trusted model names or set `extractMetadata: false`. See the [SDK contract](docs/sdk/public-api.md#reusable-redactors)
and [runnable example](examples/telemetry-redactor.ts).

## Add detection by content scope

In 1.5, add detectors to a specific scope and inspect the resulting profile
without processing a payload. This example keeps the four defaults on Chat
output and adds IP detection only for tool arguments.

```ts
import { createRedactionProfile, describeRedactionProfile } from "genai-telemetry-redactor";

const prepared = createRedactionProfile({
  scopes: {
    tool_arguments: { action: "redact", additionalBuiltIns: ["ip_address"] },
  },
});
if (!prepared.ok) throw new Error(prepared.error.code);
const plan = describeRedactionProfile(prepared.value);
// plan.scopeDetectorCounts.tool_arguments === 5
// plan.rollingEligible === true
```

Pass the profile under `redaction: { profile: prepared.value }` when creating
a redactor. Set `profileRolling: true` on independent progressive Chat
streams to release eligible output prefixes. See the
[example](examples/provider-stream.ts) and [fallback rules](docs/sdk/public-api.md#profile-rolling-in-15).

## Check field rules before deployment

In 1.4, use `analyzeRedactionPolicy` to check a profile configuration
without submitting content. The diagnostics use zero-based rule indexes.

```ts
import { analyzeRedactionPolicy } from "genai-telemetry-redactor";

const result = analyzeRedactionPolicy({
  policyVersion: 1,
  fieldRules: [
    { path: ["items", "*"], action: "omit" },
    { path: ["items", 0, "note"], action: "redact" },
  ],
});
if (!result.ok) throw new Error(result.error.code);
// Rule 1 is shadowed by rule 0.
console.log(result.value.diagnostics);
```

Reuse a profile across requests to amortize the cost of indexing paths.
See [field rule analysis](docs/library/public-api.md#field-rule-analysis-in-14).

## Policy checks

In 1.9, compare two prepared profiles before deploying a policy change.
Use synthetic samples. The result contains aggregate counts only.

```ts
import { compareRedactionPolicies, importRedactionPolicy } from "genai-telemetry-redactor";

const baseline = importRedactionPolicy({ policyVersion: 1 });
const candidate = importRedactionPolicy({
  policyVersion: 1,
  fieldRules: [{ path: ["internal"], action: "omit" }],
});
const review = await compareRedactionPolicies({
  baseline, candidate, samples: [{ input: { internal: 7 } }],
});
if (review.failedSamples || review.removedRedactions) throw Error("Review required");
```

See the [policy tools](docs/library/public-api.md#policy-tools-in-19),
[JSON Schema](docs/library/redaction-policy.schema.json) and
[quality example](examples/policy-tools.ts). In a checkout run
`pnpm run policy-quality examples/policy-quality.json` for a CI gate.

## Provider streams

```ts
for await (const event of redactor.stream(events, { mode: "atomic" })) {
  if (event.type === "complete" || event.type === "error") {
    applyRedactionMetadata(span, event.telemetry);
  }
}
```

Pass decoded Chat Completions, projected Responses or Anthropic Messages events. Omit mode
for metadata only. Atomic mode emits validated parts before a metadata-only terminal event.
Use `collectTelemetryStream` to assemble parts. Progressive mode defaults to single-choice Chat text. In 1.1, use
`{ mode: "progressive", progressiveParts: true }` for interleaved Chat
choices, completed tool calls and Anthropic content blocks. Track each
part separately. A subsequent error cannot retract earlier deltas.
In 1.2, add `incrementalToolArguments: true` to parse tool JSON as
fragments arrive. Detection and output still wait for the tool to close.
Use `maxActiveParts` and `maxPendingOutputLength` to limit concurrent
parts and the redacted output queued for a single provider event.
In 1.7, `openai-responses` accepts [projected events](docs/adapters/openai-compatible-shape.md#responses-event-streams)
for assistant text and function arguments. Choose `{mode:"atomic"}` for
whole-response validation or `progressiveStreamOptions()` for delivery
at each validated output item. See [the stream example](examples/responses-stream.ts).
See [stream modes](docs/sdk/public-api.md#provider-streams) and
[the runnable example](examples/provider-stream.ts).

In 1.6, use `progressiveStreamOptions({ maxActiveParts: 8, maxPendingOutputLength: 65536 })`
to enable independent delivery and incremental tool parsing. Pass
`{ maxCollectedParts: 100, maxCollectedLength: 1_000_000 }` as the second
argument to `collectTelemetryStream` to cap total parts and redacted UTF-16
units. Overflow rejects with `RangeError`. For early delivery, iterate
`completedTelemetryParts(stream)` and handle each part in closing order.
Always check the terminal event for a late failure.

In 1.8, opt into provider usage and aggregate stream diagnostics independently.
Explicit counters take precedence. Missing totals stay absent.

```ts
const stream = redactor.stream(events, {
  extractUsage: true,
  streamDiagnostics: true,
});
for await (const event of stream) {
  if (event.type === "complete" || event.type === "error") {
    applyRedactionMetadata(span, event.telemetry);
  }
}
```

This example keeps content capture disabled. See [measurement boundaries](docs/sdk/public-api.md#stream-observability-in-18).

## OpenAI Responses

Use `adapter: "openai-responses"` for text messages, function calls and
function results in Responses item arrays. Pass only a [supported projection](docs/adapters/openai-compatible-shape.md#responses-projections).
Full SDK objects, unknown fields and unsupported media can fail validation.
On failure omit content. Never log the original payload as a fallback.
See [the executable SDK example](examples/openai-responses.ts).

## Limit and Report Notes

`maxDetectors` limits how many detectors may run for one text or object-key
check. `maxDetectorRuns` limits cumulative detector executions during JSON-like
traversal, including object-key safety checks. `maxTotalDurationMs` bounds the
whole redaction operation and fails closed with `max_total_duration_exceeded`
when the budget is exceeded.

`createBufferedTextStreamRedactor` is an explicit final-flush streaming helper.
It buffers string chunks, omits content from intermediate `push(chunk)` results,
and returns redacted content only from `close()`. OpenAI-compatible streaming
adapters remain metadata-only by default.

`createBuiltInRollingTextStreamRedactor` is a lower-latency core-only helper for
the reviewed built-in detectors. It flushes redacted text only through safe
whitespace boundaries, retains bearer-scheme context, and buffers long
whitespace-free segments. It rejects custom detectors and profiles; those still
require the final-flush helper. Await every `push()` and `close()` call because
overlapping operations fail closed.

Redaction reports may include numeric `timings` such as operation duration,
detector duration, and detector run count. These metrics are safe summaries only:
they do not include matched values, raw content, detector IDs, or field paths.

`onReport` callback failures do not discard already redacted results. The SDK
returns a `report_callback_failed` warning so callers can observe the callback
failure without exporting partial or raw payloads.

Custom regex detectors should follow
`docs/security/custom-regex-redos-guidance.md`. Length limits and async detector
timeouts are guardrails, but synchronous JavaScript regex evaluation cannot be
preempted once a backtracking-heavy pattern is running.

## Reusable Redaction Profiles

`createRedactionProfile(config)` validates and snapshots one reusable core
policy. A successful profile can be passed to `redactText`, `redactJsonLike`,
`redactToolArguments`, and `createBufferedTextStreamRedactor` as
`{ profile, signal? }`. Profile-backed operations reject per-call detector,
limit, or replacement overrides.

Profile creation fails safely with `invalid_redaction_profile` for an empty
effective policy, duplicate detector IDs, invalid limits, or a
`maxDetectors` value below the configured detector count. Profiles preserve the
existing fail-closed overlap policy; they do not add detector priority or
automatically disable built-ins when custom detectors are present.

## Structural masking

```ts
const profile = createRedactionProfile({
  fieldRules: [{ path: ["items", "*", "note"], action: "redact" }],
  policyVersion: 1,
  scopes: { system: { action: "omit" } },
  builtInDetectors: ["email", "bearer_token", "api_key", "url", "ip_address"],
});
```

Paths are relative to the structured value, including decoded tool arguments.
In v1, omit removes selected data. Use mask for the legacy fixed marker.
Read the [1.0 migration guide](docs/library/migration-guide.md#100) before upgrading.
The optional detectors are JWT shapes, international phone numbers, Luhn-checked
card numbers and IPv4. See [the runnable example](examples/structural-policy.ts)
and [policy boundaries](docs/library/public-api.md).

## Source Files

- AGENTS.md: agent working rules
- CHECKLIST.md: checklist router
- VALIDATION.md: validation names and reporting requirements
- LICENSE: Apache-2.0 license
- SECURITY.md: security reporting and fixture safety policy
- .agents/context-map.md: agent route map
- docs/: design, operations, architecture, and engineering standards
- docs/product/02-spec.md: durable product contract
- docs/library/public-api.md: public library API boundary
- docs/sdk/public-api.md: SDK integration boundary
- docs/backend/06-logging-and-observability.md: telemetry mapping and content-capture policy
- docs/engineering/04-security-baseline.md: security and redaction safety baseline
- docs/non-goals/backend-placeholders/: parked API and DB placeholders that are not
  active product contracts
- examples/: executable, fake-data-only SDK and adapter examples checked by the
  contract runner
- package.json, pnpm-workspace.yaml, tsconfig*.json, vitest.config.ts: package,
  build, and validation runner setup
- packages/core/: initial provider-agnostic redaction core
- packages/anthropic-messages/: structural Anthropic Messages request and
  response adapter for system, text, tool-use, and tool-result content
- packages/openai-compatible/: structural OpenAI-compatible request, response, and
  streaming metadata adapter
- packages/otel/: metadata-only OpenTelemetry GenAI mapping helpers
- packages/sdk/: caller ergonomics helpers that combine adapter redaction and safe
  telemetry metadata
- scripts/check-no-live-secrets.ts: repository safety guard for live-looking secrets
- scripts/check-package-surface.ts: package export and internal package surface guard
- scripts/check-package-artifact.ts: npm dry-run package artifact guard
- scripts/check-migration.ts: versioned public-contract and migration-guide guard
- scripts/check-performance.ts: bounded synthetic hot-path regression guard
- scripts/check-otel-genai-semconv-drift.ts: advisory upstream semconv freshness check

## Repository Shape Notes

- library: This repository type owns public API surface, package compatibility, semantic versioning, migration guidance, distribution artifacts, and consumer-facing deprecation policy.
- sdk: This repository type owns public API, compatibility, examples, versioning, and consumer migration.

## MVP Boundary

The first useful versions support OpenAI-compatible and Anthropic Messages
request and response shapes, nested tool arguments and results, a small detector
set, replacement-token policy, and safe OpenTelemetry GenAI metadata mapping.

The current implementation starts with `packages/core`: async `redactText`,
`redactJsonLike`, `redactToolArguments`,
`createBufferedTextStreamRedactor`, and
`createBuiltInRollingTextStreamRedactor`; built-in detectors for email, bearer token,
API-key-like strings, and URLs; category-only replacement tokens; redaction
reports; shape-preserving JSON-like traversal with shared-reference reuse; and
fail-closed detector, traversal, buffered-stream, circular-reference, overlap,
and limit behavior.

It also includes `packages/openai-compatible`: provider-SDK-free request and
response shape helpers for `messages`, `prompt`, `input`, `choices`, completion
text, message content, and tool-call function arguments. Unsupported shapes fail
closed with `unsupported_provider_shape`, malformed JSON tool arguments fail
closed with `malformed_tool_arguments`, and streaming events return metadata-only
`streaming_content_omitted` results instead of exporting chunk content.

`packages/anthropic-messages` adds a second provider-SDK-free adapter for the
Anthropic Messages wire shape. It redacts top-level `system`, message strings,
`text` blocks, assistant `tool_use.input`, and user `tool_result.content`.
Unknown or unreviewed content blocks fail closed instead of being copied through.
Image, document, search-result, thinking, and server-tool blocks remain outside
the supported adapter contract until dedicated fixtures prove them safe.

`packages/otel` starts the OpenTelemetry boundary with
`mapRedactionReportToGenAIMetadata`: a pure metadata mapper that accepts redaction
reports and safe GenAI metadata candidates, keeps content capture disabled, and
exports official GenAI operation/provider/model/token attributes plus
library-specific `genai_redactor.*` redaction metadata without accepting raw
provider payloads or span writer objects.

`packages/sdk` starts the SDK ergonomics boundary with `withRedactedTelemetry`:
an explicit-adapter helper that redacts OpenAI-compatible or Anthropic Messages
request and response payloads, returns safe telemetry metadata, and invokes
optional report callbacks without owning provider credentials, retries, routing,
transport, telemetry exporters, or prompt storage.

`examples` contains executable TypeScript samples for the first safe integration
paths: OpenAI-compatible wrapping, Anthropic Messages system and text redaction,
tool-call argument redaction with a report callback, custom detector
registration, final-flush and built-in rolling redaction, and streaming
metadata-only handling. The contract runner imports
these samples against built package exports so example drift is treated as a
package contract failure.

The MVP must not become a telemetry backend, model gateway, prompt store, legal
compliance product, or full DLP platform.

Streaming defaults to metadata-only. See [ADR 0018](docs/adr/0018-provider-streams.md)
for the opt-in event shapes and cancellation policy.

## Repository Hygiene

.editorconfig, .gitattributes, and .gitignore are generated to keep line endings,
binary diffs, local files, build outputs, caches, and secret files under control.

## Scope Notes

Runtime packaging is decided as Node.js `>=22.14.0`, ESM-only TypeScript, and a
pnpm workspace with one initial npm package named `genai-telemetry-redactor`.
The OpenTelemetry GenAI semantic-convention source is pinned to an audited
upstream Development snapshot, so official `gen_ai.*` mappings are reproducible
and custom redaction metadata stays under the `genai_redactor.*` namespace.
Package exports point at compiled `dist` JavaScript and declaration files emitted
from the TypeScript source. The product boundary is already decided: redact
before export, capture content only by explicit opt-in, and never treat redaction
as perfect sensitive-data discovery.

### Anthropic telemetry projections (1.10)

For non-streaming calls, set `anthropicMessages: { extendedBlocks: "omit" }`
in the SDK or `extendedBlocks: "omit"` directly on the Messages adapter.
User images (JPEG, PNG, GIF or WebP base64, URL, file ID) and documents
(PDF base64, plain text, URL, file ID) are validated and removed. Keep the
original exchange for replay. See [block policies](docs/adapters/anthropic-messages-shape.md#optional-block-omission-in-110).
The same option omits signed and redacted thinking, user search results
and the documented server search, fetch and code execution subset.
