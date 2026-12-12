import { expect, it } from "vitest";
import { checkPolicyQuality } from "./check-policy-quality.js";
it("applies change allowances independently of expected output quality", async () => {
  const suite = {
    policy: { policyVersion: 1, builtInDetectors: ["ip_address"] },
    baseline: { policyVersion: 1, builtInDetectors: ["email"] },
    samples: [
      { input: "a@example.invalid", expectedOutput: "a@example.invalid" },
    ],
  };
  const blocked = await checkPolicyQuality({
    ...suite,
    comparisonLimits: { maxRemovedRedactions: 0 },
  });
  expect(blocked).toMatchObject({
    passed: false,
    outputMismatches: 0,
    comparison: { removedRedactions: 1 },
  });
  expect(JSON.stringify(blocked)).not.toContain("example.invalid");
  expect(
    (
      await checkPolicyQuality({
        ...suite,
        comparisonLimits: { maxRemovedRedactions: 1 },
      })
    ).passed,
  ).toBe(true);
  await expect(
    checkPolicyQuality({
      ...suite,
      comparisonLimits: { maxAddedRedactions: -1 },
    }),
  ).rejects.toThrow();
});
