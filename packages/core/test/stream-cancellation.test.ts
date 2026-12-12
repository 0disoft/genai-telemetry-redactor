import { expect, it } from "vitest";
import {
  createBufferedTextStreamRedactor,
  createBuiltInRollingTextStreamRedactor,
} from "../src/index.js";

it.each([
  createBufferedTextStreamRedactor,
  createBuiltInRollingTextStreamRedactor,
])("stops accepting chunks after cancellation in %s", async (create) => {
  const controller = new AbortController();
  const stream = create({
    signal: controller.signal,
    limits: { maxStreamBufferLength: 7 },
  });
  expect((await stream.push("pending")).ok).toBe(true);
  controller.abort();
  for (const result of [
    await stream.push(""),
    await stream.push("late"),
    await stream.close(),
  ]) {
    expect(result).toMatchObject({
      ok: false,
      error: { code: "redaction_aborted" },
      report: { status: "failed" },
    });
    expect(result).not.toHaveProperty("value");
  }
});
