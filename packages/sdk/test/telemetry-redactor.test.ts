import { describe, it, expect, vi, expectTypeOf } from "vitest";
import { createRedactionProfile } from "../../core/src/index.js";
import {
  createTelemetryRedactor,
  withRedactedTelemetry,
  type TelemetryRedactorOptions,
} from "../src/index.js";
import { applyRedactionMetadata } from "../../otel/src/index.js";

const adapter = "openai-compatible";
const email = "test@example.invalid";
const request = {
  model: "sample-model",
  messages: [{ role: "user", content: email }],
};
const response = {
  model: "sample-reply",
  choices: [{ text: email }],
  usage: { prompt_tokens: 8, completion_tokens: 3, total_tokens: 11 },
};
describe("reusable SDK", () => {
  it("isolates budgets, cancellation and report context across concurrent calls", async () => {
    const profile = createRedactionProfile({
      limits: { maxTotalDetections: 1 },
    });
    if (!profile.ok) throw Error("profile");
    const instance = createTelemetryRedactor({
      adapter,
      redaction: { profile: profile.value },
    });
    const [a, b, c, d] = await Promise.all([
      instance.redact({ request, reportContext: { attemptId: "a" } }),
      instance.redact({ request, reportContext: { attemptId: "b" } }),
      instance.redact({ request, signal: AbortSignal.abort() }),
      instance.redact({ request, response }),
    ]);
    expect(a).toMatchObject({
      ok: true,
      reportContext: { attemptId: "a" },
      report: { totalRedactions: 1 },
    });
    expect(b).toMatchObject({
      ok: true,
      reportContext: { attemptId: "b" },
      report: { totalRedactions: 1 },
    });
    expect(c).toMatchObject({
      ok: false,
      error: { code: "redaction_aborted" },
    });
    expect(d).toMatchObject({
      ok: false,
      error: { code: "max_total_detections_exceeded" },
    });
    expect(d.telemetry.attributes).not.toHaveProperty("gen_ai.request.model");
    expect((await instance.redact({ request })).ok).toBe(true);
  });
  it("snapshots defaults and merges overrides per token counter", async () => {
    const defaults = {
      providerName: "sample",
      tokenUsage: { inputTokens: 10 },
    };
    const limits = { maxTotalDetections: 3 };
    const instance = createTelemetryRedactor({
      adapter,
      telemetry: defaults,
      redaction: { limits },
    });
    defaults.providerName = "changed";
    defaults.tokenUsage.inputTokens = 33;
    limits.maxTotalDetections = 1;
    const result = await instance.redact({
      request,
      response,
      telemetry: { tokenUsage: { outputTokens: 0 }, requestModel: "override" },
    });
    expect(result.ok).toBe(true);
    expect(result.telemetry.attributes).toMatchObject({
      "gen_ai.provider.name": "sample",
      "gen_ai.request.model": "override",
      "gen_ai.response.model": "sample-reply",
      "gen_ai.usage.input_tokens": 10,
      "gen_ai.usage.output_tokens": 0,
      "genai_redactor.usage.total_tokens": 11,
    });
  });
  it("does not change one-shot defaults or guess providers", async () => {
    const original = await withRedactedTelemetry({
      adapter,
      request,
      response,
    });
    expect(original.telemetry.attributes).not.toHaveProperty(
      "gen_ai.request.model",
    );
    const extracted = await withRedactedTelemetry({
      adapter,
      request,
      response,
      extractMetadata: true,
    });
    expect(extracted.telemetry.attributes["gen_ai.usage.input_tokens"]).toBe(8);
    expect(
      extracted.telemetry.attributes["gen_ai.provider.name"],
    ).toBeUndefined();
    const disabled = await createTelemetryRedactor({
      adapter,
      extractMetadata: false,
    }).redact({ request, response });
    expect(disabled.ok).toBe(true);
    for (const key of [
      "gen_ai.request.model",
      "gen_ai.response.model",
      "gen_ai.usage.input_tokens",
      "gen_ai.usage.output_tokens",
      "genai_redactor.usage.total_tokens",
    ]) {
      expect(original.telemetry.attributes[key]).toBeUndefined();
      expect(disabled.telemetry.attributes[key]).toBeUndefined();
    }
  });
  it.each(["openai-responses", "anthropic-messages"] as const)(
    "extracts only validated %s metadata",
    async (adapter) => {
      const usage = {
        input_tokens: 7,
        output_tokens: 4,
        total_tokens: -1,
        other: email,
      };
      const instance = createTelemetryRedactor({ adapter });
      const result = await instance.redact(
        adapter === "openai-responses"
          ? {
              request: { input: "sample", model: email },
              response: { output: [], usage },
            }
          : {
              request: {
                model: email,
                messages: [{ role: "user", content: "sample" }],
              },
              response: { content: [{ type: "text", text: "sample" }], usage },
            },
      );
      expect(result.ok).toBe(true);
      expect(result.telemetry.attributes).toMatchObject({
        "gen_ai.usage.input_tokens": 7,
        "gen_ai.usage.output_tokens": 4,
      });
      expect(result.telemetry.droppedMetadataKeys).toContain("requestModel");
      expect(
        result.telemetry.attributes["genai_redactor.usage.total_tokens"],
      ).toBeUndefined();
      expect(JSON.stringify(result.telemetry)).not.toContain(email);
    },
  );
  it("does not recover omitted usage or fall back from invalid overrides", async () => {
    const instance = createTelemetryRedactor({
      adapter,
      redaction: { fieldRules: [{ path: ["prompt_tokens"], action: "mask" }] },
    });
    const result = await instance.redact({
      request,
      response,
      telemetry: { responseModel: email },
    });
    expect(result.ok).toBe(true);
    expect(
      result.telemetry.attributes["gen_ai.usage.input_tokens"],
    ).toBeUndefined();
    expect(
      result.telemetry.attributes["gen_ai.response.model"],
    ).toBeUndefined();
  });
  it.each([
    { adapter: "other" },
    { adapter, anthropicMessages: {} },
    { adapter, redaction: { signal: AbortSignal.abort() } },
    { adapter, redaction: { profile: {} } },
    { adapter, redaction: { builtInDetectors: false } },
    { adapter, openAICompatible: { redactToolNames: 1 } },
  ])("rejects invalid configuration %#", (options) => {
    expect(() =>
      createTelemetryRedactor(options as TelemetryRedactorOptions),
    ).toThrow("Invalid telemetry redactor configuration.");
  });
  it("runs once and separates the model result, report and telemetry", async () => {
    const execute = vi.fn(async () => response);
    const setAttributes = vi.fn();
    const onReport = vi.fn((_report, metadata) => {
      expect(applyRedactionMetadata({ setAttributes }, metadata)).toBe(true);
    });
    const instance = createTelemetryRedactor({ adapter, onReport });
    const result = await instance.run({ execute, request });
    expectTypeOf(result.response).toEqualTypeOf<typeof response>();
    expect(result.response).toBe(response);
    expect(result.redaction.ok).toBe(true);
    expect(JSON.stringify(result.redaction)).not.toContain(email);
    expect(JSON.stringify(onReport.mock.calls)).not.toContain(email);
    expect(execute).toHaveBeenCalledOnce();
    expect(onReport).toHaveBeenCalledOnce();
    expect(setAttributes).toHaveBeenCalledWith(
      expect.objectContaining({
        "genai_redactor.operation.duration_ms": expect.any(Number),
        "genai_redactor.redaction.total_count": 2,
      }),
    );
  });
  it("keeps the model response on redaction and callback failure without retry", async () => {
    const raw = { unsupported: email };
    const execute = vi.fn(async () => raw);
    const instance = createTelemetryRedactor({
      adapter,
      onReport: async () => {
        throw Error(email);
      },
    });
    const result = await instance.run({
      request,
      execute,
      telemetry: { latencyMs: 0 },
    });
    expect(result.response).toBe(raw);
    expect(result.redaction.ok).toBe(false);
    expect(result.redaction).not.toHaveProperty("value");
    expect(
      result.redaction.telemetry.attributes[
        "genai_redactor.operation.duration_ms"
      ],
    ).toBe(0);
    expect(result.redaction.warnings).toContainEqual({
      code: "report_callback_failed",
    });
    expect(JSON.stringify(result.redaction)).not.toContain(email);
    expect(execute).toHaveBeenCalledOnce();
  });
  it.each([true, false])(
    "rethrows original failure without reading it, synchronous=%s",
    async (sync) => {
      const failure = new Error(email);
      const execute = vi.fn(() => {
        if (sync) throw failure;
        return Promise.reject(failure);
      });
      const onReport = vi.fn(() => {
        throw Error("callback");
      });
      await expect(
        createTelemetryRedactor({ adapter, onReport }).run({
          request,
          execute,
        }),
      ).rejects.toBe(failure);
      expect(execute).toHaveBeenCalledOnce();
      expect(onReport).toHaveBeenCalledOnce();
      expect(onReport).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          attributes: expect.objectContaining({
            "error.type": "model_call_failed",
          }),
        }),
        expect.anything(),
      );
      expect(JSON.stringify(onReport.mock.calls)).not.toContain(email);
    },
  );
});
