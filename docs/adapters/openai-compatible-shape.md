# OpenAI-Compatible Shape

Status: Active

## Contract

The first adapter targets OpenAI-compatible request and response shapes without
depending on a provider SDK. It should use structural handling and explicitly
warn on unsupported shapes.

The implemented surface is a payload adapter, not a provider client wrapper. It
does not own credentials, retries, routing, HTTP transport, span export, or model
gateway behavior.

## Content-Bearing Areas

- Prompt and message content.
- Completion and response text.
- Tool call names only when caller policy marks them content-bearing.
- Tool call function arguments and nested argument payloads.
- Provider streaming chunks remain metadata-only until OpenAI-compatible event
  ordering, cancellation, and content-shape redaction are proven. The core
  built-in rolling helper alone does not satisfy this adapter gate.

## Implemented Behavior

- `redactOpenAICompatibleRequest` redacts `messages[].content`, `prompt`, and
  `input`. String content is handled by core text redaction; structured input and
  multimodal content parts are handled by JSON-like traversal.
- Structured request `response_format` values and response `usage` values also
  pass through JSON-like traversal because schema descriptions and provider
  extensions can carry content. Present non-object values fail closed as an
  unsupported provider shape.
- `redactOpenAICompatibleResponse` redacts `choices[].text`,
  `choices[].message.content`, `choices[].message.tool_calls`, and nested
  `function.arguments`.
- Tool-call `function.arguments` strings are parsed as JSON when possible,
  redacted through tool-argument traversal, and reconstructed by replacing only
  changed string tokens. Numeric lexemes, including integers beyond JavaScript's
  safe integer range, and unchanged whitespace or escapes are preserved exactly.
  Duplicate object keys fail closed because collapsing them or falling back to
  raw-text inspection could leave an earlier or escaped value uninspected.
  Other malformed argument strings also fail closed with
  `malformed_tool_arguments`; the adapter does not return a partially inspected
  argument payload.
- Lossless JSON parsing enforces `maxStringLength`, `maxObjectDepth`,
  `maxObjectKeys`, `maxArrayLength`, and `maxTotalNodes` before constructing an
  over-limit semantic value. Limit failures remain fail closed and do not fall
  back to exporting a partially inspected string.
- Tool names are treated as metadata by default. Callers must opt in with
  `redactToolNames` when their policy treats tool names as content-bearing.
- Request and response helpers accept either inline core redaction options or a
  reusable `{ profile, signal? }` operation. Adapter-only options such as
  `redactToolNames` are separated before the core operation runs and cannot
  override profile policy.
- `maxTotalDurationMs` is one deadline for the complete adapter request or
  response operation. Each content-bearing field receives only the remaining
  duration; traversing another field does not reset the configured budget.
- `maxTotalDetections` and `maxDetectorRuns` are likewise cumulative across
  content-bearing fields. Every candidate counts before overlap resolution.
  A text field is not dispatched when its detector count
  would exceed the remaining run budget.
- `maxTotalNodes` and `maxTotalStringLength` share internal counters across
  fields. Reports expose only the usage of the operation they summarize.
- `redactOpenAICompatibleStreamEvent` omits chunk content and returns only
  metadata with `streaming_content_omitted`.

## Unknown Shape Policy

Unknown or unsupported shapes must not be assumed safe. The adapter should omit
content-bearing telemetry and emit a safe warning such as
`unsupported_provider_shape`.

Shape inspection failures from getters, proxies, or non-plain provider objects
also fail closed without propagating the original exception. Malformed adapter
options return `invalid_redaction_options` without inspecting or returning the
provider payload.

The implementation fails closed for non-object payloads, missing known request
content fields, missing `choices` response arrays, malformed message arrays,
malformed tool-call arrays, unsupported content-bearing substructures, and
fields outside the adapter's supported allowlist. Response choices must contain
a supported `text` or `message` field; streaming-style `delta` chunks belong on
`redactOpenAICompatibleStreamEvent` and are not exported by the non-streaming
response helper.

Allowlisted metadata fields are preserved only for the supported structural
shape. Unknown top-level provider extensions such as `metadata`, `extra_body`,
or unrecognized choice/message fields fail closed because they may carry prompt,
completion, tool, or customer content.

Allowlisted fields are also runtime type checked: scalar metadata cannot contain
objects, response `text` must be a string, and known arrays and records must have
the expected shape. Plain records may contain only enumerable string-keyed data
properties. Symbols, accessors, class instances, and non-plain prototypes fail
closed. Explicit `undefined` on an optional metadata field is treated as absent.

## Review Blockers

- A provider SDK becomes a required dependency for the core redaction path.
- Unknown shape handling exports raw content.
- Streaming chunks are exported before buffer and chunk-boundary fixtures exist.

## Structural policy boundaries

