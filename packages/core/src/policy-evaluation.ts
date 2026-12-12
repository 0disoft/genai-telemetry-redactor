import { isDeepStrictEqual } from "node:util";
import { builtInMatcher } from "./built-in-detectors.js";
import { isSafeReason } from "./detector-policy.js";
import { ExecutionBudget } from "./execution-budget.js";
import { profileOptions } from "./policy-document.js";
import { isValidDetection } from "./redact-text.js";
import { scoreRanges } from "./range-score.js";
import { OMITTED, redactJsonLikeWithBudget } from "./redact-json-like.js";
import type { RedactionProfile } from "./redaction-profile.js";
import { CONTENT_SCOPES } from "./structural-policy.js";
import type { ContentScope, Detection, RedactionOptions } from "./types.js";

export type PolicySample = { input: unknown; scope?: ContentScope };
export type PolicyQualitySample = PolicySample & {
  expectedOutput?: unknown;
  expectedRanges?: readonly Detection[];
  expectedOmissions?: number;
  expectedRootOmitted?: boolean;
};
export type PolicyQualityThresholds = {
  minPrecision?: number;
  minRecall?: number;
  maxOutputMismatches?: number;
  maxOmissionMismatches?: number;
};

function invalid(): never {
  throw new TypeError("Invalid policy evaluation settings or samples.");
}
function checkKeys(value: unknown, allowed: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) invalid();
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (
      typeof key !== "string" ||
      !allowed.includes(key) ||
      !d?.enumerable ||
      !("value" in d)
    )
      invalid();
  }
}
function prepare(profile: RedactionProfile, allow: boolean) {
  const options = profileOptions(profile);
  if (
    typeof allow !== "boolean" ||
    (!allow &&
      (options.replacement ||
        options.detectors?.some((d) => !builtInMatcher(d))))
  )
    invalid();
  return options;
}
function checkSample(sample: PolicySample, extra: string[] = []) {
  checkKeys(sample, ["input", "scope", ...extra]);
  if (
    !Object.hasOwn(sample, "input") ||
    (sample.scope !== undefined && !CONTENT_SCOPES.includes(sample.scope))
  )
    invalid();
}
async function run(options: RedactionOptions, { input, scope }: PolicySample) {
  const budget = new ExecutionBudget(options);
  const audit = {
    path: "$",
    edits: new Set<string>(),
    omissions: new Set<string>(),
    ranges: new Array<string>(),
  };
  budget.audit = audit;
  const result = await redactJsonLikeWithBudget(
    input,
    options,
    budget,
    "$",
    scope,
  );
  return { result, audit, runs: budget.detectorRuns };
}
function difference(left: Set<string>, right: Set<string>) {
  let count = 0;
  for (const item of left) if (!right.has(item)) count++;
  return count;
}

export async function compareRedactionPolicies({
  baseline,
  candidate,
  samples,
  allowCustomCode = false,
}: {
  baseline: RedactionProfile;
  candidate: RedactionProfile;
  samples: readonly PolicySample[];
  allowCustomCode?: boolean;
}) {
  const before = prepare(baseline, allowCustomCode),
    after = prepare(candidate, allowCustomCode);
  if (!Array.isArray(samples) || !samples.length) invalid();
  for (const sample of samples) checkSample(sample);
  const stats = {
    sampleCount: samples.length,
    changedSamples: 0,
    addedRedactions: 0,
    removedRedactions: 0,
    addedOmissions: 0,
    removedOmissions: 0,
    failedSamples: 0,
    baselineFailures: 0,
    candidateFailures: 0,
    detectorRunsDelta: 0,
  };
  for (const sample of samples) {
    const a = await run(before, sample),
      b = await run(after, sample);
    stats.detectorRunsDelta += b.runs - a.runs;
    if (!a.result.ok || !b.result.ok) {
      stats.failedSamples++;
      if (!a.result.ok) stats.baselineFailures++;
      if (!b.result.ok) stats.candidateFailures++;
      continue;
    }
    const added = difference(b.audit.edits, a.audit.edits),
      removed = difference(a.audit.edits, b.audit.edits);
    if (added || removed || !isDeepStrictEqual(a.result.value, b.result.value))
      stats.changedSamples++;
    stats.addedRedactions += added;
    stats.removedRedactions += removed;
    stats.addedOmissions += difference(b.audit.omissions, a.audit.omissions);
    stats.removedOmissions += difference(a.audit.omissions, b.audit.omissions);
  }
  return stats;
}

