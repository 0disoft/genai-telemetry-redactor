import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  createRedactionProfile,
  redactJsonLike,
  redactText,
  redactToolArguments,
  createBuiltInRollingTextStreamRedactor,
  createBufferedTextStreamRedactor,
  type RedactionOptions,
} from "../src/index.js";

describe("structural policy", () => {
  it("supports exact keys, numeric indexes, wildcards and nested subtrees", async () => {
    const input = {
      items: [
        { note: "first", id: 1 },
        { note: "second", id: 2 },
      ],
      nested: { secret: false },
      plain: "a@example.invalid",
    };
    const result = await redactJsonLike(input, {
      fieldRules: [
        { path: ["items", "*", "note"], action: "redact" },
        { path: ["items", 1, "id"], action: "redact" },
        { path: ["nested"], action: "mask" },
      ],
    });
    if (result.ok) expectTypeOf(result.value).toBeUnknown();
    const plain = await redactJsonLike(input);
    if (plain.ok) expectTypeOf(plain.value).toEqualTypeOf<typeof input>();
    expect(result).toMatchObject({
      ok: true,
      value: {
        items: [
          { note: "[REDACTED:field]", id: 1 },
          { note: "[REDACTED:field]", id: "[REDACTED:field]" },
        ],
        nested: "[REDACTED:omitted]",
        plain: "[REDACTED:email]",
      },
      report: {
        totalRedactions: 5,
        countsByReason: { field: 3, omitted: 1, email: 1 },
      },
    });
    expect(input.items[1]).toEqual({ note: "second", id: 2 });
    expect(JSON.stringify(result.report)).not.toContain("note");
  });
  it("omits once when overlapping rules match and keeps siblings intact", async () => {
    const rules = [
      { path: ["*", "item"], action: "redact" },
      { path: ["a", "item"], action: "mask" },
    ] as const;
    for (const fieldRules of [rules, [...rules].reverse()]) {
      const result = await redactJsonLike(
        { a: { item: 0 }, b: { item: null }, c: { deeper: { item: true } } },
        { fieldRules },
      );
      expect(result).toMatchObject({
        ok: true,
        value: {
          a: { item: "[REDACTED:omitted]" },
          b: { item: "[REDACTED:field]" },
          c: { deeper: { item: true } },
        },
        report: { totalRedactions: 2 },
      });
    }
  });
  it("isolates shared references across different policy paths in either order", async () => {
    const ref = { value: "ordinary" };
    for (const input of [
      { a: ref, b: ref },
      { b: ref, a: ref },
    ]) {
      const result = await redactJsonLike(input, {
        fieldRules: [{ path: ["b", "value"], action: "redact" }],
      });
      expect(result).toMatchObject({
        ok: true,
        value: { a: { value: "ordinary" }, b: { value: "[REDACTED:field]" } },
      });
    }
  });
  it("snapshots paths and scopes, isolates telemetry and never dispatches protected values", async () => {
    const path = ["detail"];
    const scopes = { tool_arguments: { action: "mask" as "redact" | "mask" } };
    const detect = vi.fn(() => []);
    const profile = createRedactionProfile({
      fieldRules: [{ path, action: "redact" }],
      scopes,
      detectors: [{ id: "test", reasons: ["custom:sample"], detect }],
    });
    if (!profile.ok) throw Error("profile");
    path[0] = "changed";
    scopes.tool_arguments.action = "redact";
    expect(
      await redactToolArguments(
        { detail: "protected" },
        { profile: profile.value },
      ),
    ).toMatchObject({
      ok: true,
      value: "[REDACTED:omitted]",
      report: { totalRedactions: 1 },
    });
    expect(detect).not.toHaveBeenCalled();
    expect(
      await redactJsonLike({ detail: "protected" }, { profile: profile.value }),
    ).toMatchObject({ ok: true, value: { detail: "[REDACTED:field]" } });
    expect(detect.mock.calls).toHaveLength(1);
    expect(JSON.stringify(detect.mock.calls)).not.toContain("protected");
  });
  it("does not bypass structural limits, cycles, cancellation or detection budgets", async () => {
    const options = { scopes: { tool_arguments: { action: "mask" } } } as const;
    const cycle: unknown[] = [];
    cycle.push(cycle);
    for (const [input, limits, code] of [
      [cycle, {}, "circular_reference"],
      [{ nested: [1] }, { maxTotalNodes: 2 }, "max_total_nodes_exceeded"],
      [{ a: "abc" }, { maxStringLength: 2 }, "max_string_length_exceeded"],
      [
        { a: "abc" },
        { maxTotalStringLength: 3 },
        "max_total_string_length_exceeded",
      ],
      [{}, { maxTotalDetections: 0 }, "max_total_detections_exceeded"],
      [new Date(), {}, "unsupported_json_like"],
    ] as const) {
      const result = await redactToolArguments(input, { ...options, limits });
      expect(result).toMatchObject({ ok: false, error: { code } });
      expect(result).not.toHaveProperty("value");
    }
    expect(
      await redactToolArguments("a", {
        ...options,
        signal: AbortSignal.abort(),
      }),
    ).toMatchObject({ ok: false, error: { code: "redaction_aborted" } });
  });
  it("rejects invalid policy data without exposing configuration", async () => {
    for (const config of [
      { fieldRules: null },
      { fieldRules: [{ path: [], action: "redact" }] },
      { fieldRules: [{ path: ["**"], action: "redact" }] },
      { fieldRules: [{ path: [-1], action: "mask" }] },
      { fieldRules: [{ path: new Array(1), action: "mask" }] },
      { fieldRules: [{ path: ["privateField"], action: "keep" }] },
      { scopes: { unknown: { action: "mask" } } },
      { scopes: { output: { action: "keep" } } },
      {
        scopes: {
          output: {
            get action() {
              throw Error("privateField");
            },
          },
        },
      },
    ]) {
      const profile = createRedactionProfile(config as never);
      expect(profile).toMatchObject({
        ok: false,
        error: { code: "invalid_redaction_profile" },
      });
      const result = await redactJsonLike({}, config as never);
      expect(result).toMatchObject({
        ok: false,
        error: { code: "invalid_redaction_options" },
      });
      expect(JSON.stringify([result, profile])).not.toContain("privateField");
    }
  });
});

