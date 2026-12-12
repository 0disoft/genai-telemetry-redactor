import { describe, expect, it } from "vitest";
import { parsePackResult, PACKAGE_NAME } from "./parse-pack-result.js";

describe("npm pack output", () => {
  const artifact = {
    name: PACKAGE_NAME,
    filename: "package.tgz",
    files: [{ path: "package.json" }],
  };
  it("normalizes both npm 11 and npm 12 output", () => {
    const expected = { filename: artifact.filename, files: artifact.files };
    expect(parsePackResult(JSON.stringify([artifact]))).toEqual(expected);
    expect(
      parsePackResult(JSON.stringify({ [PACKAGE_NAME]: artifact })),
    ).toEqual(expected);
  });
  it("rejects missing, ambiguous, mismatched or malformed artifacts", () => {
    for (const invalid of [
      null,
      {},
      [],
      [artifact, artifact],
      { other: artifact },
      { [PACKAGE_NAME]: artifact, other: artifact },
      [{ ...artifact, name: "other" }],
      [{ ...artifact, filename: null }],
      [{ ...artifact, files: [{ path: 42 }] }],
      [{ ...artifact, files: [] }],
    ]) {
      expect(() => parsePackResult(JSON.stringify(invalid))).toThrow();
    }
    expect(() => parsePackResult("invalid")).toThrow();
  });
});
