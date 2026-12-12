# Executable examples

From a checkout, run `pnpm run build` and then
`pnpm exec tsx examples/telemetry-redactor.ts`. Each TypeScript example
checks its own result. `pnpm run contract` builds the package and imports
every TypeScript example through `scripts/check-examples.ts`.

## Provider calls

- [Reuse a redactor and write metadata to a span](../../examples/telemetry-redactor.ts)
- [Inspect a Chat request](../../examples/openai-compatible-request-only.ts) or
  [a request and response together](../../examples/openai-compatible-basic.ts)
- [Project Responses items](../../examples/openai-responses.ts)
- [Process a Messages system prompt and text](../../examples/anthropic-messages-basic.ts)
- [Check tool arguments and report callbacks](../../examples/tool-call-report-callback.ts)

## Streams

- [Omit standalone event content](../../examples/streaming-metadata-only.ts)
- [Compare atomic and independent delivery](../../examples/provider-stream.ts)
- [Process projected Responses events](../../examples/responses-stream.ts)
- [Buffer text until close](../../examples/buffered-stream-redaction.ts) or
  [release built-in rolling prefixes](../../examples/rolling-stream-redaction.ts)

## Policies

- [Register a custom detector](../../examples/custom-detector.ts)
- Reuse a profile in [core](../../examples/reusable-redaction-profile.ts)
  or [the SDK](../../examples/sdk-reusable-redaction-profile.ts)
- [Apply structural rules](../../examples/structural-policy.ts)
- [Compare and evaluate policies](../../examples/policy-tools.ts)

Run `pnpm run policy-quality examples/policy-quality.json` for the separate
[JSON suite](../../examples/policy-quality.json). Keep all examples
[synthetic](../security/fixture-safety-policy.md) and use documented exports.
