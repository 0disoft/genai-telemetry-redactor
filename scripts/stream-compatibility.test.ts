import { it, expect } from "vitest";
import { createTelemetryRedactor } from "../packages/sdk/src/index.js";
import {
  previousStreamBaseline,
  streamDigest,
} from "./stream-compatibility.js";

it("matches both tool JSON paths and the reviewed 1.2 stream outputs", async () => {
  const { cases, sha256 } = previousStreamBaseline;
  expect(await streamDigest(createTelemetryRedactor)).toEqual({
    cases,
    sha256,
  });
});
