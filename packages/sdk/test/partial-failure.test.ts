import { expect, it, vi } from "vitest";
import { withRedactedTelemetry } from "../src/index.js";

it("preserves response failure and prior counts when the report sink rejects", async () => {
  const onReport = vi.fn(async () => {
    await Promise.resolve();
    throw new Error("sink unavailable");
  });
  const result = await withRedactedTelemetry({
    adapter: "openai-compatible",
    request: { prompt: "request@example.invalid" },
    response: {
      choices: [
        { text: "https://example.invalid/sample" },
        { message: { tool_calls: [{ function: { arguments: "{" } }] } },
      ],
    },
    reportContext: { attemptId: "attempt-1" },
    onReport,
  });

  const primary = "malformed_tool_arguments";
  const counts = { email: 1, url: 1 };
  expect(onReport).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      status: "failed",
      totalRedactions: 2,
      countsByReason: counts,
      warnings: [expect.objectContaining({ code: primary })],
    }),
    expect.objectContaining({
      attributes: expect.objectContaining({
        "genai_redactor.redaction.warning_codes": [primary],
        "genai_redactor.redaction.total_count": 2,
      }),
    }),
    { attemptId: "attempt-1", droppedContextKeys: [] },
  );
  expect(result).toMatchObject({
    ok: false,
    error: { code: primary },
    report: { status: "failed", totalRedactions: 2, countsByReason: counts },
    telemetry: {
      attributes: {
        "genai_redactor.redaction.status": "failed",
        "genai_redactor.redaction.total_count": 2,
        "genai_redactor.redaction.warning_codes": [
          primary,
          "report_callback_failed",
        ],
      },
    },
  });
  expect(result.warnings.map(({ code }) => code)).toEqual([
    primary,
    "report_callback_failed",
  ]);
  expect(result.report.warnings).toEqual(result.warnings);
  expect(result).not.toHaveProperty("value");
  expect(JSON.stringify([result, onReport.mock.calls])).not.toContain(
    "example.invalid",
  );
});
