import { expect, it, vi } from "vitest";
import {
  analyzeRedactionPolicy,
  createRedactionProfile,
  redactJsonLike,
  type FieldRule,
} from "../src/index.js";

it("reports stable zero-based witnesses without exposing names or running hooks", () => {
  const detect = vi.fn(() => []),
    replacement = vi.fn(() => "x");
  const result = analyzeRedactionPolicy({
    policyVersion: 1,
    detectors: [{ id: "example", reasons: ["custom:example"], detect }],
    replacement,
    fieldRules: [
      { path: ["internal", 0, "leaf"], action: "omit" },
      { path: ["internal", "*"], action: "redact" },
      { path: ["internal", "*"], action: "redact" },
      { path: ["internal", "*"], action: "mask" },
    ],
  });
  expect(result).toEqual({
    ok: true,
    value: {
      ruleCount: 4,
      diagnostics: [
        { code: "shadowed_rule", ruleIndex: 0, relatedRuleIndex: 1 },
        { code: "duplicate_rule", ruleIndex: 2, relatedRuleIndex: 1 },
        { code: "conflicting_actions", ruleIndex: 3, relatedRuleIndex: 1 },
      ],
    },
  });
  expect(detect).not.toHaveBeenCalled();
  expect(replacement).not.toHaveBeenCalled();
});
it("distinguishes array indexes, property names and partial wildcard overlap", () => {
  expect(
    analyzeRedactionPolicy({
      fieldRules: [
        { path: ["records", 0], action: "mask" },
        { path: ["records", "0"], action: "redact" },
        { path: ["records", "*", "leaf"], action: "mask" },
      ],
    }),
  ).toEqual({ ok: true, value: { ruleCount: 3, diagnostics: [] } });
});
it("uses profile validation, keeps invalid paths private and bounds duplicate findings", () => {
  const invalid = analyzeRedactionPolicy({
    fieldRules: [{ path: ["internal"], action: "omit" }],
  });
  expect(invalid).toMatchObject({
    ok: false,
    error: { code: "invalid_redaction_profile" },
  });
  expect(JSON.stringify(invalid)).not.toContain("internal");
  const rules = Array.from({ length: 256 }, (): FieldRule => ({
    path: ["k"],
    action: "mask",
  }));
  const result = analyzeRedactionPolicy({ fieldRules: rules });
  if (!result.ok) throw Error(result.error.code);
  expect(result.value.diagnostics).toHaveLength(255);
  expect(result.value.diagnostics.at(-1)).toEqual({
    code: "duplicate_rule",
    ruleIndex: 255,
    relatedRuleIndex: 0,
  });
  expect(analyzeRedactionPolicy({ fieldRules: [...rules, ...rules] }).ok).toBe(
    false,
  );
});
it("merges exact and wildcard branches, respects outer replacements and counts once", async () => {
  const fieldRules: FieldRule[] = [
    { path: ["*", "*", "x"], action: "mask" },
    { path: ["items", 0, "x"], action: "redact" },
    { path: ["items", 1, "x"], action: "omit" },
    { path: ["items", 1, "x"], action: "mask" },
    { path: ["items", "0", "y"], action: "omit" },
    { path: ["items", 2], action: "redact" },
    { path: ["items", 2, "x"], action: "omit" },
    { path: ["*", "*", "y"], action: "redact" },
  ];
  const shared = { x: 1, y: 2 };
  const input = { items: [shared, shared, shared], "*": { "0": shared } };
  for (const rules of [fieldRules, [...fieldRules].reverse()]) {
    const profile = createRedactionProfile({
      policyVersion: 1,
      fieldRules: rules,
      limits: { maxTotalDetections: 7 },
    });
    if (!profile.ok) throw Error(profile.error.code);
    const masked = { x: "[REDACTED:omitted]", y: "[REDACTED:field]" };
    expect(await redactJsonLike(input, { profile: profile.value })).toEqual(
      expect.objectContaining({
        ok: true,
        value: {
          items: [masked, { y: "[REDACTED:field]" }, "[REDACTED:field]"],
          "*": { "0": masked },
        },
        report: expect.objectContaining({
          totalRedactions: 7,
          countsByReason: { field: 4, omitted: 3 },
        }),
      }),
    );
  }
  expect(shared).toEqual({ x: 1, y: 2 });
});
it("reuses the profile snapshot across concurrent calls and refreshes mutable inline rules", async () => {
  const path = ["a"];
  const options = { fieldRules: [{ path, action: "mask" as const }] };
  const created = createRedactionProfile(options);
  if (!created.ok) throw Error(created.error.code);
  const input = { a: 1, b: 2 };
  const before = redactJsonLike(input, options);
  path[0] = "b";
  const after = await redactJsonLike(input, options);
  expect(after).toMatchObject({
    ok: true,
    value: { a: 1, b: "[REDACTED:omitted]" },
  });
  const expected = await before;
  expect(expected).toMatchObject({
    ok: true,
    value: { a: "[REDACTED:omitted]", b: 2 },
  });
  const calls = await Promise.all(
    Array.from({ length: 10 }, () =>
      redactJsonLike(input, { profile: created.value }),
    ),
  );
  for (const call of calls)
    expect(call).toMatchObject({
      ok: true,
      value: { a: "[REDACTED:omitted]", b: 2 },
      report: { totalRedactions: 1 },
    });
});
