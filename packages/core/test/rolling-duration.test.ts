import { expect, it, vi } from "vitest";
import { createBuiltInRollingTextStreamRedactor } from "../src/index.js";

it.each([3, 4])(
  "charges prior flushes but not idle time when close takes %i ms",
  async (tailCost) => {
    let now = 100;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      const replacement = vi.fn(() => {
        now += 6;
        return "masked";
      });
      const stream = createBuiltInRollingTextStreamRedactor({
        builtInDetectors: ["email"],
        limits: { maxTotalDurationMs: 10 },
        replacement,
      });
      const tail = "last@example.invalid";
      expect(await stream.push("first@example.invalid " + tail)).toMatchObject({
        ok: true,
        value: {
          content: "masked ",
          final: false,
          retainedCodeUnits: tail.length,
        },
        report: { totalRedactions: 1, timings: { durationMs: 6 } },
      });
      now += 1000;
      replacement.mockImplementationOnce(() => {
        now += tailCost;
        return "masked";
      });
      const result = await stream.close();
      expect(replacement).toHaveBeenCalledTimes(2);
      if (tailCost === 3) {
        expect(result).toMatchObject({
          ok: true,
          value: { content: "masked", final: true, retainedCodeUnits: 0 },
          report: { totalRedactions: 1, timings: { durationMs: 3 } },
        });
      } else {
        for (const failure of [
          result,
          await stream.push("late"),
          await stream.close(),
        ]) {
          expect(failure).toMatchObject({
            ok: false,
            error: { code: "max_total_duration_exceeded" },
            report: { status: "failed" },
          });
          expect(failure).not.toHaveProperty("value");
          expect(JSON.stringify(failure)).not.toContain(tail);
        }
      }
    } finally {
      clock.mockRestore();
    }
  },
);
