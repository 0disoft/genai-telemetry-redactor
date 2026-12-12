import { expect, it, vi } from "vitest";
import { redactText } from "../src/index.js";

it.each([
  [{ maxDetectorDurationMs: 10 }, 10, "detector_timeout"],
  [{ maxTotalDurationMs: 10 }, 11, "max_total_duration_exceeded"],
  [{ maxDetectorDurationMs: 10 }, 9, "detector_failed"],
] as const)(
  "classifies a rejection after %j at %i ms",
  async (limits, elapsed, code) => {
    let now = 100;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    const cancelled = vi.fn();
    try {
      const result = await redactText("sample", {
        limits,
        builtInDetectors: false,
        detectors: [
          {
            id: "fixture",
            reasons: ["custom:fixture"],
            detect(_, context) {
              context.signal.addEventListener("abort", cancelled);
              now += elapsed;
              return Promise.reject(new Error("detector detail"));
            },
          },
        ],
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code, detectorId: "fixture" },
      });
      expect(cancelled).toHaveBeenCalledTimes(elapsed >= 10 ? 1 : 0);
      expect(JSON.stringify(result)).not.toContain("detector detail");
    } finally {
      clock.mockRestore();
    }
  },
);
