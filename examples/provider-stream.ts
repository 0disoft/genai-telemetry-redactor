import {
  collectTelemetryStream,
  completedTelemetryParts,
  progressiveStreamOptions,
  createTelemetryRedactor,
  createRedactionProfile,
  describeRedactionProfile,
} from "genai-telemetry-redactor";

async function* chunks() {
  yield { choices: [{ index: 0, delta: { content: "sample@" } }] };
  yield {
    choices: [
      {
        index: 0,
        delta: { content: "example.invalid" },
        finish_reason: "stop",
      },
    ],
  };
  yield { choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } };
}

const redactor = createTelemetryRedactor({ adapter: "openai-compatible" });
const result = await collectTelemetryStream(
  redactor.stream(chunks(), {
    mode: "atomic",
    extractUsage: true,
    streamDiagnostics: true,
  }),
);
if (
  result.type !== "complete" ||
  result.telemetry.attributes["gen_ai.usage.input_tokens"] !== 7 ||
  result.report.timings?.stream?.completedParts !== 1 ||
  result.parts[0]?.content !== "[REDACTED:email]"
)
  throw Error("Stream validation failed");
// Only result.telemetry belongs on the span.

async function* interleaved() {
  yield {
    choices: [
      { index: 1, delta: { content: "sample@" } },
      { index: 0, delta: { content: "first " } },
    ],
  };
  yield {
    choices: [
      {
        index: 1,
        delta: { content: "example.invalid" },
        finish_reason: "stop",
      },
      { index: 0, delta: {}, finish_reason: "stop" },
    ],
  };
}
const prepared = createRedactionProfile({
  builtInDetectors: ["email"],
  scopes: {
    tool_arguments: { action: "redact", additionalBuiltIns: ["ip_address"] },
  },
});
if (!prepared.ok) throw Error(prepared.error.code);
const plan = describeRedactionProfile(prepared.value);
if (!plan.rollingEligible || plan.scopeDetectorCounts.tool_arguments !== 2)
  throw Error("Unexpected profile capabilities");
const scoped = createTelemetryRedactor({
  adapter: "openai-compatible",
  redaction: { profile: prepared.value },
});
const parts = await collectTelemetryStream(
  scoped.stream(
    interleaved(),
    progressiveStreamOptions({
      profileRolling: true,
      maxActiveParts: 2,
      maxPendingOutputLength: 128,
    }),
  ),
  { maxCollectedParts: 2, maxCollectedLength: 128 },
);
if (
  parts.type !== "complete" ||
  parts.parts.find((part) => part.index === 1)?.content !==
    "[REDACTED:email]" ||
  parts.parts.find((part) => part.index === 0)?.content !== "first "
) {
  throw Error("Independent choice validation failed");
}

async function* toolEvents() {
  for (const fragment of [
    '{"email":"sample@',
    'example.invalid","id":9007199254740993}',
  ]) {
    yield {
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [{ index: 0, function: { arguments: fragment } }],
          },
        },
      ],
    };
  }
  yield { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] };
}
const tools = redactor.stream(
  toolEvents(),
  progressiveStreamOptions({
    maxActiveParts: 1,
    maxPendingOutputLength: 128,
  }),
);
let received = false;
for await (const event of completedTelemetryParts(tools)) {
  if (event.type === "error") throw Error(event.error.code);
  if (event.type === "part") {
    if (
      event.part.kind !== "tool_arguments" ||
      event.part.content !==
        '{"email":"[REDACTED:email]","id":9007199254740993}'
    )
      throw Error("Incremental tool validation failed");
    received = true;
  } else if (!received) throw Error("Missing tool part");
}
