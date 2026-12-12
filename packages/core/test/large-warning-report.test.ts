import { expect, it } from "vitest";
import { redactJsonLike, type Detection } from "../src/index.js";

it("preserves large overlap reports within the configured detection limit", async () => {
  const count = 150_001;
  const match: Detection = { reason: "email", start: 0, end: 1 };
  const result = await redactJsonLike("x", {
    builtInDetectors: false,
    detectors: [
      {
        id: "overlap",
        reasons: ["email"],
        detect: () => Array<Detection>(count).fill(match),
      },
    ],
    limits: { maxTotalDetections: count },
  });

  expect(result.ok).toBe(true);
  if (!result.ok) throw Error(result.error.code);
  expect(result.value).toBe("[REDACTED:email]");
  expect(result.report.totalRedactions).toBe(1);
  expect(result.warnings).toHaveLength(count - 1);
  expect(result.report.warnings).toHaveLength(count - 1);
  expect(result.warnings.every((w) => w.code === "overlapping_detection")).toBe(
    true,
  );
});
