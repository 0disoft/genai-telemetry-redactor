import {
  createTelemetryRedactor,
  applyRedactionMetadata,
} from "genai-telemetry-redactor";

const redactor = createTelemetryRedactor({
  adapter: "openai-compatible",
  telemetry: { providerName: "openai", operationName: "chat" },
});
const request = {
  messages: [{ role: "user", content: "sample@example.invalid" }],
};
const { response, redaction } = await redactor.run({
  request,
  execute: async () => ({
    choices: [{ text: "reply@example.invalid" }],
    usage: { prompt_tokens: 4, completion_tokens: 2 },
  }),
});

// Keep response in application code. Send only mapped metadata to a span.
const span = {
  setAttributes(attributes: Record<string, unknown>) {
    if (
      attributes["gen_ai.usage.input_tokens"] !== 4 ||
      JSON.stringify(attributes).includes("@")
    )
      throw Error("Unexpected attributes");
  },
};
if (
  !applyRedactionMetadata(span, redaction.telemetry) ||
  !redaction.ok ||
  redaction.report.totalRedactions !== 2 ||
  response.choices.length !== 1
)
  throw Error("Unexpected SDK result");
