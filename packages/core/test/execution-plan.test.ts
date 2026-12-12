import { expect, it, vi } from "vitest";
import {
  createRedactionProfile,
  createBuiltInDetectors,
  redactJsonLike,
  redactText,
  type Detector,
} from "../src/index.js";

it("resolves an inline detector once per traversal and refreshes it on the next call", async () => {
  const original = vi.fn(() => []);
  const detector: Detector = {
    id: "sample",
    reasons: ["custom:sample"],
    detect: original,
  };
  const options = { builtInDetectors: false as const, detectors: [detector] };
  const pending = redactJsonLike({ field: ["a", "b"] }, options);
  detector.detect = () => {
    throw Error("changed");
  };
  expect((await pending).ok).toBe(true);
  expect(original).toHaveBeenCalledTimes(3);
  expect(await redactJsonLike(["a"], options)).toMatchObject({
    ok: false,
    error: { code: "detector_failed" },
  });
});

it("never trusts a custom detector by its built-in id or a public factory object", async () => {
  const [custom] = createBuiltInDetectors(["email"]);
  if (!custom) throw Error("missing detector");
  custom.detect = async (_input, context) => {
    expect(context.signal).toBeInstanceOf(AbortSignal);
    await Promise.resolve();
    return [{ start: 0, end: 1, reason: "email" }];
  };
  const profile = createRedactionProfile({
    builtInDetectors: false,
    detectors: [custom],
  });
  if (!profile.ok) throw Error("invalid profile");
  expect(await redactText("ab", { profile: profile.value })).toMatchObject({
    ok: true,
    value: "[REDACTED:email]b",
  });
  expect(await redactText("ab")).toMatchObject({ ok: true, value: "ab" });
});

it("produces equivalent results on synchronous and signal-controlled paths", async () => {
  const profile = createRedactionProfile({});
  if (!profile.ok) throw Error("invalid profile");
  const inputs = [
    "a@example.invalid b@example.invalid",
    "unchanged",
    "https://example.invalid/a@example.invalid",
    ["Bearer", "token_example"].join(" "),
  ];
  for (const input of inputs) {
    const [fast, controlled] = await Promise.all([
      redactText(input, { profile: profile.value }),
      redactText(input, {
        profile: profile.value,
        signal: new AbortController().signal,
      }),
    ]);
    for (const result of [fast, controlled]) {
      expect(result.report.timings?.detectorRuns).toBe(4);
      delete result.report.timings;
    }
    expect(fast).toEqual(controlled);
  }
});
