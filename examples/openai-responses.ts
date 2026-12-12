import { withRedactedTelemetry } from "genai-telemetry-redactor";

const result = await withRedactedTelemetry({
  adapter: "openai-responses",
  request: {
    instructions: "Synthetic instructions",
    input: [{ role: "user", content: "sample@example.invalid" }],
  },
  response: {
    output: [
      {
        type: "function_call",
        call_id: "call_example",
        name: "lookup",
        arguments: '{"note":42}',
      },
    ],
  },
  redaction: {
    scopes: { system: { action: "mask" } },
    fieldRules: [{ path: ["note"], action: "redact" }],
  },
});

if (!result.ok || result.report.totalRedactions !== 3) {
  throw new Error("Unexpected Responses redaction result");
}
