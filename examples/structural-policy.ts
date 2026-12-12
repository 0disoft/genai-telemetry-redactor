import {
  createRedactionProfile,
  withRedactedTelemetry,
} from "genai-telemetry-redactor";

const profile = createRedactionProfile({
  fieldRules: [{ path: ["items", "*", "note"], action: "redact" }],
  scopes: { system: { action: "mask" }, tool_arguments: { action: "redact" } },
  builtInDetectors: ["email", "url", "api_key", "bearer_token", "ip_address"],
});
if (!profile.ok) throw Error("Invalid policy");
const result = await withRedactedTelemetry({
  adapter: "openai-compatible",
  request: {
    messages: [{ role: "system", content: "synthetic instructions" }],
    input: { items: [{ note: "synthetic note", address: "192.0.2.1" }] },
  },
  redaction: { profile: profile.value },
});
if (
  !result.ok ||
  result.report.totalRedactions !== 3 ||
  JSON.stringify(result.value.redactedRequest).includes("synthetic")
) {
  throw Error("Unexpected policy result");
}
