import { expect, it, vi } from "vitest";
import { createBufferedTextStreamRedactor, redactText } from "../src/index.js";

it("observes cancellation even if detector setup throws synchronously", async () => {
  const controller = new AbortController();
  const result = await redactText("sample", {
    signal: controller.signal,
    builtInDetectors: false,
    detectors: [
      {
        id: "interrupt",
        reasons: ["email"],
        detect() {
          controller.abort();
          throw new Error("setup interrupted");
        },
      },
    ],
  });
  expect(result).toMatchObject({
    ok: false,
    error: { code: "redaction_aborted" },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
});

it.each([
  [5, 20, "detector_timeout"],
  [20, 5, "max_total_duration_exceeded"],
] as const)(
  "enforces the earlier deadline (%i, %i) before timers run",
  async (maxDetectorDurationMs, maxTotalDurationMs, code) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(100);
    const cancelled = vi.fn();
    try {
      const result = await redactText("sample", {
        builtInDetectors: false,
        limits: { maxDetectorDurationMs, maxTotalDurationMs },
        detectors: [
          {
            id: "late",
            reasons: ["email"],
            async detect(_input, { signal }) {
              signal.addEventListener("abort", cancelled, { once: true });
              await Promise.resolve();
              clock.mockReturnValue(125);
              return [];
            },
          },
        ],
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code, detectorId: "late" },
      });
      expect(cancelled).toHaveBeenCalledOnce();
    } finally {
      clock.mockRestore();
    }
  },
);

it.each([false, true])(
  "drops the result if a replacement aborts (buffered=%s)",
  async (buffered) => {
    const controller = new AbortController();
    const replacement = vi.fn(() => {
      controller.abort();
      return "hidden";
    });
    const options = { signal: controller.signal, replacement };
    const sample = "a@example.invalid b@example.invalid";
    const stream = createBufferedTextStreamRedactor(options);
    if (buffered) expect(stream.push(sample).ok).toBe(true);
    const result = await (buffered
      ? stream.close()
      : redactText(sample, options));
    expect(replacement).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      ok: false,
      error: { code: "redaction_aborted" },
      report: { status: "failed" },
    });
    expect(result).not.toHaveProperty("value");
  },
);