describe("optional detectors", () => {
  it.each([
    ["jwt", "eyJsample.example.fake"],
    ["phone", "+12025550123"],
    ["ip_address", "192.0.2.10"],
    ["payment_card", "0000 0000 0000 0018"],
  ] as const)(
    "keeps %s opt-in and off rolling streams",
    async (name, input) => {
      const options: RedactionOptions = { builtInDetectors: [name] };
      expect(await redactText(input)).toMatchObject({ ok: true, value: input });
      const result = await redactText(input, options);
      expect(result).toMatchObject({
        ok: true,
        value: "[REDACTED:" + name + "]",
        report: { countsByReason: { [name]: 1 } },
      });
      const stream = createBuiltInRollingTextStreamRedactor(options as never);
      expect(await stream.push(input)).toMatchObject({
        ok: false,
        error: { code: "invalid_redaction_options" },
      });
      const buffered = createBufferedTextStreamRedactor(options);
      buffered.push(input.slice(0, 4));
      buffered.push(input.slice(4));
      expect(await buffered.close()).toMatchObject({
        ok: true,
        value: "[REDACTED:" + name + "]",
      });
    },
  );
});

it("validates omitted arrays without executing item getters", async () => {
  const get = vi.fn(() => "hidden");
  const array = Object.defineProperty([], 0, { enumerable: true, get });
  const result = await redactToolArguments(array, {
    scopes: { tool_arguments: { action: "mask" } },
  });
  expect(result).toMatchObject({
    ok: false,
    error: { code: "unsupported_json_like" },
  });
  expect(get).not.toHaveBeenCalled();
});

it("keeps matching rules out of the rolling stream and rejects per-call profile overrides", async () => {
  const policy = { fieldRules: [{ path: ["a"], action: "redact" }] } as const;
  const creation = createRedactionProfile(policy);
  if (!creation.ok) throw Error("profile");
  const invalid = await redactJsonLike({ a: "sample" }, {
    profile: creation.value,
    fieldRules: [],
  } as never);
  expect(invalid).toMatchObject({
    ok: false,
    error: { code: "invalid_redaction_options" },
  });
  expect(
    await createBuiltInRollingTextStreamRedactor(policy as never).push(
      "sample",
    ),
  ).toMatchObject({ ok: false, error: { code: "invalid_redaction_options" } });
});
