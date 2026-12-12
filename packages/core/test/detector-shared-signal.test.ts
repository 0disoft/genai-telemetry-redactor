import { getEventListeners } from "node:events";
import { expect, it } from "vitest";
import { redactText } from "../src/index.js";

it("cancels a pending detector even if another listener stops propagation", async () => {
  const parent = new AbortController();
  parent.signal.addEventListener("abort", (event) =>
    event.stopImmediatePropagation(),
  );
  const signals: AbortSignal[] = [];
  const pending = redactText("sample", {
    signal: parent.signal,
    builtInDetectors: false,
    detectors: [
      {
        id: "fixture",
        reasons: ["custom:fixture"],
        detect(_, context) {
          signals.push(context.signal);
          return new Promise<never>(() => {});
        },
      },
    ],
  });
  expect(signals).toHaveLength(1);
  parent.abort();
  expect(signals[0]?.aborted).toBe(true);
  await expect(pending).resolves.toMatchObject({
    ok: false,
    error: { code: "redaction_aborted" },
  });
  expect(getEventListeners(parent.signal, "abort")).toHaveLength(1);
});
