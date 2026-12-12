import { describe, expect, it } from "vitest";
import { redactJsonToolArgumentsString } from "../src/lossless-json-tool-arguments.js";

const VALID_JSON_CORPUS = [
  "null",
  "true",
  "false",
  "0",
  "-0",
  "9007199254740993",
  "-9007199254740993",
  "1.2300e+4",
  "1E-400",
  '"safe\\u0020value"',
  '"escaped \\\\ slash and \\\" quote"',
  "[]",
  "{}",
  "[0,-0,9007199254740993,1.2300e+4,true,false,null]",
  '{"nested":{"items":["safe",9007199254740993]}}',
  '{ "__proto__": { "safe": true }, "constructor": "metadata" }',
] as const;

const INVALID_JSON_CORPUS = [
  "",
  "undefined",
  "01",
  "+1",
  ".1",
  "1.",
  "1e",
  "NaN",
  "Infinity",
  "[1,]",
  '{"key":}',
  "{key:1}",
  '"unterminated',
  '"bad\\xescape"',
  '"raw\nnewline"',
] as const;

describe("lossless JSON tool arguments", () => {
  it.each(VALID_JSON_CORPUS)(
    "accepts valid JSON without rewriting unchanged tokens: %s",
    async (input) => {
      expect(() => JSON.parse(input)).not.toThrow();

      const result = await redactJsonToolArgumentsString(input, {
        builtInDetectors: false,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      expect(result.value).toBe(input);
    },
  );

  it.each(INVALID_JSON_CORPUS)(
    "rejects invalid JSON syntax: %s",
    async (input) => {
      expect(() => JSON.parse(input)).toThrow(SyntaxError);
      await expect(
        redactJsonToolArgumentsString(input, { builtInDetectors: false }),
      ).rejects.toThrow(SyntaxError);
    },
  );

  it("redacts the maximum default array in one reconstruction pass", async () => {
    const items = Array.from(
      { length: 1_000 },
      (_, index) =>
        `{"id":${9007199254740993n + BigInt(index)},"contact":"user${index}@example.invalid"}`,
    );
    const input = `[${items.join(",")}]`;

    const result = await redactJsonToolArgumentsString(input, {
      builtInDetectors: ["email"],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    if (typeof result.value !== "string") throw Error("Unexpected omission");
    const expected = items.map((item, index) =>
      item.replace(`user${index}@example.invalid`, "[REDACTED:email]"),
    );
    expect(result.value).toBe(`[${expected.join(",")}]`);
    expect(result.report.countsByReason).toEqual({ email: 1_000 });
    expect(result.report.totalRedactions).toBe(1_000);
    expect(result.value).toContain('"id":9007199254740993');
    expect(result.value).toContain('"id":9007199254741992');
    expect(result.value.match(/\[REDACTED:email\]/g)).toHaveLength(1_000);
    expect(result.value).not.toContain("user0@example.invalid");
    expect(result.value).not.toContain("user999@example.invalid");
  });

  it("rejects duplicate keys after decoding escapes", async () => {
    await expect(
      redactJsonToolArgumentsString('{"contact":1,"cont\\u0061ct":2}', {
        builtInDetectors: false,
      }),
    ).rejects.toMatchObject({ code: "unsupported_json_like" });
  });
});

it("escapes replacements once while preserving untouched JSON between edits", async () => {
  const input = String.raw` { "a": "first\u0040example.invalid", "keep": [9007199254740993, -0, 1.2300e+4, "a\u0020b"], "b": ["👋 second@example.invalid!"] } `;
  const marker = 'masked "value"\\path\nnext';
  const result = await redactJsonToolArgumentsString(input, {
    builtInDetectors: ["email"],
    replacement: () => marker,
  });
  if (!result.ok) throw Error(result.error.code);
  expect(result.value).toBe(
    String.raw` { "a": "masked \"value\"\\path\nnext", "keep": [9007199254740993, -0, 1.2300e+4, "a\u0020b"], "b": ["👋 masked \"value\"\\path\nnext!"] } `,
  );
  if (typeof result.value !== "string") throw Error("Unexpected omission");
  expect(JSON.parse(result.value)).toMatchObject({
    a: marker,
    b: [`👋 ${marker}!`],
  });
  expect(result.report.countsByReason).toEqual({ email: 2 });
});

it("deletes adjacent ranges at every position without reserializing neighboring lexemes", async () => {
  const input = String.raw`{"a":0,"b":1,"c":9007199254740993,"d":[0,1,-0,3,4,1.20e+4,6],"e":{"x":0,"y":1},"f":"a\u0020b","g":2}`;
  const result = await redactJsonToolArgumentsString(input, {
    policyVersion: 1,
    fieldRules: [
      ...["a", "b", "g"].map((key) => ({
        path: [key],
        action: "omit" as const,
      })),
      ...[0, 1, 3, 4, 6].map((i) => ({
        path: ["d", i],
        action: "omit" as const,
      })),
      { path: ["e", "*"], action: "omit" },
    ],
  });
  expect(result).toMatchObject({
    ok: true,
    value: String.raw`{"c":9007199254740993,"d":[-0,1.20e+4],"e":{},"f":"a\u0020b"}`,
    report: { totalRedactions: 10 },
  });
});
