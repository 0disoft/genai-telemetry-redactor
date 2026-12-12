import { describe, it, expect } from "vitest";
import {
  evaluateDetectorQuality,
  scoreRanges,
} from "./check-detector-quality.js";
describe("synthetic detector quality", () => {
  it("counts missed, duplicate and incorrect ranges", () => {
    expect(scoreRanges(["a", "b"], ["a", "a", "c"])).toEqual({
      truePositives: 1,
      falsePositives: 2,
      falseNegatives: 1,
      precision: 1 / 3,
      recall: 1 / 2,
      f1: 0.4,
    });
  });
  it("keeps exact matches and overlap policy stable without printing samples", async () => {
    const result = await evaluateDetectorQuality();
    expect(Object.keys(result.categories).sort()).toEqual([
      "api_key",
      "bearer_token",
      "email",
      "ip_address",
      "jwt",
      "payment_card",
      "phone",
      "url",
    ]);
    for (const category of Object.values(result.categories))
      expect(category.f1).toBe(1);
    expect(result.outputMismatches).toBe(0);
    expect(result.overlaps).toEqual({ samples: 2, blocked: 1, blockRate: 0.5 });
    expect(JSON.stringify(result)).not.toContain("example.invalid");
  });
});
