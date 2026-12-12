import { expect, it, vi } from "vitest";
import {
  createWindowTextStreamRedactor as create,
  type WindowDetector,
} from "../src/index.js";

const detector: WindowDetector = {
  id: "sample",
  reason: "custom:sample",
  width: 3,
  matches: (window) => window === "a🙂b",
};
const token = "[REDACTED:custom:sample]";
function output(result: ReturnType<ReturnType<typeof create>["push"]>) {
  if (!result.ok) throw Error(result.error.code);
  expect(result.value.retainedCodeUnits).toBeLessThanOrEqual(5);
  return result.value.content;
}
it("masks whole windows across every UTF-16 partition including split surrogates", () => {
  const input = "Za🙂b!";
  for (let mask = 0; mask < 1 << (input.length - 1); mask++) {
    const stream = create(detector);
    let start = 0;
    let value = "";
    let count = 0;
    for (let i = 1; i <= input.length; i++) {
      if (i !== input.length && !(mask & (1 << (i - 1)))) continue;
      const result = stream.push(input.slice(start, i));
      value += output(result);
      count += result.report.countsByReason["custom:sample"] ?? 0;
      expect(("Z" + token + "!").startsWith(value)).toBe(true);
      start = i;
    }
    expect(value + output(stream.close())).toBe("Z" + token + "!");
    expect(count).toBe(1);
  }
});
it("suppresses overlapping suffixes and keeps separate streams independent", () => {
  const rule = { ...detector, matches: (s: string) => s === "aba" };
  const first = create(rule),
    second = create(rule);
  expect(output(first.push("ab"))).toBe("");
  expect(output(second.push("x"))).toBe("");
  expect(output(first.push("aba"))).toBe(token + token);
  expect(output(first.close())).toBe("");
  expect(output(second.close())).toBe("x");
  expect(first.close()).toMatchObject({
    ok: false,
    error: { code: "stream_already_closed" },
  });
  expect(first.push("")).toMatchObject({
    ok: false,
    error: { code: "stream_closed" },
  });
});
it("rejects batch detectors, invalid labels and windows outside the fixed bound", () => {
  for (const width of [0, 1.5, 129, Infinity])
    expect(() => create({ ...detector, width })).toThrow(TypeError);
  expect(() => create({ ...detector, id: " " })).toThrow(TypeError);
  const batch = { ...detector, detect: () => [] };
  expect(() => create(batch)).toThrow(TypeError);
});
it("bounds retained state, flush work, chunk size and aggregate output", () => {
  const matches = vi.fn(() => false);
  const stream = create({ ...detector, width: 128, matches });
  expect(stream.push("🙂".repeat(127) + "\ud83d")).toMatchObject({
    ok: true,
    value: { retainedCodeUnits: 255 },
  });
  expect(stream.close()).toMatchObject({
    ok: false,
    error: { code: "invalid_redaction_input" },
  });
  expect(matches).not.toHaveBeenCalled();
  const big = create(detector);
  expect(big.push("x".repeat(4097))).toMatchObject({
    ok: false,
    error: { code: "max_string_length_exceeded" },
  });
  expect(big.close()).not.toHaveProperty("value");
  const expanded = create({ ...detector, width: 1, matches: () => true });
  const chunk = "x".repeat(4096);
  const n = Math.floor(1_000_000 / token.length);
  for (let i = 0; i < n; i += 4096)
    expect(expanded.push(chunk.slice(0, n - i)).ok).toBe(true);
  expect(expanded.push("x")).toMatchObject({
    ok: false,
    error: { code: "max_total_string_length_exceeded" },
  });
  expect(expanded.close()).not.toHaveProperty("value");
});
it("makes detector errors, cancellation and reentry terminal without releasing a pending chunk", () => {
  const controller = new AbortController();
  const interrupted = create(
    {
      ...detector,
      matches() {
        controller.abort();
        return false;
      },
    },
    controller.signal,
  );
  const broken = create({
    ...detector,
    matches() {
      throw Error("fixture-detail");
    },
  });
  const nested: ReturnType<typeof create> = create({
    ...detector,
    matches() {
      nested.close();
      return false;
    },
  });
  for (const [stream, code] of [
    [interrupted, "redaction_aborted"],
    [broken, "detector_failed"],
    [nested, "stream_operation_in_progress"],
  ] as const) {
    for (const result of [
      stream.push("a🙂b"),
      stream.push("late"),
      stream.close(),
    ]) {
      expect(result).toMatchObject({
        ok: false,
        error: { code, detectorId: "sample" },
      });
      expect(result).not.toHaveProperty("value");
      expect(JSON.stringify(result)).not.toContain("fixture-detail");
    }
  }
});
