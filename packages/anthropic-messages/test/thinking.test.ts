import { it, expect, vi } from "vitest";
import {
  redactAnthropicMessagesResponse as response,
  redactAnthropicMessagesRequest as request,
} from "../src/index.js";
import { withRedactedTelemetry } from "../../sdk/src/index.js";

const thinking = {
  type: "thinking",
  thinking: "fixture-text",
  signature: "fixture-signature",
};
const opaque = { type: "redacted_thinking", data: "fixture-opaque" };
const opts = { extendedBlocks: "omit" } as const;
it("omits thinking on both legs without inspecting opaque fields through detectors", async () => {
  const detect = vi.fn(() => []);
  const onReport = vi.fn();
  const content = [thinking, opaque];
  const result = await withRedactedTelemetry({
    adapter: "anthropic-messages",
    anthropicMessages: opts,
    redaction: { detectors: [{ id: "fixture", reasons: ["email"], detect }] },
    request: { messages: [{ role: "assistant", content }] },
    response: { content },
    onReport,
  });
  expect(result).toMatchObject({
    ok: true,
    value: {
      redactedRequest: { messages: [{ role: "assistant", content: [] }] },
      redactedResponse: { content: [] },
    },
    report: { countsByReason: { omitted: 4 } },
  });
  expect(detect).not.toHaveBeenCalled();
  expect(onReport).toHaveBeenCalledOnce();
  expect(JSON.stringify([result, onReport.mock.calls])).not.toContain(
    "fixture-",
  );
  expect(content).toEqual([thinking, opaque]);
  expect(await response({ content })).toMatchObject({ ok: false });
  expect(
    await request({ messages: [{ role: "user", content }] }, opts),
  ).toMatchObject({ ok: false });
});
it.each([
  { type: "thinking", thinking: "" },
  { ...thinking, signature: null },
  { ...opaque, data: "" },
  { ...opaque, extra: true },
])("drops the entire response on malformed thinking %#", async (block) => {
  const result = await response(
    { content: [{ type: "text", text: "ok" }, block] },
    opts,
  );
  expect(result).toMatchObject({
    ok: false,
    error: { code: "unsupported_provider_shape" },
  });
  expect(result).not.toHaveProperty("value");
});
it("bounds opaque fields and preserves adjacent text redaction", async () => {
  const content = [
    thinking,
    { type: "text", text: "a@example.invalid" },
    opaque,
  ];
  expect(await response({ content }, opts)).toMatchObject({
    ok: true,
    value: { content: [{ type: "text", text: "[REDACTED:email]" }] },
  });
  const failed = await response(
    { content: [{ ...opaque, data: "x".repeat(33) }] },
    { ...opts, limits: { maxStringLength: 32 } },
  );
  expect(failed).toMatchObject({
    ok: false,
    error: { code: "max_string_length_exceeded" },
  });
  expect(failed).not.toHaveProperty("value");
});
