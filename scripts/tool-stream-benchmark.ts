import { createTelemetryRedactor } from "../packages/sdk/src/index.js";

// Generate one shared workload outside the timed region. Four distinct tools
// are open together and all seal at the same provider event.
export function toolStreamBenchmark(
  incrementalToolArguments: boolean,
  measureSeal: boolean,
) {
  const sdk = createTelemetryRedactor({
    adapter: "openai-compatible",
    redaction: {
      policyVersion: 1,
      fieldRules: [{ path: ["*", "drop"], action: "omit" }],
    },
  });
  const choices = [0, 1];
  const tools = [0, 1];
  const count = 50;
  const json = (id: number, edited: boolean) =>
    "[" +
    Array(count)
      .fill(
        edited
          ? '{"id":' + id + ',"n":9007199254740993,"e":"[REDACTED:email]"}'
          : '{"id":' +
              id +
              ',"n":9007199254740993,"drop":null,"e":"a@example.invalid"}',
      )
      .join(",") +
    "]";
  const expected = choices.flatMap((index) =>
    tools.map((tool) => json(index * 2 + tool, true)),
  );
  const width = 63;
  const raw = choices.map((index) =>
    tools.map((tool) => json(index * 2 + tool, false)),
  );
  const length = json(0, false).length;
  const fragments = Array.from(
    { length: Math.ceil(length / width) },
    (_, i) => ({
      choices: raw.map((calls, index) => ({
        index,
        delta: {
          tool_calls: calls.map((value, tool) => ({
            index: tool,
            function: { arguments: value.slice(i * width, (i + 1) * width) },
          })),
        },
      })),
    }),
  );
  const finish = {
    choices: choices.map((index) => ({
      index,
      delta: {},
      finish_reason: "tool_calls",
    })),
  };
  return async (sampleOpen?: () => void) => {
    let seal = 0;
    async function* feed() {
      yield* fragments;
      sampleOpen?.();
      seal = performance.now();
      yield finish;
    }
    let delivered = 0;
    let lastDelta = 0;
    let complete = false;
    const start = performance.now();
    for await (const event of sdk.stream(feed(), {
      mode: "progressive",
      progressiveParts: true,
      incrementalToolArguments,
      maxActiveParts: 4,
    })) {
      if (event.type === "error")
        throw Error("Tool benchmark failed: " + event.error.code);
      if (event.type === "part-delta") {
        lastDelta = performance.now();
        if (
          event.part.kind !== "tool_arguments" ||
          event.part.index * 2 + event.part.toolIndex !== delivered ||
          event.content !== expected[delivered]
        )
          throw Error("Tool benchmark output mismatch");
        delivered++;
      }
      if (event.type === "complete")
        complete = event.report.totalRedactions === count * 4 * 2;
    }
    if (!complete || delivered !== expected.length || !seal)
      throw Error("Incomplete tool benchmark");
    return measureSeal ? lastDelta - seal : performance.now() - start;
  };
}
