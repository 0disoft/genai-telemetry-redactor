import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import {
  compareRedactionPolicies,
  evaluateRedactionPolicy,
  importRedactionPolicy,
  type PolicyQualitySample,
  type PolicyQualityThresholds,
} from "../packages/core/src/index.js";

type Suite = {
  policy: unknown;
  samples: readonly PolicyQualitySample[];
  thresholds?: PolicyQualityThresholds;
  baseline?: unknown;
  comparisonLimits?: Partial<
    Record<
      | "maxChangedSamples"
      | "maxAddedRedactions"
      | "maxRemovedRedactions"
      | "maxAddedOmissions"
      | "maxRemovedOmissions",
      number
    >
  >;
};
function invalid(): never {
  throw new TypeError("Invalid synthetic policy suite.");
}
export async function checkPolicyQuality(suite: Suite) {
  if (
    !suite ||
    typeof suite !== "object" ||
    Object.keys(suite).some(
      (k) =>
        ![
          "policy",
          "samples",
          "baseline",
          "thresholds",
          "comparisonLimits",
        ].includes(k),
    )
  )
    invalid();
  const profile = importRedactionPolicy(suite.policy);
  const { samples, thresholds, comparisonLimits: limits = {} } = suite;
  const baseline =
    suite.baseline === undefined
      ? undefined
      : importRedactionPolicy(suite.baseline);
  if (!baseline && suite.comparisonLimits !== undefined) invalid();
  if (!limits || typeof limits !== "object" || Array.isArray(limits)) invalid();
  for (const [key, n] of Object.entries(limits)) {
    if (
      ![
        "maxChangedSamples",
        "maxAddedRedactions",
        "maxRemovedRedactions",
        "maxAddedOmissions",
        "maxRemovedOmissions",
      ].includes(key) ||
      !Number.isSafeInteger(n) ||
      n < 0
    )
      invalid();
  }
  const result = await evaluateRedactionPolicy({
    profile,
    samples,
    ...(thresholds === undefined ? {} : { thresholds }),
  });
  if (!baseline) return result;
  const comparison = await compareRedactionPolicies({
    baseline,
    candidate: profile,
    samples: samples.map(({ input, scope }) => ({
      input,
      ...(scope === undefined ? {} : { scope }),
    })),
  });
  const passed =
    result.passed &&
    comparison.failedSamples === 0 &&
    comparison.changedSamples <= (limits.maxChangedSamples ?? Infinity) &&
    comparison.addedRedactions <= (limits.maxAddedRedactions ?? Infinity) &&
    comparison.removedRedactions <= (limits.maxRemovedRedactions ?? Infinity) &&
    comparison.addedOmissions <= (limits.maxAddedOmissions ?? Infinity) &&
    comparison.removedOmissions <= (limits.maxRemovedOmissions ?? Infinity);
  return { ...result, comparison, passed };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const file = process.argv[2];
    if (!file || process.argv.length !== 3) invalid();
    const result = await checkPolicyQuality(
      JSON.parse(await readFile(file, "utf8")),
    );
    process.stdout.write(JSON.stringify(result) + "\n");
    if (!result.passed) process.exitCode = 1;
  } catch {
    process.stdout.write(
      JSON.stringify({ passed: false, error: "invalid_policy_suite" }) + "\n",
    );
    process.exitCode = 2;
  }
}