Request prompts and the entire generic `input` value are input. In
`messages`, system and developer roles use system, tool and function roles
use tool_result, and other request roles use input. Response choice text
and message content use output. Each content part is a separate boundary.
Tool arguments always use tool_arguments. String arguments are parsed before
policy application. The lossless parser replaces only selected token spans,
including numbers and nested objects. A masked JSON root becomes a quoted
marker. Versioned omit removes the tool call or Responses item. Object
and array deletion preserves the untouched JSON lexemes. Chat content
and optional top-level text fields may be absent after omission. Omit a
text-only choice if it loses its text, or a Responses part if it loses a
required discriminator or text field. Indexes are evaluated before removal. Metadata and tool names keep their existing independent treatment.

## Responses projections

Use `redactOpenAIResponsesRequest` and `redactOpenAIResponsesResponse`
or select `openai-responses` in the SDK. This opt-in subset follows the
[Responses item model](https://developers.openai.com/api/docs/guides/migrate-to-responses).
It takes plain data projected for telemetry. Keep untrusted identifiers
out of metadata. Do not forward discarded fields separately.

- A request requires `input` as text or an item array. Optional `stream`
  is a boolean setting only. A response requires an `output` array and
  may include `id`, `object` (response), `created_at`, `status`, `usage`
  and `output_text`. Usage is a JSON record or null. Convenience text is
  scanned independently, so duplicate text counts twice.
- Both sides accept `model`, `instructions`, `temperature`, `top_p`,
  `max_output_tokens`, `store`, `parallel_tool_calls` and `previous_response_id`.
  Instructions use system policy. Model, IDs and other scalar metadata
  must be trusted, as these fields are preserved without detector scans.
- Items may carry an ID and status. A message has type `message` (optional
  on input), role and content. System and developer use system policy.
  User and replayed assistant input use input policy. Output messages must
  have the assistant role and use output policy.
- Content is a string or an array of text parts. Input accepts `input_text`.
  Assistant content also supports `output_text` and `refusal`. Only empty
  annotations and logprobs arrays are accepted on output text. Each part
  is its own field-rule root and omission boundary.
- A `function_call` needs a string call_id, name and JSON arguments string.
  Tool arguments use the lossless parser and tool_arguments policy.
  Tool names follow `redactToolNames`. A `function_call_output` input needs
  a string call_id and output (text or input_text parts) using tool_result.
- Unknown items, media, reasoning, tool definitions, arbitrary metadata,
  nonempty annotations, sparse arrays and accessors fail closed. Raw
  streaming events are outside the projection. No automatic fallback
  to generic input occurs. Content shares the execution budget across
  the SDK operation. Provider arrays also respect maxArrayLength.

## Chat event streams

The SDK accepts decoded Chat Completion chunks with indexed choices,
assistant role and optional content deltas. A tool delta has an index and
function.arguments string. Keep indexes stable through completion.
Interleaved choices and tool calls have separate buffers. The first
fragment may carry a tool ID and name. Neither is emitted. Require stop
for text and tool_calls for tool choices. An empty choices usage trailer
may follow completion. Changing chunk IDs, refusal content, logprobs,
truncation and unknown extensions are unsupported. The original progressive mode accepts
only choice zero without tools. With progressiveParts enabled, route text
and tools by choice index and tool index. Finish each choice independently.
With incrementalToolArguments, the SDK tracks partial JSON separately
for each choice and tool index. It preserves numeric tokens across chunks.
Process all tool arguments at its tool_calls finish, before any usage trailer.
Require a valid trailer if supplied and reject any data for closed choices. See the [OpenAI tool event format](https://developers.openai.com/api/docs/guides/function-calling)
and [SDK modes](../sdk/public-api.md#provider-streams).

## Responses event streams

Pass plain decoded events projected from the [OpenAI event types](https://github.com/openai/openai-node/blob/master/src/resources/responses/responses.ts).
Keep every event, including unsupported event types so validation can fail.
Use one response per source. Omit sequence_number on all events or supply
consecutive numbers starting at zero. IDs and names are nonempty strings
of at most 256 UTF-16 units.

1. Start with `response.created` and optionally one `response.in_progress`.
   Project response to id, status (in_progress) and empty output. Optional
   fields are object (response), created_at, model, usage, null error and
   null incomplete_details. Preserve any errors for rejection.
2. Add items with `response.output_item.added` and consecutive output_index
   values from zero. Each item needs a unique id, type and optional status
   (in_progress on addition and completed on closure). A message requires
   assistant role and initially empty content. A function_call requires a
   unique call_id, name and initially empty arguments string.
3. Route fragments by output_index and item_id. For messages use
   content_index zero, `response.content_part.added` with an empty
   output_text part, `response.output_text.delta` events with string delta,
   `response.output_text.done` with text, then `response.content_part.done`
   with the completed part. Only one block per message is supported.
   Any annotations on parts or logprobs on text events and parts must be
   empty arrays. For functions use `response.function_call_arguments.delta`
   with string delta then `response.function_call_arguments.done` with
   arguments and optional matching name. Delta obfuscation strings are ignored.
4. Close each item with `response.output_item.done` and the full item.
   Require `response.completed` with matching response id, completed
   status and the exact ordered output snapshots, followed by EOF.
   All repeated content must match the original deltas code unit for code unit.

Other fields, reasoning, refusal, media, failure, incomplete and unknown
event types are unsupported. Never forward raw events to telemetry.
