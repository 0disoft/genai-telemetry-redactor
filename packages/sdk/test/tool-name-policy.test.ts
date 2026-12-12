import { expect, it, vi } from "vitest";
import { withRedactedTelemetry } from "../src/index.js";

it.each(["true", "false", null, 1, {}, []])(
  "rejects malformed tool-name policy %j before reading content",
  async (value) => {
    const request = vi.fn(() => ({ messages: [] }));
    const bag = Object.defineProperty({}, "redactToolNames", {
      value,
      enumerable: true,
    });
    for (const options of [
      { adapter: "openai-compatible", openAICompatible: bag },
      { adapter: "anthropic-messages", anthropicMessages: bag },
    ] as const) {
      const result = await withRedactedTelemetry({
        ...options,
        get request() {
          return request();
        },
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code: "invalid_redaction_options" },
      });
      expect(result).not.toHaveProperty("value");
    }
    expect(request).not.toHaveBeenCalled();
  },
);

it("keeps the documented boolean opt-in for tool names", async () => {
  const name = "sample@example.invalid";
  for (const redactToolNames of [true, false]) {
    const result = await withRedactedTelemetry({
      adapter: "openai-compatible",
      request: {
        messages: [
          {
            role: "assistant",
            tool_calls: [
              { type: "function", function: { name, arguments: "{}" } },
            ],
          },
        ],
      },
      openAICompatible: { redactToolNames },
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        redactedRequest: {
          messages: [
            {
              tool_calls: [
                {
                  function: {
                    name: redactToolNames ? "[REDACTED:email]" : name,
                  },
                },
              ],
            },
          ],
        },
      },
    });
  }
});
