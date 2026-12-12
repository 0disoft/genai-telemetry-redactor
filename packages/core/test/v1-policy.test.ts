import { expect, it, expectTypeOf, vi } from "vitest";
import {
  redactJsonLike,
  redactToolArguments,
  migrateV0Policy,
  createRedactionProfile,
  type Redacted,
} from "../src/index.js";

it("widens input strings without preserving brands, literals or fixed template patterns", async () => {
  type Branded = string & { readonly tag: unique symbol };
  expectTypeOf<Redacted<Branded>>().toEqualTypeOf<string>();
  const result = await redactJsonLike({
    name: "a@example.invalid",
    items: ["text", 1, null, false],
  } as const);
  if (!result.ok) throw Error(result.error.code);
  expectTypeOf(result.value).toEqualTypeOf<{
    readonly name: string;
    readonly items: readonly [string, 1, null, false];
  }>();
  expect(result.value.name).toBe("[REDACTED:email]");
});
it("deletes by original index and gives omit precedence over masks and descendants", async () => {
  const input = {
    drop: { text: "protected" },
    keep: [1, 2, 3, 4],
    visible: true,
  };
  const result = await redactJsonLike(input, {
    policyVersion: 1,
    fieldRules: [
      { path: ["drop", "text"], action: "redact" },
      { path: ["drop"], action: "mask" },
      { path: ["drop"], action: "omit" },
      { path: ["keep", 0], action: "omit" },
      { path: ["keep", 2], action: "redact" },
      { path: ["keep", 3], action: "omit" },
    ],
  });
  if (!result.ok) throw Error(result.error.code);
  expectTypeOf(result.value).toEqualTypeOf<{
    keep: readonly (number | string)[];
    visible: boolean;
  }>();
  expect(result.value).toStrictEqual({
    keep: [2, "[REDACTED:field]"],
    visible: true,
  });
  expect(result.report.countsByReason).toEqual({ field: 1, omitted: 3 });
  expect(input.keep).toEqual([1, 2, 3, 4]);
});
it("rejects ambiguous legacy omit, migrates it without mutating the original and refuses a second conversion", async () => {
  const config = {
    fieldRules: [{ path: ["x"], action: "omit" }],
    scopes: { tool_arguments: { action: "omit" } },
  } as const;
  expect(await redactJsonLike({ x: 3 }, config)).toMatchObject({
    ok: false,
    error: { code: "invalid_redaction_options" },
  });
  expect(createRedactionProfile(config).ok).toBe(false);
  const next = migrateV0Policy(config);
  expect(config.fieldRules[0].action).toBe("omit");
  expect(await redactJsonLike({ x: 3 }, next)).toMatchObject({
    value: { x: "[REDACTED:omitted]" },
  });
  expect(await redactToolArguments({}, next)).toMatchObject({
    value: "[REDACTED:omitted]",
  });
  expect(() => migrateV0Policy(next)).toThrow(TypeError);
});
it("reports omitted roots without a value, validates hidden inputs and never invokes detectors", async () => {
  const detect = vi.fn(() => []);
  const options = {
    policyVersion: 1,
    scopes: { tool_arguments: { action: "omit" } },
    detectors: [{ id: "sample", reasons: ["custom:sample"], detect }],
  } as const;
  const created = createRedactionProfile(options);
  if (!created.ok) throw Error("profile");
  const result = await redactToolArguments(
    { item: "hidden" },
    { profile: created.value },
  );
  expect(result).toMatchObject({
    ok: true,
    omitted: true,
    report: { countsByReason: { omitted: 1 } },
  });
  expect(result).not.toHaveProperty("value");
  const cyclic: unknown[] = [];
  cyclic.push(cyclic);
  expect(await redactToolArguments(cyclic, options)).toMatchObject({
    ok: false,
    error: { code: "circular_reference" },
  });
  expect(detect).not.toHaveBeenCalled();
});

it("widens tool argument literals and returns unknown for runtime paths", async () => {
  const payload = { item: "example" } as const;
  const result = await redactToolArguments(payload);
  if (!result.ok) throw Error("tool result");
  expectTypeOf(result.value).toEqualTypeOf<{ readonly item: string }>();
  const path: string[] = ["item"];
  const dynamic = await redactJsonLike(payload, {
    policyVersion: 1,
    fieldRules: [{ path, action: "omit" }],
  });
  if (!dynamic.ok) throw Error("projection");
  expectTypeOf(dynamic.value).toBeUnknown();
  expect(dynamic.value).toEqual({});
});
