import { createHash } from "node:crypto";
import type {
  createTelemetryRedactor,
  TelemetryRedactor,
  TelemetryStreamEvent,
} from "../packages/sdk/src/index.js";

// Hash only deterministic public output. Keep synthetic payloads and deltas
// in process, including on failure.
function serialize(events: TelemetryStreamEvent[]) {
  return JSON.stringify(events, (key, value) =>
    key === "durationMs" ||
    key === "detectorDurationMs" ||
    key.endsWith(".duration_ms") ||
    key.endsWith(".detector_duration_ms")
      ? undefined
      : value,
  );
}

async function* source(rows: unknown[]) {
  yield* rows;
}

async function capture(
  sdk: TelemetryRedactor,
  rows: unknown[],
  incrementalToolArguments: boolean,
) {
  const events: TelemetryStreamEvent[] = [];
  for await (const event of sdk.stream(source(rows), {
    mode: "progressive",
    progressiveParts: true,
    incrementalToolArguments,
  }))
    events.push(event);
  return events;
}

function fragment(value: string, index = 0) {
  return {
    choices: [
      {
        index,
        delta: { tool_calls: [{ index: 0, function: { arguments: value } }] },
      },
    ],
  };
}
function stop(index = 0) {
  return { choices: [{ index, delta: {}, finish_reason: "tool_calls" }] };
}

export async function streamDigest(create: typeof createTelemetryRedactor) {
  const digest = createHash("sha256");
  let cases = 0;
  async function compare(
    sdk: TelemetryRedactor,
    rows: unknown[],
    terminal: "complete" | "error" = "complete",
  ) {
    const buffered = await capture(sdk, rows, false);
    const incremental = await capture(sdk, rows, true);
    const expected = serialize(buffered);
    if (
      buffered.at(-1)?.type !== terminal ||
      expected !== serialize(incremental)
    )
      throw Error("Stream parity failed at case " + cases);
    digest.update(expected + "\n");
    cases++;
  }

  // Exhaust all leading, interior, trailing and whole-container omissions
  // for two adjacent containers, with nested values and exact numeric tokens.
  const raw =
    ' { "a" : [null, {"e":"a@example.invalid"}, -0, 2e-7 ], "b":{"k4":"b@example.invalid", "k5":9007199254740993, "k6":[{}],"k7":true}} ';
  const rows = [
    ...Array.from(raw.matchAll(/.{1,7}/g), (m) => fragment(m[0])),
    stop(),
  ];
  for (let mask = 0; mask < 256; mask++) {
    const fieldRules = Array.from({ length: 8 }, (_, i) => ({
      path: i < 4 ? ["a", i] : ["b", "k" + i],
      action: "omit" as const,
    })).filter((_, i) => mask & (1 << i));
    await compare(
      create({
        adapter: "openai-compatible",
        redaction: { policyVersion: 1, fieldRules },
      }),
      rows,
    );
  }
  const chat = create({ adapter: "openai-compatible" });
  const anthropic = create({ adapter: "anthropic-messages" });
  // Interpolate non-ASCII text so transpilers cannot rewrite it as a raw escape.
  const emoji = "👋";
  const input = String.raw`{"x":"a\u0040example.invalid","y":"${emoji}\\\"","n":1.00e-7}`;
  for (let i = 0; i <= input.length; i++) {
    const left = input.slice(0, i),
      right = input.slice(i);
    await compare(chat, [
      fragment(left),
      fragment("1e", 1),
      fragment(right),
      fragment("+2", 1),
      stop(1),
      stop(),
    ]);
    await compare(anthropic, [
      { type: "message_start", message: { content: [] } },
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "tool_use", input: {} },
      },
      ...[left, right].map((partial_json) => ({
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json },
      })),
      { type: "content_block_stop", index: 0 },
      { type: "message_stop" },
    ]);
  }
  for (const malformed of ["[0,]", '{"x":1,"\\u0078":2}', "01", "[", '{"x":']) {
    await compare(
      chat,
      [fragment("{}"), stop(), fragment(malformed, 1), stop(1)],
      "error",
    );
  }
  return { cases, sha256: digest.digest("hex") };
}

// Recorded with the packed v1.2.0 consumer. Re-record only after review of
// event order, redacted bytes, counts, telemetry and terminal errors.
export const previousStreamBaseline = {
  version: "1.2.0",
  cases: 373,
  sha256: "01da13abc48c4c7fba14143519a93ec8e3ec2dd77b784bf1dca457af0949db07",
};

// Same corpus and event contract. Only the two semconv provenance values changed.
export const currentStreamBaseline = {
  version: "1.10.0",
  cases: 373,
  sha256: "77fe98444bb002722d66043b11766bd9c08afc588494050d7f8d6933d325d2d7",
};
