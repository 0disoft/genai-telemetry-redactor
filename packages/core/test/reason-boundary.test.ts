import { describe, expect, it } from "vitest";
import {
  createRedactionProfile,
  defaultReplacementToken,
  redactText,
  type Detector,
  type RedactionReason,
} from "../src/index.js";

describe("custom reason boundary", () => {
  const reason: RedactionReason = `custom:token_${"A".repeat(8)}`;
  it("omits credential-shaped labels from direct replacement and profiles", () => {
    expect(defaultReplacementToken(reason)).toBe("[REDACTED:custom]");
    expect(defaultReplacementToken("custom:account")).toBe(
      "[REDACTED:custom:account]",
    );
    const profile = createRedactionProfile({
      detectors: [{ id: "example", reasons: [reason], detect: () => [] }],
    });
    expect(profile.ok).toBe(false);
    expect(JSON.stringify(profile)).not.toContain(reason);
  });
  it.each([1, 2])(
    "never echoes an unsafe dynamic reason with range end %i",
    async (end) => {
      const detector: Detector = {
        id: "example",
        reasons: ["custom:account"],
        detect: () => [{ start: 0, end, reason }],
      };
      const result = await redactText("x", { detectors: [detector] });
      expect(result).toMatchObject({
        ok: false,
        error: {
          code:
            end === 1 ? "invalid_redaction_reason" : "invalid_detection_range",
        },
      });
      expect(JSON.stringify(result)).not.toContain(reason);
    },
  );
});
