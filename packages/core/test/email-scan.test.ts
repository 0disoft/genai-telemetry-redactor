import { expect, it } from "vitest";
import { redactText } from "../src/index.js";

it.each([
  ["a@b.invalid@c.invalid", "[REDACTED:email]@c.invalid", 1],
  ["a@b.invalid@c.invalid@d.invalid", "[REDACTED:email]@[REDACTED:email]", 2],
  ["a@b.invalid+z@c.invalid", "[REDACTED:email][REDACTED:email]", 2],
  ["🙂+a@invalid@b.invalid", "🙂+a@[REDACTED:email]", 1],
] as const)(
  "keeps non-overlapping email boundaries in %s",
  async (input, value, count) => {
    const result = await redactText(input, { builtInDetectors: ["email"] });
    expect(result).toMatchObject({
      ok: true,
      value,
      warnings: [],
      report: { totalRedactions: count, countsByReason: { email: count } },
    });
  },
);
