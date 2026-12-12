import { expect, it, vi } from "vitest";
import { redactText, type Detection } from "../src/index.js";

it("honors cancellation between detector resolution and consuming its results", async () => {
  const match: Detection = { reason: "email", start: 0, end: 1 };
  for (const hits of [[], [match]]) {
    const controller = new AbortController();
    const replacement = vi.fn(() => "masked");
    const result = await redactText("x", {
      builtInDetectors: false,
      signal: controller.signal,
      replacement,
      detectors: [
        {
          id: "example",
          reasons: ["email"],
          detect() {
            // Let the detector race settle and its continuation run, then
            // abort before the outer redaction loop resumes.
            queueMicrotask(() =>
              queueMicrotask(() => queueMicrotask(() => controller.abort())),
            );
            return hits;
          },
        },
      ],
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "redaction_aborted" },
      report: { status: "failed", timings: { detectorRuns: 1 } },
    });
    expect(result).not.toHaveProperty("value");
    expect(replacement).not.toHaveBeenCalled();
  }
});
