import {
  collectTelemetryStream,
  createTelemetryRedactor,
  progressiveStreamOptions,
} from "genai-telemetry-redactor";

async function* events() {
  const response = {
    id: "response_example",
    status: "in_progress",
    output: [],
  };
  const item = {
    type: "message",
    role: "assistant",
    id: "message_example",
    content: [],
  };
  const position = { output_index: 0, item_id: item.id, content_index: 0 };
  const part = { type: "output_text", text: "", annotations: [] };
  const text = "sample@example.invalid";
  const finished = { ...part, text };
  const output = { ...item, content: [finished] };
  yield { type: "response.created", response };
  yield { type: "response.output_item.added", output_index: 0, item };
  yield { type: "response.content_part.added", ...position, part };
  for (const delta of [text.slice(0, 7), text.slice(7)]) {
    yield { type: "response.output_text.delta", ...position, delta };
  }
  yield { type: "response.output_text.done", ...position, text };
  yield { type: "response.content_part.done", ...position, part: finished };
  yield { type: "response.output_item.done", output_index: 0, item: output };
  yield {
    type: "response.completed",
    response: { ...response, status: "completed", output: [output] },
  };
}
const sdk = createTelemetryRedactor({ adapter: "openai-responses" });
for (const options of [
  { mode: "atomic" } as const,
  progressiveStreamOptions({ maxActiveParts: 1 }),
]) {
  const result = await collectTelemetryStream(sdk.stream(events(), options), {
    maxCollectedParts: 1,
    maxCollectedLength: 64,
  });
  if (
    result.type !== "complete" ||
    result.parts[0]?.content !== "[REDACTED:email]" ||
    result.report.totalRedactions !== 1
  )
    throw Error("Unexpected Responses stream result");
  // Only result.telemetry belongs on the span.
}
