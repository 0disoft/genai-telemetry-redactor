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
