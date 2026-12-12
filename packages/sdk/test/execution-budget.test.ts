import { describe, expect, it, vi } from "vitest";
import {
  createBuiltInRollingTextStreamRedactor,
  createRedactionProfile,
  redactJsonLike,
  type RedactionOptions,
} from "../../core/src/index.js";
import { redactOpenAICompatibleRequest } from "../../openai-compatible/src/index.js";
import { redactAnthropicMessagesRequest } from "../../anthropic-messages/src/index.js";
import { withRedactedTelemetry } from "../src/index.js";

function overlapping(limit: number): RedactionOptions {
  return {
    builtInDetectors: false,
    detectors: [
      {
        id: "test:overlap",
        reasons: ["custom:marker"],
        detect(input) {
          return input === "ab"
            ? [1, 2].map((end) => ({
                start: 0,
                end,
                reason: "custom:marker" as const,
              }))
            : [];
        },
      },
    ],
    limits: { maxTotalDetections: limit },
  };
}

describe("operation-wide candidate accounting", () => {
  const cases = {
    traversal: (options: RedactionOptions) =>
      redactJsonLike(["ab", "ab"], options),
    openai: (options: RedactionOptions) =>
      redactOpenAICompatibleRequest(
        {
          prompt: "ab",
          response_format: { description: "ab" },
        },
        options,
      ),
    anthropic: (options: RedactionOptions) =>
      redactAnthropicMessagesRequest(
        {
          messages: [{ role: "user", content: "ab" }],
          system: "ab",
        },
        options,
      ),
    sdk: (redaction: RedactionOptions) =>
      withRedactedTelemetry({
        adapter: "openai-compatible",
        request: { prompt: "ab" },
        response: {
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    type: "function",
                    function: { name: "test", arguments: '{"field":"ab"}' },
                  },
                ],
              },
            },
          ],
        },
        redaction,
      }),
    anthropicSdk: (redaction: RedactionOptions) =>
      withRedactedTelemetry({
        adapter: "anthropic-messages",
        request: { messages: [{ role: "user", content: "ab" }] },
        response: { content: [{ type: "text", text: "ab" }] },
        redaction,
      }),
  };
  for (const [name, run] of Object.entries(cases)) {
    it(name + " charges candidates before overlap resolution", async () => {
      const replacement = vi.fn(() => "removed");
      const failed = await run({ ...overlapping(3), replacement });
      expect(failed).toMatchObject({
        ok: false,
        error: { code: "max_total_detections_exceeded" },
      });
      expect(failed).not.toHaveProperty("value");
      expect(replacement).toHaveBeenCalledTimes(1);
      const exact = await run(overlapping(4));
      expect(exact).toMatchObject({
        ok: true,
        report: { totalRedactions: 2, countsByReason: { "custom:marker": 2 } },
      });
    });
  }
  it("keeps concurrent operations independent when sharing a profile", async () => {
    const profile = createRedactionProfile(overlapping(4));
    if (!profile.ok) throw Error("profile creation failed");
    const run = () =>
      withRedactedTelemetry({
        adapter: "openai-compatible",
        request: { prompt: ["ab", "ab"] },
        redaction: { profile: profile.value },
      });
    expect((await Promise.all([run(), run()])).every((r) => r.ok)).toBe(true);
  });
  it("charges overlapping built-ins across rolling flushes", async () => {
    const stream = createBuiltInRollingTextStreamRedactor({
      builtInDetectors: ["email", "email"],
      limits: { maxTotalDetections: 3 },
    });
    expect(await stream.push("a@example.invalid ")).toMatchObject({
      ok: true,
      report: { totalRedactions: 1 },
    });
    expect(await stream.push("b@example.invalid ")).toMatchObject({
      ok: false,
      error: { code: "max_total_detections_exceeded" },
    });
    expect((await stream.close()).ok).toBe(false);
  });
});

describe("execution usage", () => {
  it("counts key and value runs once and excludes the rejected pass", async () => {
    const result = await withRedactedTelemetry({
      adapter: "openai-compatible",
      request: { prompt: "ok", response_format: { field: "ok" } },
      response: { choices: [{ text: "ok" }] },
      redaction: {
        builtInDetectors: ["email"],
        limits: { maxDetectorRuns: 3 },
      },
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "max_detector_runs_exceeded" },
      report: { timings: { detectorRuns: 3 } },
    });
  });
  it("checks the operation deadline after the last replacement", async () => {
    let now = 1;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const result = await redactJsonLike(["ab"], {
      ...overlapping(2),
      limits: { maxTotalDurationMs: 10 },
      replacement() {
        now += 12;
        return "removed";
      },
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "max_total_duration_exceeded" },
    });
    expect(result).not.toHaveProperty("value");
  });
});
