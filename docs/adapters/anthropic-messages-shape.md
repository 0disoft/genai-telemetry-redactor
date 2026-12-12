# Anthropic Messages Shape

Status: Active

## Contract

The Anthropic Messages adapter redacts supported request and response payload
shapes without importing an Anthropic SDK or making provider calls. It is a
payload boundary only: credentials, HTTP transport, retries, routing, model
selection, and telemetry export remain caller-owned.

The wire-shape reference is Anthropic's Messages API and tool-use documentation:

- https://platform.claude.com/docs/en/api/messages
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls

## Supported Content

- Top-level request `system` as a string or an array of `text` blocks.
- Request `messages[].content` as a string or an array of supported blocks.
- Request and response `text` blocks.
- Assistant `tool_use` blocks with redacted structured `input`.
- User `tool_result` blocks with omitted, string, or nested `text` block
  `content`.
- Content-bearing request `metadata`, `stop_sequences`, `tools`, and
  `tool_choice` structures through provider-agnostic JSON-like redaction.
- Response `usage` through provider-agnostic JSON-like validation.

Tool names are treated as metadata by default. Callers may set
`redactToolNames: true` when their policy treats tool names as content-bearing.
Tool-use ids remain structural correlation values, matching the existing
OpenAI-compatible adapter policy for tool-call ids.

## Failure Policy

Unknown top-level fields, unknown content block types, accessors, symbols,
non-plain objects, malformed metadata, and role/block mismatches fail closed
with `unsupported_provider_shape`. The failed result never returns a provider
payload.

The initial adapter intentionally rejects image, document, search-result,
thinking, redacted-thinking, server-tool, and provider-beta blocks. Those shapes
can carry content or opaque provider state and need dedicated fixtures before
they are allowlisted.

All redaction limits are cumulative across one adapter request or response.
When used through `withRedactedTelemetry`, the SDK applies one cumulative budget
across both request and response payloads.

## Review Blockers

- Provider SDK types or credentials enter the core package.
- Unknown blocks are copied through without inspection.
- A tool input or tool result is returned after partial redaction failure.
- Adapter-specific options override the caller's core redaction policy.
- Fixtures contain real prompts, credentials, private identifiers, or customer
  data.

## Structural policy boundaries

Top-level system text and its text blocks use system. Conversation text
in the request uses input and response text uses output. Each tool_use input
uses tool_arguments. Tool result strings and nested text blocks use tool_result.
Each text block is an independent boundary. Block structure and metadata are
validated even when content is omitted.

A versioned omit removes a system field, a message with suppressed string
content, or a complete affected text, tool_use or tool_result block.

## SDK events

Atomic mode waits for all blocks and source exhaustion. With progressiveParts
enabled in progressive mode, release each validated text or tool block at
content_block_stop. A subsequent message error cannot revoke that output.
The SDK still requires the complete lifecycle below.

Follow the [Anthropic message lifecycle](https://platform.claude.com/docs/en/build-with-claude/streaming).
Begin with message_start, then give every indexed block one start,
matching deltas and one stop. Text blocks accept text_delta. Tool_use
blocks start with empty input and accept input_json_delta.partial_json.
With incrementalToolArguments, each block has an independent JSON parser.
An incomplete token at block stop fails the operation. The active part
limit includes tool blocks waiting for their first delta.
An empty initial tool with no deltas represents an empty object.
Message deltas follow closed blocks. Require message_stop and input
exhaustion. Ping carries no content. Thinking, media, unsupported stop
reasons and unknown content types fail closed. See [SDK modes](../sdk/public-api.md#provider-streams).

## Optional block omission in 1.10

Use `extendedBlocks: "omit"` only for non-streaming telemetry projections.
Default behavior still rejects these blocks. Supported blocks are removed
as a unit and contribute one `omitted` count each. Content arrays can become
empty. Never submit projections back to the provider. Use the original
provider exchange for round trips. No source or correlation fields survive.
Unknown fields, roles or variants fail the whole operation. The normal
JSON traversal limits apply before accepting a block, including depth,
keys, array length, individual and aggregate strings, nodes and detections.
Omitted blocks add zero output bytes. No fetching, decoding or OCR occurs.

User messages accept image and document blocks with one source. Both
accept HTTP(S) URL and file ID sources. Images accept standard base64
JPEG, PNG, GIF and WebP. Documents accept base64 PDF and plain text
(`type: "text"`, `media_type: "text/plain"`), plus optional string title
and context. Only the declared source fields are accepted. Structural
checks do not certify that decoded bytes represent a valid file.

Assistant history and responses may omit `thinking` (string thinking,
nonempty signature) and `redacted_thinking` (nonempty data). Empty thinking
text is allowed. Both blocks disappear entirely. Signatures and opaque
fields never reach detectors. User-role variants and malformed blocks fail
the operation. Preserve the untouched provider blocks in their original
order outside telemetry for any subsequent provider turn.