function checkExpected(sample: PolicyQualitySample) {
  checkSample(sample, [
    "expectedOutput",
    "expectedRanges",
    "expectedOmissions",
    "expectedRootOmitted",
  ]);
  const { expectedRanges, expectedOmissions, expectedRootOmitted, input } =
    sample;
  const output = Object.hasOwn(sample, "expectedOutput");
  if (
    !output &&
    expectedRanges === undefined &&
    expectedOmissions === undefined &&
    expectedRootOmitted === undefined
  )
    invalid();
  if (
    expectedRootOmitted !== undefined &&
    (typeof expectedRootOmitted !== "boolean" ||
      (expectedRootOmitted && output))
  )
    invalid();
  if (
    expectedOmissions !== undefined &&
    (!Number.isSafeInteger(expectedOmissions) || expectedOmissions < 0)
  )
    invalid();
  if (expectedRanges === undefined) return;
  if (typeof input !== "string" || !Array.isArray(expectedRanges)) invalid();
  let previous = 0;
  for (const range of expectedRanges) {
    checkKeys(range, ["start", "end", "reason"]);
    const { start, end, reason } = range;
    if (
      !isSafeReason(reason) ||
      !isValidDetection(input, range) ||
      start < previous
    )
      invalid();
    previous = end;
  }
}

export async function evaluateRedactionPolicy({
  profile,
  samples,
  thresholds = {},
  allowCustomCode = false,
}: {
  profile: RedactionProfile;
  samples: readonly PolicyQualitySample[];
  thresholds?: PolicyQualityThresholds;
  allowCustomCode?: boolean;
}) {
  const options = prepare(profile, allowCustomCode);
  if (!Array.isArray(samples) || !samples.length) invalid();
  checkKeys(thresholds, [
    "minPrecision",
    "minRecall",
    "maxOutputMismatches",
    "maxOmissionMismatches",
  ]);
  for (const [key, n] of Object.entries(thresholds)) {
    if (
      !Number.isFinite(n) ||
      n < 0 ||
      (key.startsWith("min") ? n > 1 : !Number.isSafeInteger(n))
    )
      invalid();
  }
  for (const sample of samples) checkExpected(sample);
  if (
    (thresholds.minPrecision !== undefined ||
      thresholds.minRecall !== undefined) &&
    !samples.some((s) => s.expectedRanges !== undefined)
  )
    invalid();
  let failedSamples = 0,
    outputMismatches = 0,
    omissionMismatches = 0,
    rangeSamples = 0;
  let truePositives = 0,
    falsePositives = 0,
    falseNegatives = 0;
  for (const sample of samples) {
    const { result, audit } = await run(options, sample);
    if (!result.ok) {
      failedSamples++;
      continue;
    }
    if (
      Object.hasOwn(sample, "expectedOutput") &&
      !isDeepStrictEqual(result.value, sample.expectedOutput)
    )
      outputMismatches++;
    if (
      (sample.expectedRootOmitted !== undefined &&
        sample.expectedRootOmitted !== (result.value === OMITTED)) ||
      (sample.expectedOmissions !== undefined &&
        sample.expectedOmissions !== audit.omissions.size)
    )
      omissionMismatches++;
    if (sample.expectedRanges !== undefined) {
      rangeSamples++;
      const scores = scoreRanges(
        sample.expectedRanges.map((r: Detection) =>
          [r.start, r.end, r.reason].join("/"),
        ),
        audit.ranges,
      );
      truePositives += scores.truePositives;
      falsePositives += scores.falsePositives;
      falseNegatives += scores.falseNegatives;
    }
  }
  const precision =
    truePositives + falsePositives
      ? truePositives / (truePositives + falsePositives)
      : 1;
  const recall =
    truePositives + falseNegatives
      ? truePositives / (truePositives + falseNegatives)
      : 1;
  const ranges = rangeSamples
    ? {
        truePositives,
        falsePositives,
        falseNegatives,
        precision,
        recall,
        f1:
          precision + recall
            ? (2 * precision * recall) / (precision + recall)
            : 0,
      }
    : null;
  const passed =
    failedSamples === 0 &&
    outputMismatches <= (thresholds.maxOutputMismatches ?? 0) &&
    omissionMismatches <= (thresholds.maxOmissionMismatches ?? 0) &&
    precision >= (thresholds.minPrecision ?? 1) &&
    recall >= (thresholds.minRecall ?? 1);
  return {
    passed,
    sampleCount: samples.length,
    failedSamples,
    outputMismatches,
    omissionMismatches,
    rangeSamples,
    ranges,
  };
}
