import { describe, it, expect, vi } from "vitest";
import {
  createRedactionProfile,
  describeRedactionProfile,
  redactToolArguments,
  redactText,
  redactJsonLike,
  type RedactionProfileConfig,
  type DetectionContext,
  type BuiltInDetectorName,
} from "../src/index.js";

function make(config: RedactionProfileConfig) {
  const result = createRedactionProfile(config);
  if (!result.ok) throw Error(result.error.code);
  return result.value;
}
const ip = "192.0.2.1";
describe("additionalBuiltIns", () => {
  it("snapshots and deduplicates additions without changing the base selection", async () => {
    const names: BuiltInDetectorName[] = ["ip_address", "email", "ip_address"];
    const config: RedactionProfileConfig = {
      builtInDetectors: ["email"],
      scopes: {
        tool_arguments: { action: "redact", additionalBuiltIns: names },
      },
      limits: { maxDetectors: 2, maxDetectorRuns: 2 },
    };
    const profile = make(config);
    names.splice(0);
    const input = ip + " x@example.invalid";
    const [tool, plain, json, inline] = await Promise.all([
      redactToolArguments(input, { profile }),
      redactText(input, { profile }),
      redactJsonLike(input, { profile }),
      redactToolArguments(input, config),
    ]);
    expect(tool).toMatchObject({
      ok: true,
      value: "[REDACTED:ip_address] [REDACTED:email]",
      report: { totalRedactions: 2, timings: { detectorRuns: 2 } },
    });
    for (const r of [plain, json, inline])
      expect(r).toMatchObject({
        ok: true,
        value: ip + " [REDACTED:email]",
        report: { timings: { detectorRuns: 1 } },
      });
  });
  it("allows scope-only profiles but checks their keys and per-pass limits", async () => {
    const config = {
      builtInDetectors: false,
      scopes: {
        tool_arguments: {
          action: "redact",
          additionalBuiltIns: ["ip_address"],
        },
      },
    } as const;
    const profile = make(config);
    expect(await redactToolArguments({ [ip]: 1 }, { profile })).toMatchObject({
      ok: false,
      error: { code: "unsafe_object_key" },
    });
    expect(await redactToolArguments(ip, { profile })).toMatchObject({
      ok: true,
      value: "[REDACTED:ip_address]",
    });
    expect(await redactText(ip, { profile })).toMatchObject({
      ok: true,
      value: ip,
    });
    expect(describeRedactionProfile(profile).restrictions).toEqual([
      "no_output_detectors",
    ]);
    expect(
      await redactToolArguments(ip, { ...config, limits: { maxDetectors: 0 } }),
    ).toMatchObject({ ok: false, error: { code: "max_detectors_exceeded" } });
    expect(
      createRedactionProfile({ ...config, limits: { maxDetectors: 0 } }).ok,
    ).toBe(false);
  });
  it("keeps key contexts unscoped and rejects an over-budget pass before dispatch", async () => {
    const seen: (string | undefined)[] = [];
    const detect = vi.fn((_input: string, context: DetectionContext) => {
      seen.push(context.scope);
      return [];
    });
    const config: RedactionProfileConfig = {
      builtInDetectors: false,
      detectors: [{ id: "sample", reasons: ["custom:sample"], detect }],
      scopes: {
        tool_arguments: {
          action: "redact",
          additionalBuiltIns: ["ip_address"],
        },
      },
    };
    expect(
      await redactToolArguments({ k: ip }, { profile: make(config) }),
    ).toMatchObject({ ok: true, value: { k: "[REDACTED:ip_address]" } });
    expect(seen).toEqual([undefined, "tool_arguments"]);
    seen.length = 0;
    expect(
      await redactToolArguments(
        { k: ip },
        { profile: make({ ...config, limits: { maxDetectorRuns: 3 } }) },
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "max_detector_runs_exceeded" },
    });
    expect(seen).toEqual([undefined]);
  });
  it("rejects invalid scope additions without executing getters or exposing names", () => {
    const getter = vi.fn(() => "email");
    const trap: BuiltInDetectorName[] = [];
    Object.defineProperty(trap, 0, { get: getter, enumerable: true });
    for (const value of [
      { action: "omit", additionalBuiltIns: ["email"] },
      { action: "mask", additionalBuiltIns: [] },
      { action: "redact", additionalBuiltIns: ["unknown"] },
      { action: "redact", additionalBuiltIns: trap },
      { action: "redact", additionalBuiltIns: new Array(1) },
      { action: "redact", additionalBuiltIns: "email" },
    ]) {
      const config: { policyVersion: 1; scopes: Record<string, unknown> } = {
        policyVersion: 1,
        scopes: {},
      };
      config.scopes.output = value;
      const result = createRedactionProfile(config);
      expect(result).toMatchObject({
        ok: false,
        error: { code: "invalid_redaction_profile" },
      });
      expect(JSON.stringify(result)).not.toContain("unknown");
    }
    expect(getter).not.toHaveBeenCalled();
  });
});

describe("describeRedactionProfile", () => {
  it("reports immutable counts and output eligibility without callbacks or names", () => {
    const profile = make({
      policyVersion: 1,
      builtInDetectors: ["email"],
      scopes: {
        system: { action: "omit" },
        input: { action: "mask" },
        output: { action: "redact", additionalBuiltIns: ["url"] },
        tool_arguments: {
          action: "redact",
          additionalBuiltIns: ["ip_address"],
        },
      },
    });
    const plan = describeRedactionProfile(profile);
    expect(plan).toEqual({
      policyVersion: 1,
      detectorCount: 1,
      fieldRuleCount: 0,
      scopeDetectorCounts: {
        input: 0,
        output: 2,
        tool_arguments: 2,
        tool_result: 1,
        system: 0,
      },
      rollingEligible: true,
      restrictions: [],
    });
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.scopeDetectorCounts)).toBe(true);
    expect(Object.isFrozen(plan.restrictions)).toBe(true);
  });
  it("checks detector identity and prevents scoped id collisions", () => {
    const detect = vi.fn(() => []);
    const config: RedactionProfileConfig = {
      builtInDetectors: false,
      detectors: [{ id: "builtin:email", reasons: ["email"], detect }],
    };
    const plan = describeRedactionProfile(make(config));
    expect(plan.rollingEligible).toBe(false);
    expect(plan.restrictions).toEqual(["custom_detector"]);
    expect(
      createRedactionProfile({
        ...config,
        scopes: { output: { action: "redact", additionalBuiltIns: ["email"] } },
      }).ok,
    ).toBe(false);
    expect(detect).not.toHaveBeenCalled();
  });
  it("explains whole-choice processing without revealing policy contents", () => {
    const plan = describeRedactionProfile(
      make({
        builtInDetectors: ["ip_address"],
        replacement: () => "replacement",
        fieldRules: [{ path: ["internal"], action: "mask" }],
      }),
    );
    expect(plan.restrictions).toEqual([
      "structural_policy",
      "custom_replacement",
      "unsupported_builtin",
    ]);
    expect(plan.fieldRuleCount).toBe(1);
    expect(JSON.stringify(plan)).not.toContain("internal");
    expect(
      describeRedactionProfile(make({ scopes: { output: { action: "mask" } } }))
        .restrictions,
    ).toEqual(["structural_policy"]);
  });
});
