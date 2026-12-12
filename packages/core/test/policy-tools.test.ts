import { describe, it, expect, vi } from "vitest";
import {
  compareRedactionPolicies,
  createRedactionProfile,
  describeRedactionProfile,
  evaluateRedactionPolicy,
  exportRedactionPolicy,
  importRedactionPolicy,
  redactJsonLike,
  type Detector,
  type RedactionProfileConfig,
} from "../src/index.js";

function prepare(config: RedactionProfileConfig) {
  const result = createRedactionProfile(config);
  if (!result.ok) throw Error("Fixture profile invalid");
  return result.value;
}
const email = prepare({ builtInDetectors: ["email"] });
const address = "a@example.invalid";
const sample = {
  input: address,
  expectedOutput: "[REDACTED:email]",
  expectedRanges: [{ start: 0, end: 17, reason: "email" }],
} as const;
const masked = prepare({ fieldRules: [{ path: ["item"], action: "mask" }] });
const omitted = prepare({
  policyVersion: 1,
  fieldRules: [{ path: ["item"], action: "omit" }],
});
describe("declarative policies", () => {
  it("preserves defaults, limits, wildcard deletion and scoped additions across JSON", async () => {
    const profile = prepare({
      policyVersion: 1,
      scopes: {
        output: { action: "redact", additionalBuiltIns: ["ip_address"] },
      },
      fieldRules: [{ path: ["items", "*", 1], action: "omit" }],
      limits: { maxArrayLength: 4 },
    });
    const doc = exportRedactionPolicy(profile);
    const restored = importRedactionPolicy(JSON.parse(JSON.stringify(doc)));
    expect(exportRedactionPolicy(restored)).toEqual(doc);
    expect(describeRedactionProfile(restored)).toEqual(
      describeRedactionProfile(profile),
    );
    expect(
      await redactJsonLike({ items: [[address, 42]] }, { profile: restored }),
    ).toMatchObject({ ok: true, value: { items: [["[REDACTED:email]"]] } });
    expect(
      await redactJsonLike([1, 2, 3, 4, 5], { profile: restored }),
    ).toMatchObject({
      ok: false,
      error: { code: "max_array_length_exceeded" },
    });
  });
  it("rejects unsupported data without invoking hooks", () => {
    const get = vi.fn();
    for (const doc of [
      {},
      { policyVersion: 0 },
      { policyVersion: 1, detectors: [] },
      { policyVersion: 1, detectorIds: ["unregistered"] },
      { policyVersion: 1, pattern: "." },
      { policyVersion: 1, replacement: get },
      { policyVersion: 1, limits: { extra: 1 } },
      { policyVersion: 1, limits: { maxArrayLength: Infinity } },
      { policyVersion: 1, fieldRules: [{ path: ["**"], action: "omit" }] },
      { policyVersion: 1, builtInDetectors: new Array(1) },
      Object.defineProperty({ policyVersion: 1 }, "limits", {
        enumerable: true,
        get,
      }),
      {
        policyVersion: 1,
        scopes: { output: { action: "mask", additionalBuiltIns: ["email"] } },
      },
      JSON.parse('{"policyVersion":1,"__proto__":{}}'),
    ])
      expect(() => importRedactionPolicy(doc)).toThrow(TypeError);
    expect(get).not.toHaveBeenCalled();
  });
  it("round trips custom IDs through explicit registration and requires opt-in even for hidden output scope", async () => {
    const detect = vi.fn(() => []);
    const detector: Detector = {
      id: "local-check",
      reasons: ["custom:example"],
      detect,
    };
    const profile = prepare({
      builtInDetectors: false,
      detectors: [detector],
      scopes: { output: { action: "mask" } },
    });
    const doc = exportRedactionPolicy(profile);
    expect(doc).toEqual({
      policyVersion: 1,
      builtInDetectors: false,
      detectorIds: ["local-check"],
      scopes: { output: { action: "mask" } },
    });
    expect(() => importRedactionPolicy(doc)).toThrow(TypeError);
    expect(() => importRedactionPolicy(doc, [detector, detector])).toThrow(
      TypeError,
    );
    const candidate = importRedactionPolicy(doc, [detector]);
    const args = { baseline: email, candidate, samples: [{ input: "ok" }] };
    await expect(compareRedactionPolicies(args)).rejects.toThrow(TypeError);
    await expect(
      evaluateRedactionPolicy({ profile: candidate, samples: [sample] }),
    ).rejects.toThrow(TypeError);
    expect(detect).not.toHaveBeenCalled();
    expect(
      await compareRedactionPolicies({ ...args, allowCustomCode: true }),
    ).toMatchObject({ failedSamples: 0, changedSamples: 0 });
    expect(detect).toHaveBeenCalledOnce();
  });
  it("does not export replacements or run them implicitly", async () => {
    const replacement = vi.fn(() => "safe");
    const candidate = prepare({ replacement });
    expect(() => exportRedactionPolicy(candidate)).toThrow(TypeError);
    const args = { baseline: email, candidate, samples: [{ input: address }] };
    await expect(compareRedactionPolicies(args)).rejects.toThrow(TypeError);
    expect(replacement).not.toHaveBeenCalled();
    expect(
      await compareRedactionPolicies({ ...args, allowCustomCode: true }),
    ).toMatchObject({
      changedSamples: 1,
      addedRedactions: 0,
      removedRedactions: 0,
    });
  });
});
describe("policy comparison", () => {
  it("counts relocated detections and structural deletions even at equal totals", async () => {
    const other = prepare({ builtInDetectors: ["ip_address"] });
    const result = await compareRedactionPolicies({
      baseline: email,
      candidate: other,
      samples: [
        { input: { privateField: address, value: "192.0.2.1" } },
        { input: "unchanged" },
      ],
    });
    expect(result).toMatchObject({
      sampleCount: 2,
      changedSamples: 1,
      addedRedactions: 1,
      removedRedactions: 1,
      addedOmissions: 0,
      removedOmissions: 0,
      failedSamples: 0,
      detectorRunsDelta: 0,
    });
    expect(JSON.stringify(result)).not.toMatch(
      /privateField|example.invalid|192\.0|REDACTED/,
    );
    expect(
      await compareRedactionPolicies({
        baseline: masked,
        candidate: omitted,
        samples: [{ input: { item: null } }],
      }),
    ).toMatchObject({
      changedSamples: 1,
      addedOmissions: 1,
      removedOmissions: 0,
      removedRedactions: 1,
      addedRedactions: 1,
    });
  });
  it("isolates limits per sample and profile and excludes failures from change counts", async () => {
    const candidate = prepare({
      builtInDetectors: ["email", "ip_address"],
      limits: { maxStringLength: 10, maxDetectorRuns: 2 },
    });
    expect(
      await compareRedactionPolicies({
        baseline: email,
        candidate,
        samples: [
          { input: address },
          { input: "192.0.2.1" },
          { input: "192.0.2.2" },
        ],
      }),
    ).toMatchObject({
      failedSamples: 1,
      baselineFailures: 0,
      candidateFailures: 1,
      changedSamples: 2,
      removedRedactions: 0,
      addedRedactions: 2,
      detectorRunsDelta: 1,
    });
  });
});
describe("policy quality", () => {
  it("scores exact offsets and reasons, including scopes and root omission", async () => {
    const profile = importRedactionPolicy({
      policyVersion: 1,
      builtInDetectors: ["email"],
      scopes: {
        system: { action: "omit" },
        output: { action: "redact", additionalBuiltIns: ["ip_address"] },
      },
    });
    const result = await evaluateRedactionPolicy({
      profile,
      samples: [
        sample,
        {
          input: address,
          scope: "system",
          expectedRootOmitted: true,
          expectedOmissions: 1,
        },
        {
          input: "192.0.2.1",
          scope: "output",
          expectedOutput: "[REDACTED:ip_address]",
        },
        { input: "public", expectedRanges: [] },
      ],
    });
    expect(result).toMatchObject({
      passed: true,
      rangeSamples: 2,
      ranges: { truePositives: 1, precision: 1, recall: 1, f1: 1 },
    });
    expect(JSON.stringify(result)).not.toContain("example.invalid");
  });
  it("treats mask and omission differently and enforces aggregate thresholds", async () => {
    const samples = [
      { input: { item: 1 }, expectedOmissions: 1, expectedOutput: {} },
    ];
    expect(
      (await evaluateRedactionPolicy({ profile: omitted, samples })).passed,
    ).toBe(true);
    expect(
      await evaluateRedactionPolicy({ profile: masked, samples }),
    ).toMatchObject({
      passed: false,
      outputMismatches: 1,
      omissionMismatches: 1,
    });
    const args = {
      profile: email,
      samples: [
        sample,
        {
          ...sample,
          expectedRanges: [{ start: 1, end: 17, reason: "email" as const }],
        },
      ],
    };
    expect(await evaluateRedactionPolicy(args)).toMatchObject({
      passed: false,
      ranges: {
        precision: 0.5,
        recall: 0.5,
        falsePositives: 1,
        falseNegatives: 1,
      },
    });
    expect(
      (
        await evaluateRedactionPolicy({
          ...args,
          thresholds: { minPrecision: 0.5, minRecall: 0.5 },
        })
      ).passed,
    ).toBe(true);
  });
  it("rejects empty or invalid evidence and fails on execution errors", async () => {
    for (const samples of [
      [],
      [{ input: "x" }],
      [
        {
          input: "👋",
          expectedRanges: [{ start: 0, end: 1, reason: "email" as const }],
        },
      ],
    ])
      await expect(
        evaluateRedactionPolicy({ profile: email, samples }),
      ).rejects.toThrow(TypeError);
    await expect(
      evaluateRedactionPolicy({
        profile: email,
        samples: [sample],
        thresholds: { minRecall: NaN },
      }),
    ).rejects.toThrow(TypeError);
    const profile = prepare({ limits: { maxStringLength: 1 } });
    expect(
      await evaluateRedactionPolicy({ profile, samples: [sample] }),
    ).toMatchObject({ passed: false, failedSamples: 1 });
  });
});
