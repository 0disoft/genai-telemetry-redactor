import { it, expect } from "vitest";
import { createTelemetryRedactor } from "../packages/sdk/src/index.js";
import { currentStreamBaseline, streamDigest } from "./stream-compatibility.js";

it("matches both tool JSON paths and the reviewed 1.10 stream outputs", async () => {
  const { cases, sha256 } = currentStreamBaseline;
  expect(await streamDigest(createTelemetryRedactor)).toEqual({
    cases,
    sha256,
  });
});
