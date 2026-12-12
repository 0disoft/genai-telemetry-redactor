import { expect, it, vi } from "vitest";
import { redactAnthropicMessagesResponse } from "../../anthropic-messages/src/index.js";
import { redactOpenAICompatibleResponse } from "../../openai-compatible/src/index.js";
import { withRedactedTelemetry } from "../src/index.js";

it.each([
  [{ signal: AbortSignal.abort() }, "redaction_aborted"],
  [{ limits: { maxTotalDurationMs: 0 } }, "max_total_duration_exceeded"],
] as const)(
  "rejects interrupted empty payloads %#",
  async (redaction, code) => {
    for (const adapter of [
      "openai-compatible",
      "anthropic-messages",
    ] as const) {
      const onReport = vi.fn();
      const result = await withRedactedTelemetry({
        adapter,
        request: { messages: [] },
        redaction,
        onReport,
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code },
        report: { status: "failed" },
      });
      expect(result).not.toHaveProperty("value");
      expect(onReport).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status: "failed" }),
        expect.anything(),
        expect.anything(),
      );
    }
    for (const result of [
      await redactAnthropicMessagesResponse({ content: [] }, redaction),
      await redactOpenAICompatibleResponse({ choices: [] }, redaction),
    ]) {
      expect(result).toMatchObject({
        ok: false,
        error: { code },
        warnings: [{ code }],
      });
      expect(result).not.toHaveProperty("value");
    }
  },
);
