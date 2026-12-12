import { describe, expect, it, vi } from "vitest";
import { withRedactedTelemetry } from "../src/index.js";
describe("provider array boundaries", () => {
  it.each(["openai-compatible", "anthropic-messages"] as const)(
    "rejects %s message accessors without reading them",
    async (adapter) => {
      const get = vi.fn(() => ({ role: "user", content: "sample" }));
      const messages = Object.defineProperty([], 0, { get, enumerable: true });
      const result = await withRedactedTelemetry({
        adapter,
        request: { messages },
      });
      expect(get).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        ok: false,
        error: { code: "unsupported_provider_shape" },
      });
      expect(result).not.toHaveProperty("value");
    },
  );
  it("never dispatches an overridden choices iterator", async () => {
    const entries = vi.fn();
    const choices = Object.assign([{ text: "sample" }], { entries });
    const result = await withRedactedTelemetry({
      adapter: "openai-compatible",
      request: { prompt: "sample" },
      response: { choices },
    });
    expect(entries).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: false,
      error: { code: "unsupported_provider_shape" },
    });
  });
  it.each(["system", "content"])(
    "checks the %s block discriminator before reading it",
    async (target) => {
      const get = vi.fn(() => "text");
      const blocks = [
        Object.defineProperty({ text: "sample" }, "type", {
          get,
          enumerable: true,
        }),
      ];
      const result = await withRedactedTelemetry({
        adapter: "anthropic-messages",
        request:
          target === "system"
            ? { system: blocks, messages: [] }
            : { messages: [{ role: "user", content: blocks }] },
      });
      expect(get).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        ok: false,
        error: { code: "unsupported_provider_shape" },
      });
    },
  );
});

describe("provider array limits", () => {
  const messages = [
    { role: "user", content: "a" },
    { role: "user", content: "b" },
  ];
  const blocks = [
    { type: "text", text: "a" },
    { type: "text", text: "b" },
  ];
  const limits = { maxArrayLength: 1 };
  it.each(["openai-compatible", "anthropic-messages"] as const)(
    "enforces %s message limits at the SDK boundary",
    async (adapter) => {
      const redaction = { limits };
      const result = await withRedactedTelemetry({
        adapter,
        request: { messages },
        redaction,
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code: "max_array_length_exceeded" },
      });
      expect(result).not.toHaveProperty("value");
      expect(
        (
          await withRedactedTelemetry({
            adapter,
            request: { messages: messages.slice(0, 1) },
            redaction,
          })
        ).ok,
      ).toBe(true);
    },
  );
  it.each([
    { adapter: "openai-compatible", request: { prompt: ["a", "b"] } },
    {
      adapter: "openai-compatible",
      request: { messages: [{ role: "user", content: blocks }] },
    },
    {
      adapter: "openai-compatible",
      request: { messages: [{ role: "assistant", tool_calls: [{}, {}] }] },
    },
    {
      adapter: "openai-compatible",
      request: { prompt: "a" },
      response: { choices: [{ text: "a" }, { text: "b" }] },
    },
    {
      adapter: "anthropic-messages",
      request: { messages: [], system: blocks },
    },
    {
      adapter: "anthropic-messages",
      request: { messages: [] },
      response: { content: blocks },
    },
  ] as const)("blocks oversized provider collections %#", async (options) => {
    const result = await withRedactedTelemetry({
      ...options,
      redaction: { limits },
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "max_array_length_exceeded" },
      warnings: [{ code: "max_array_length_exceeded" }],
    });
    expect(result).not.toHaveProperty("value");
  });
});
