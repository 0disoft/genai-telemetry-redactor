import {
  compareRedactionPolicies,
  exportRedactionPolicy,
  importRedactionPolicy,
  evaluateRedactionPolicy,
} from "genai-telemetry-redactor";
const baseline = importRedactionPolicy({
  policyVersion: 1,
  builtInDetectors: ["email"],
});
const candidate = importRedactionPolicy({
  ...exportRedactionPolicy(baseline),
  fieldRules: [{ path: ["internal"], action: "omit" }],
});
const input = { internal: 7, contact: "a@example.invalid" };
const comparison = await compareRedactionPolicies({
  baseline,
  candidate,
  samples: [{ input }],
});
const quality = await evaluateRedactionPolicy({
  profile: candidate,
  samples: [
    {
      input,
      expectedOutput: { contact: "[REDACTED:email]" },
      expectedOmissions: 1,
    },
    {
      input: "a@example.invalid",
      expectedRanges: [{ start: 0, end: 17, reason: "email" }],
    },
  ],
});
if (
  comparison.failedSamples ||
  comparison.addedOmissions !== 1 ||
  !quality.passed
)
  throw Error("Policy check failed");
