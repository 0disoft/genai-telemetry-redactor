import { expect, it } from "vitest";
import { redactAnthropicMessagesResponse } from "../src/index.js";
import { withRedactedTelemetry } from "../../sdk/src/index.js";

it("redacts the same stop string in the request and response", async () => {
  const value = "sample@example.invalid";
  const result = await withRedactedTelemetry({
    adapter: "anthropic-messages",
    request: { messages: [], stop_sequences: [value] },
    response: {
      content: [],
      stop_reason: "stop_sequence",
      stop_sequence: value,
    },
  });
  expect(result).toMatchObject({
    ok: true,
    value: {
      redactedRequest: { stop_sequences: ["[REDACTED:email]"] },
      redactedResponse: {
        stop_reason: "stop_sequence",
        stop_sequence: "[REDACTED:email]",
      },
    },
    report: { totalRedactions: 2 },
  });
  expect(JSON.stringify(result)).not.toContain(value);
});

it("shares the response budget and withholds the entire payload on failure", async () => {
  const result = await redactAnthropicMessagesResponse(
    { content: [{ type: "text", text: "a" }], stop_sequence: "end" },
    { limits: { maxTotalStringLength: 3 } },
  );
  expect(result).toMatchObject({
    ok: false,
    error: { code: "max_total_string_length_exceeded" },
  });
  expect(result).not.toHaveProperty("value");
});

it("preserves ordinary, null and absent stop sequences", async () => {
  for (const payload of [
    { stop_sequence: "END" },
    { stop_sequence: null },
    {},
  ]) {
    const response = { content: [], ...payload };
    const result = await redactAnthropicMessagesResponse(response);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual(response);
  }
});
