import { expect, it, vi } from "vitest";
import { waitForPublishedPackage } from "./package-consumer-fixture.js";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async () => {
  const { promisify } = await import("node:util");
  return { execFile: Object.assign(() => {}, { [promisify.custom]: lookup }) };
});

it("reports the final registry failure without raw process output", async () => {
  vi.useFakeTimers();
  try {
    lookup.mockResolvedValueOnce({ stdout: '"0.0.0"' }).mockRejectedValueOnce(
      Object.assign(new Error("process detail"), {
        code: 1,
        stdout: JSON.stringify({
          error: { code: "E503", detail: "registry detail" },
        }),
      }),
    );
    const check = expect(waitForPublishedPackage("1.9.0", 2)).rejects.toThrow(
      /^could not verify genai-telemetry-redactor@1\.9\.0 after 2 attempts: E503$/,
    );
    await vi.advanceTimersByTimeAsync(5000);
    await check;
  } finally {
    vi.useRealTimers();
  }
});

it("distinguishes malformed metadata from a missing executable", async () => {
  lookup.mockResolvedValueOnce({ stdout: "invalid" });
  await expect(waitForPublishedPackage("1.9.0", 1)).rejects.toThrow(
    /invalid npm JSON$/,
  );
  lookup.mockRejectedValueOnce(Object.assign(new Error(), { code: "ENOENT" }));
  await expect(waitForPublishedPackage("1.9.0", 1)).rejects.toThrow(/ENOENT$/);
});

it("accepts the exact version from npm 11 and npm 12", async () => {
  for (const result of ["1.10.0", ["1.10.0"]]) {
    lookup.mockResolvedValueOnce({ stdout: JSON.stringify(result) });
    await expect(waitForPublishedPackage("1.10.0", 1)).resolves.toBeUndefined();
  }
});

it("rejects ambiguous or mismatched version responses", async () => {
  for (const result of [[], ["1.9.0"], ["1.10.0", "1.9.0"], [["1.10.0"]]]) {
    lookup.mockResolvedValueOnce({ stdout: JSON.stringify(result) });
    await expect(waitForPublishedPackage("1.10.0", 1)).rejects.toThrow(
      /unexpected version response$/,
    );
  }
});
