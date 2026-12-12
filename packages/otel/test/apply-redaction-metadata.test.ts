import { describe, it, expect, vi } from "vitest";
import {
  applyRedactionMetadata,
  mapRedactionReportToGenAIMetadata,
} from "../src/index.js";
function mapped() {
  return mapRedactionReportToGenAIMetadata(
    {
      status: "failed",
      warnings: [{ code: "unsupported_provider_shape" }],
      totalRedactions: 3,
      countsByReason: { field: 1, email: 1, other: 1 },
      timings: { durationMs: 0.1, detectorDurationMs: 0.05, detectorRuns: 3 },
    },
    {
      providerName: "example",
      operationName: "chat",
      requestModel: "sample",
      responseModel: "example",
      tokenUsage: { inputTokens: 2, outputTokens: 0, totalTokens: 2 },
      latencyMs: 0.5,
      errorClass: "model_call_failed",
    },
  );
}
describe("span writer", () => {
  it("sends only a detached validated map in one call", () => {
    const metadata = mapped();
    const setAttributes = vi.fn();
    expect(applyRedactionMetadata({ setAttributes }, metadata)).toBe(true);
    expect(setAttributes).toHaveBeenCalledExactlyOnceWith(metadata.attributes);
    setAttributes.mock.calls[0]![0][
      "genai_redactor.redaction.warning_codes"
    ].push("changed");
    expect(metadata.attributes).toEqual(mapped().attributes);
  });
  it.each([
    ["gen_ai.input.messages", "private"],
    ["genai_redactor.content_capture.enabled", true],
    ["gen_ai.request.model", "test@example.invalid"],
    ["gen_ai.usage.input_tokens", -2],
    ["genai_redactor.redaction.reason_count.private", 1],
    ["genai_redactor.redaction.warning_codes", ["private"]],
    ["genai_redactor.otel.genai.semconv.source", "private"],
    ["genai_redactor.operation.duration_ms", Infinity],
  ] as const)("rejects tampered %s before any write", (key, value) => {
    const metadata = mapped();
    metadata.attributes[key] = value;
    const setAttributes = vi.fn();
    expect(applyRedactionMetadata({ setAttributes }, metadata)).toBe(false);
    expect(setAttributes).not.toHaveBeenCalled();
  });
  it("avoids accessors and contains writer exceptions", () => {
    const get = vi.fn();
    const metadata = mapped();
    Object.defineProperty(metadata.attributes, "gen_ai.provider.name", { get });
    const setAttributes = vi.fn(() => {
      throw Error("writer");
    });
    expect(applyRedactionMetadata({ setAttributes }, metadata)).toBe(false);
    expect(get).not.toHaveBeenCalled();
    expect(applyRedactionMetadata({ setAttributes }, mapped())).toBe(false);
    expect(setAttributes).toHaveBeenCalledOnce();
  });
});

it("rechecks every stream counter and duration before writing", () => {
  const stream = {
    peakActiveParts: 1,
    peakRetainedLength: 4,
    peakPendingOutputLength: 3,
    completedParts: 1,
    firstOutputReadyMs: 0.4,
    providerWaitMs: 0.2,
    toolProcessingMs: 0,
  };
  const report = {
    status: "unchanged" as const,
    totalRedactions: 0,
    countsByReason: {},
    warnings: [],
    timings: { stream },
  };
  const metadata = mapRedactionReportToGenAIMetadata(report);
  const setAttributes = vi.fn();
  expect(applyRedactionMetadata({ setAttributes }, metadata)).toBe(true);
  const keys = Object.keys(metadata.attributes).filter((k) =>
    k.startsWith("genai_redactor.stream."),
  );
  expect(keys).toHaveLength(7);
  for (const key of keys) {
    const attributes = {
      ...metadata.attributes,
      [key]: key.endsWith("_ms") ? Infinity : 1.5,
    };
    expect(
      applyRedactionMetadata(
        { setAttributes },
        { attributes, droppedMetadataKeys: [] },
      ),
    ).toBe(false);
  }
  expect(setAttributes).toHaveBeenCalledOnce();
  stream.peakActiveParts = -1;
  stream.providerWaitMs = NaN;
  const dropped = mapRedactionReportToGenAIMetadata(report);
  expect(dropped.droppedMetadataKeys).toEqual([
    "report.timings.stream.peakActiveParts",
    "report.timings.stream.providerWaitMs",
  ]);
  expect(applyRedactionMetadata({ setAttributes }, dropped)).toBe(true);
});
