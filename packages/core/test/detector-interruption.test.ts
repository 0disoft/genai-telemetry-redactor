import { expect, it } from "vitest";
import { redactText } from "../src/index.js";

it("observes cancellation even if detector setup throws synchronously", async () => {
  const controller = new AbortController();
  const result = await redactText("sample", {
    signal: controller.signal,
    builtInDetectors: false,
    detectors: [
      {
        id: "interrupt",
        reasons: ["email"],
        detect() {
          controller.abort();
          throw new Error("setup interrupted");
        },
      },
    ],
  });
  expect(result).toMatchObject({
    ok: false,
    error: { code: "redaction_aborted" },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
});
