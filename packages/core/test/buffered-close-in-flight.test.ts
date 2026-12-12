import { expect, it, vi } from "vitest";
import {
  createBufferedTextStreamRedactor,
  type Detection,
} from "../src/index.js";

it.each(["success", "failure"])(
  "seals the buffer while the first close awaits detector %s",
  async (outcome) => {
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<Detection[]>();
    const detect = vi.fn((input: string) => {
      started.resolve();
      return pending.promise;
    });
    const stream = createBufferedTextStreamRedactor({
      builtInDetectors: false,
      detectors: [{ id: "fixture", reasons: ["email"], detect }],
    });
    const address = "sample@example.invalid";
    expect(stream.push(address)).toMatchObject({
      ok: true,
      value: { contentOmitted: true, content: "" },
    });
    const first = stream.close();
    await started.promise;
    const late = stream.push("late");
    const repeated = await stream.close();
    expect(late).toMatchObject({ ok: false, error: { code: "stream_closed" } });
    expect(repeated).toMatchObject({
      ok: false,
      error: { code: "stream_already_closed" },
    });
    expect(late).not.toHaveProperty("value");
    expect(repeated).not.toHaveProperty("value");

    if (outcome === "success") {
      pending.resolve([{ start: 0, end: address.length, reason: "email" }]);
      await expect(first).resolves.toMatchObject({
        ok: true,
        value: "[REDACTED:email]",
        report: { totalRedactions: 1, countsByReason: { email: 1 } },
      });
    } else {
      pending.reject(new Error("fixture failure"));
      const failed = await first;
      expect(failed).toMatchObject({
        ok: false,
        error: { code: "detector_failed", detectorId: "fixture" },
      });
      expect(failed).not.toHaveProperty("value");
    }
    await expect(stream.close()).resolves.toMatchObject({
      ok: false,
      error: { code: "stream_already_closed" },
    });
    expect(detect).toHaveBeenCalledOnce();
    expect(detect.mock.calls[0]?.[0]).toBe(address);
  },
);
