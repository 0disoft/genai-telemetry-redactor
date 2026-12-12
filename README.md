# GenAI Telemetry Redactor

Redact prompts, completions and tool arguments in Node.js before they reach
logs or traces. Keep the original model response in your application and send
only metadata to OpenTelemetry.

**Node.js ≥ 22.14.0 · ESM · TypeScript declarations included · Apache-2.0**

[Quick start](#quick-start) · [Provider support](#provider-support) · [OpenTelemetry](#opentelemetry) · [Streaming](#streaming) · [Policies](#policies) · [Examples](examples/) · [Migration guide](docs/library/migration-guide.md)

## Quick start

```sh
npm install genai-telemetry-redactor
```

Save this as `demo.mjs` and run `node demo.mjs`. It works locally without a
provider SDK, API key or telemetry backend.

```js
import { withRedactedTelemetry } from "genai-telemetry-redactor";

const result = await withRedactedTelemetry({
  adapter: "openai-compatible",
  request: {
    messages: [{ role: "user", content: "Contact sample@example.invalid" }],
  },
  telemetry: { operationName: "chat", providerName: "openai" },
});

if (!result.ok) throw new Error(result.error.code);

console.log(result.report.totalRedactions); // 1
console.log(result.telemetry.attributes["genai_redactor.content_capture.enabled"]); // false
```

The message in `result.value.redactedRequest` now reads
`Contact [REDACTED:email]`. The original request stays unchanged. Pass an
optional `response` to process both sides of the exchange in one call.

> **What to export:** Send only `result.telemetry` to the span writer.
> Redacted copies can still contain sensitive data that detectors missed.
> If redaction fails, omit the content and use the error code for diagnostics.
> Never fall back to logging the original payload.

## Provider support

Choose an adapter explicitly. Pass plain objects containing the documented fields.
Project richer provider SDK objects into a supported shape first.

| Adapter | Supported inputs | Example |
| --- | --- | --- |
| [`openai-compatible`](docs/adapters/openai-compatible-shape.md) | Chat messages, completions and tool-call arguments | [Request and response](examples/openai-compatible-basic.ts) |
| [`openai-responses`](docs/adapters/openai-compatible-shape.md#responses-projections) | Projected text messages, function calls and function results | [Responses items](examples/openai-responses.ts) |
| [`anthropic-messages`](docs/adapters/anthropic-messages-shape.md) | System text, messages, tool use and tool results | [Messages](examples/anthropic-messages-basic.ts) |

For plain text, JSON-like values or serialized tool arguments, use
`redactText`, `redactJsonLike` or `redactToolArguments` from
[`genai-telemetry-redactor/core`](docs/library/public-api.md#implemented-core-surface).

### Anthropic extended blocks

By default the Messages adapter rejects extended blocks. For non-streaming
telemetry in 1.10, set `anthropicMessages: { extendedBlocks: "omit" }` on the
SDK or `extendedBlocks: "omit"` directly on the adapter.

This validates and removes entire supported image, document, thinking,
redacted thinking, search result and server tool blocks. It never downloads
files or performs OCR. Unknown variants still fail. Content arrays can become
empty, so keep the original exchange for subsequent turns.
See the [accepted block shapes](docs/adapters/anthropic-messages-shape.md#optional-block-omission-in-110).

## OpenTelemetry

Create a reusable redactor for repeated calls. The example accepts an existing
span and a request you already have. The writer returns `false` if validation
or the span write fails.

```ts
import {
  applyRedactionMetadata,
  createTelemetryRedactor,
  type RedactionMetadataSpan,
} from "genai-telemetry-redactor";

const redactor = createTelemetryRedactor({
  adapter: "openai-compatible",
  telemetry: { operationName: "chat", providerName: "openai" },
  extractMetadata: false,
});

export async function recordRequest(span: RedactionMetadataSpan, request: unknown) {
  const result = await redactor.redact({ request });
  return applyRedactionMetadata(span, result.telemetry);
}
```

The mapper emits `gen_ai.*` attributes for provider metadata and
`genai_redactor.*` attributes for counts, reasons and timings. **The span
writer never captures message content**, even when you request redacted
stream output. See the [mapping policy](docs/otel/genai-mapping-policy.md).

- **Model names and usage:** Reusable instances extract metadata by default.
  Use trusted model identifiers or disable extraction as shown above.
  The one-shot helper defaults to extraction off.
- **Wrapping a model call:** [`redactor.run({ request, execute })`](examples/telemetry-redactor.ts)
  calls your function once and returns `{ response, redaction }`. The response
  is the original provider output. Never serialize the pair into logs.
  Your application handles credentials, timeouts, retries and cancellation.
- **Reporting:** An [`onReport` callback](examples/tool-call-report-callback.ts)
  can inspect the report. If it throws, the SDK adds a `report_callback_failed`
  warning and preserves the redaction result.

## Streaming

Pass decoded events from a single provider operation to `redactor.stream()`.
A match can span several chunks. Redacting each incoming chunk independently
can leave both halves of a secret visible.

| Mode | When to use it | What you receive |
| --- | --- | --- |
| `metadata-only` (default) | Record a trace without collecting content | A terminal report with no content parts |
| `atomic` | Validate the entire stream before releasing content | Redacted parts after validation, followed by the terminal event |
| `progressive` | Deliver output earlier when the consumer can handle a late failure | Confirmed prefixes for single-choice Chat text by default |

```js
import { collectTelemetryStream, createTelemetryRedactor } from "genai-telemetry-redactor";

async function* events() {
  yield { choices: [{ index: 0, delta: { content: "sample@" } }] };
  yield {
    choices: [
      { index: 0, delta: { content: "example.invalid" }, finish_reason: "stop" },
    ],
  };
}

const redactor = createTelemetryRedactor({ adapter: "openai-compatible" });
const result = await collectTelemetryStream(
  redactor.stream(events(), { mode: "atomic" }),
  { maxCollectedParts: 8, maxCollectedLength: 4096 },
);

if (result.type === "error") throw new Error(result.error.code);
console.log(result.report.totalRedactions); // 1
```

The first part contains `[REDACTED:email]`. Collection limits bound part
count and UTF-16 length. Exceeding either limit throws `RangeError`.

Use [`progressiveStreamOptions()`](examples/provider-stream.ts) for independent
choices and tool calls, or [projected Responses events](examples/responses-stream.ts).
Always check the terminal event. A later error cannot retract delivered parts.
Enable `extractUsage` and `streamDiagnostics` independently for
[usage and timing summaries](docs/sdk/public-api.md#stream-observability-in-18).

For raw text streams, choose [buffered final flush](examples/buffered-stream-redaction.ts)
for batch detectors or [rolling output](examples/rolling-stream-redaction.ts)
for built-ins. In 1.10, [`createWindowTextStreamRedactor`](docs/library/public-api.md#fixed-width-custom-streaming-in-110)
runs one trusted synchronous predicate over a fixed window of 1–128 Unicode
code points. It runs no built-in detectors.

## Policies

The default detectors cover email addresses, bearer tokens, API-key-like strings
and URLs. Add detectors by scope or remove fields whose contents should never
be retained. This profile removes `internal` and keeps the default email detector.

```js
import { createRedactionProfile, redactJsonLike } from "genai-telemetry-redactor/core";

const profile = createRedactionProfile({
  policyVersion: 1,
  fieldRules: [{ path: ["internal"], action: "omit" }],
});
if (!profile.ok) throw new Error(profile.error.code);

const result = await redactJsonLike(
  { contact: "sample@example.invalid", internal: 7 },
  { profile: profile.value },
);
if (!result.ok) throw new Error(result.error.code);
// result.value is { contact: "[REDACTED:email]" }
```

Reuse a prepared profile with `redaction: { profile: profile.value }` in the
SDK. Use `mask` to keep a fixed marker where `omit` would remove a field.

| Task | Reference |
| --- | --- |
| Target specific fields or tool arguments | [Structural rules](examples/structural-policy.ts) · [Scoped detectors](docs/library/public-api.md#scoped-detectors-and-profile-descriptions-in-15) |
| Find shadowed rules before processing data | [`analyzeRedactionPolicy`](docs/library/public-api.md#field-rule-analysis-in-14) |
| Compare two policies on synthetic samples | [Policy tools](examples/policy-tools.ts) · [JSON Schema](docs/library/redaction-policy.schema.json) |
| Limit traversal, detector runs and duration | [Limits](docs/library/traversal-and-limits.md) · [Failure policy](docs/security/redaction-failure-policy.md) |
| Register a custom detector | [Example](examples/custom-detector.ts) · [Regex safety](docs/security/custom-regex-redos-guidance.md) |

## Development

Use the versions pinned in [package.json](package.json) and [.bun-version](https://github.com/0disoft/genai-telemetry-redactor/blob/main/.bun-version).
Run these checks from a repository checkout.

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run smoke
pnpm run compatibility
```

[Library API](docs/library/public-api.md) · [SDK API](docs/sdk/public-api.md) · [Development](https://github.com/0disoft/genai-telemetry-redactor/blob/main/DEVELOPMENT.md) · [Contributing](https://github.com/0disoft/genai-telemetry-redactor/blob/main/CONTRIBUTING.md) · [Security](SECURITY.md) · [License](LICENSE)
