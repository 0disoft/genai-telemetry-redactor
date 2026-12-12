import { expect, it, describe, vi, beforeEach, afterEach } from "vitest";
import {
  createTelemetryRedactor,
  collectTelemetryStream,
  completedTelemetryParts,
  progressiveStreamOptions,
  type TelemetryStreamEvent,
  type TelemetryStreamOptions,
} from "../src/index.js";
import { redactText, createRedactionProfile } from "../../core/src/index.js";
const chat = createTelemetryRedactor({ adapter: "openai-compatible" });
const anthropic = createTelemetryRedactor({ adapter: "anthropic-messages" });
async function* source(values: unknown[]) {
  yield* values;
}
function delta(content: string, index = 0) {
  return { choices: [{ index, delta: { content } }] };
}
function stop(index = 0, reason = "stop") {
  return { choices: [{ index, delta: {}, finish_reason: reason }] };
}
function args(fragment: string, index = 0, toolIndex = 0) {
  return {
    choices: [
      {
        index,
        delta: {
          tool_calls: [{ index: toolIndex, function: { arguments: fragment } }],
        },
      },
    ],
  };
}
const begin = { type: "message_start", message: { content: [] } };
const end = { type: "message_stop" };
const start = (index: number, tool = false) => ({
  type: "content_block_start",
  index,
  content_block: tool
    ? { type: "tool_use", input: {} }
    : { type: "text", text: "" },
});
const add = (index: number, value: string, tool = false) => ({
  type: "content_block_delta",
  index,
  delta: tool
    ? { type: "input_json_delta", partial_json: value }
    : { type: "text_delta", text: value },
});
const close = (index: number) => ({ type: "content_block_stop", index });
async function drain<T>(input: AsyncIterable<T>) {
  const events: T[] = [];
  for await (const event of input) events.push(event);
  return events;
}
async function collect(
  values: unknown[],
  redactor = chat,
  mode: TelemetryStreamOptions["mode"] = "atomic",
) {
  return drain(redactor.stream(source(values), { mode }));
}
const sample = "👋 e\u0301 a@example.invalid https://example.invalid/hello end";
const json = ' { "email": "a@example.invalid", "n": 9007199254740993 } ';
const masked = json.replace("a@example.invalid", "[REDACTED:email]");
function text(events: TelemetryStreamEvent[]) {
  return events
    .map((event) =>
      event.type === "part-delta"
        ? event.content
        : event.type === "error"
          ? "failed"
          : "",
    )
    .join("");
}
describe("provider stream", () => {
  it("omits by default without inspecting provider data", async () => {
    const get = vi.fn();
    const events = await drain(
      chat.stream(source([Object.defineProperty({}, "choices", { get })])),
    );
    expect(get).not.toHaveBeenCalled();
    expect(events[0]).not.toHaveProperty("parts");
    expect(events).toMatchObject([
      {
        type: "complete",

        report: { warnings: [{ code: "streaming_content_omitted" }] },
      },
    ]);
  });
  it.each(["atomic", "progressive"] as const)(
    "matches one-shot output at every UTF-16 boundary in %s",
    async (mode) => {
      const result = await redactText(sample);
      if (!result.ok) throw Error("sample");
      for (let i = 0; i <= sample.length; i++) {
        const events = await collect(
          [delta(sample.slice(0, i)), delta(sample.slice(i)), stop()],
          chat,
          mode,
        );
        expect(text(events)).toBe(result.value);
        expect(events.at(-1)).toMatchObject({
          type: "complete",
          report: { totalRedactions: 2 },
        });
      }
    },
  );
  it("assembles lossless tool arguments on both adapters at every split", async () => {
    for (let i = 0; i <= json.length; i++) {
      const a = json.slice(0, i),
        b = json.slice(i);
      expect(
        text(await collect([args(a), args(b), stop(0, "tool_calls")])),
      ).toBe(masked);
      expect(
        text(
          await collect(
            [
              begin,
              start(0, true),
              add(0, a, true),
              add(0, b, true),
              close(0),
              end,
            ],
            anthropic,
          ),
        ),
      ).toBe(masked);
    }
  });
  it("keeps choices and tool indexes independent through a usage trailer", async () => {
    const events = await collect([
      delta("a@", 1),
      args('{"x":'),
      args('{"y":', 0, 1),
      delta("example.invalid", 1),
      args("2}", 0, 1),
      stop(1),
      args("1}"),
      stop(0, "tool_calls"),
      { choices: [], usage: {} },
    ]);
    expect(events.map((e) => e.type)).toEqual([
      ...Array(3).fill(["part-start", "part-delta", "part-end"]).flat(),
      "complete",
    ]);
    expect([
      await collectTelemetryStream(
        (async function* () {
          yield* events;
        })(),
      ),
    ]).toMatchObject([
      {
        type: "complete",
        parts: [
          { index: 1, content: "[REDACTED:email]" },
          { index: 0, toolIndex: 0, content: '{"x":1}' },
          { index: 0, toolIndex: 1, content: '{"y":2}' },
        ],
      },
    ]);
  });
  it("applies scopes and field rules across Anthropic blocks", async () => {
    const redactor = createTelemetryRedactor({
      adapter: "anthropic-messages",
      redaction: {
        scopes: { output: { action: "mask" } },
        fieldRules: [{ path: ["n"], action: "redact" }],
      },
    });
    const events = await collect(
      [
        begin,
        start(0),
        add(0, "private"),
        start(1, true),
        add(1, json, true),
        close(1),
        close(0),
        { type: "message_delta", delta: { stop_reason: "tool_use" } },
        end,
      ],
      redactor,
    );
    expect(text(events)).toBe(
      "[REDACTED:omitted]" +
        masked.replace("9007199254740993", '"[REDACTED:field]"'),
    );
    expect(JSON.stringify(events)).not.toContain("private");
  });
  it.each(
    [
      [delta("private")],
      [stop(), stop()],
      [stop(), delta("private")],
      [
        { ...delta("private"), id: "a" },
        { ...stop(), id: "b" },
      ],
      [delta("private"), stop(0, "length")],
      [{ choices: [{ index: 0, delta: { unknown: "private" } }] }],
      [args('{"a":1,"a":2}'), stop(0, "tool_calls")],
      [delta("private", 1), stop(1), args("{"), stop(0, "tool_calls")],
    ].map((events) => ({ events })),
  )("drops all content on bad chat stream %#", async ({ events }) => {
    const result = await collect(events);
    expect(result).toMatchObject([
      { type: "error", report: { status: "failed" } },
    ]);
    expect(result[0]).not.toHaveProperty("parts");
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it.each(
    [
      [end],
      [begin, start(0), end],
      [begin, add(0, "private"), end],
      [begin, start(0), close(0), add(0, "private"), end],
      [begin, start(0), close(0)],
      [begin, start(0, true), add(0, "{", true), close(0), end],
      [begin, end, end],
    ].map((events) => ({ events })),
  )("rejects broken block sequences %#", async ({ events }) => {
    expect(await collect(events, anthropic)).toMatchObject([{ type: "error" }]);
  });
  it("honors backpressure and cleans up on early return", async () => {
    const cleanup = vi.fn(),
      read = vi.fn();
    async function* feed() {
      try {
        yield delta("a@example.invalid ");
        read();
        yield stop();
      } finally {
        cleanup();
      }
    }
    for await (const event of chat.stream(feed(), { mode: "progressive" })) {
      if (event.type === "part-start") {
        expect(event.part).toEqual({ index: 0, kind: "text" });
        expect(read).not.toHaveBeenCalled();
        continue;
      }
      expect(event).toEqual({
        type: "part-delta",
        part: { kind: "text", index: 0 },
        sequence: 0,
        content: "[REDACTED:email] ",
      });
      await Promise.resolve();
      expect(read).not.toHaveBeenCalled();
      break;
    }
    expect(cleanup).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
  });
  it("cancels pending reads and ignores late events", async () => {
    const controller = new AbortController();
    const pending = Promise.withResolvers<IteratorResult<unknown>>();
    const cleanup = vi.fn(async () => ({
      done: true as const,
      value: undefined,
    }));
    const feed = {
      [Symbol.asyncIterator]: () => ({
        next: () => pending.promise,
        return: cleanup,
      }),
    };
    const result = chat
      .stream(feed, { mode: "atomic", signal: controller.signal })
      .next();
    controller.abort();
    expect((await result).value).toMatchObject({
      type: "error",
      error: { code: "redaction_aborted" },
    });
    pending.resolve({ done: false, value: delta("private") });
    expect(cleanup).toHaveBeenCalledOnce();
  });
  it("times out a stalled producer", async () => {
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: { limits: { maxTotalDurationMs: 15 } },
    });
    async function* feed() {
      await new Promise(() => {});
      yield stop();
    }
    expect(
      (await sdk.stream(feed(), { mode: "atomic" }).next()).value,
    ).toMatchObject({
      type: "error",
      error: { code: "max_total_duration_exceeded" },
    });
  });
  it("keeps iterator errors private", async () => {
    async function* feed() {
      yield delta("private");
      throw Error("private");
    }
    const events = await drain(chat.stream(feed(), { mode: "atomic" }));
    expect(events).toMatchObject([{ type: "error" }]);
    expect(JSON.stringify(events)).not.toContain("private");
  });
  it.each([
    { maxStreamBufferLength: 20 },
    { maxTotalDetections: 1 },
    { maxDetectorRuns: 4 },
    { maxTotalStringLength: 20 },
    { maxTotalNodes: 2 },
  ])("shares limits %#", async (limits) => {
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: { limits },
    });
    expect(
      await collect(
        [
          delta("a@example.invalid"),
          delta("b@example.invalid", 1),
          stop(),
          stop(1),
        ],
        sdk,
      ),
    ).toMatchObject([{ type: "error" }]);
  });
  it("restricts rolling to default text on one choice", async () => {
    const profile = createRedactionProfile({});
    if (!profile.ok) throw Error();
    for (const sdk of [
      anthropic,
      createTelemetryRedactor({
        adapter: "openai-compatible",
        redaction: { profile: profile.value },
      }),
    ]) {
      expect(
        await collect([delta("private "), stop()], sdk, "progressive"),
      ).toMatchObject([{ type: "error" }]);
    }
    expect(
      await collect([args("{}"), stop(0, "tool_calls")], chat, "progressive"),
    ).toMatchObject([{ type: "error" }]);
    expect(
      await collect([delta("private ", 1), stop(1)], chat, "progressive"),
    ).toMatchObject([{ type: "error" }]);
  });
  it("reports once without content and handles callback failure", async () => {
    const onReport = vi.fn(() => {
      throw Error("private");
    });
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      onReport,
    });
    const results = await collect([delta("private"), stop()], sdk);
    expect(results).toMatchObject([
      { type: "part-start" },
      { type: "part-delta", content: "private" },
      { type: "part-end" },
      {
        type: "complete",
        report: { warnings: [{ code: "report_callback_failed" }] },
      },
    ]);
    expect(onReport).toHaveBeenCalledOnce();
    expect(JSON.stringify(onReport.mock.calls)).not.toContain("private");
  });
});

describe("stream termination", () => {
  it("never falls back to Chat for Responses events", async () => {
    const sdk = createTelemetryRedactor({ adapter: "openai-responses" });
    expect(await collect([stop()], sdk)).toMatchObject([{ type: "error" }]);
    expect(await collect([stop()], sdk, "metadata-only")).toMatchObject([
      { type: "complete" },
    ]);
  });
  it("stops before reading a subsequent event after abort", async () => {
    const controller = new AbortController();
    const after = vi.fn();
    async function* feed() {
      yield delta("safe ");
      after();
      yield stop();
    }
    const stream = chat.stream(feed(), {
      signal: controller.signal,
      mode: "progressive",
    });
    expect((await stream.next()).value).toMatchObject({ type: "part-start" });
    expect((await stream.next()).value).toMatchObject({
      type: "part-delta",
      sequence: 0,
    });
    controller.abort();
    expect((await stream.next()).value).toMatchObject({
      type: "error",
      error: { code: "redaction_aborted" },
    });
    expect(after).not.toHaveBeenCalled();
  });
  it("drops buffered content if a callback aborts before delivery", async () => {
    const controller = new AbortController();
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      onReport: () => controller.abort(),
    });
    const events = await drain(
      sdk.stream(source([delta("private"), stop()]), {
        signal: controller.signal,
        mode: "atomic",
      }),
    );
    expect(events).toMatchObject([
      { type: "error", error: { code: "redaction_aborted" } },
    ]);
    expect(JSON.stringify(events)).not.toContain("private");
  });
  it("rejects truncated messages and nested accessors", async () => {
    expect(
      await collect(
        [
          begin,
          { type: "message_delta", delta: { stop_reason: "max_tokens" } },
          end,
        ],
        anthropic,
      ),
    ).toMatchObject([{ type: "error" }]);
    const get = vi.fn();
    expect(
      await collect([
        {
          choices: [
            {
              index: 0,
              delta: Object.defineProperty({}, "content", {
                get,
                enumerable: true,
              }),
            },
          ],
        },
        stop(),
      ]),
    ).toMatchObject([{ type: "error" }]);
    expect(get).not.toHaveBeenCalled();
  });
  it("retains bearer context and rejects overflow after a safe rolling prefix", async () => {
    const input = "Bearer " + "example" + "value";
    for (let i = 0; i <= input.length; i++) {
      const actual = await collect(
        [delta(input.slice(0, i)), delta(input.slice(i)), stop()],
        chat,
        "progressive",
      );
      expect(text(actual)).toBe("Bearer [REDACTED:bearer_token]");
    }
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: { limits: { maxStreamBufferLength: 4 } },
    });
    expect(
      await collect(
        [delta("ok "), delta("private"), stop()],
        sdk,
        "progressive",
      ),
    ).toMatchObject([
      { type: "part-start" },
      { type: "part-delta", sequence: 0, content: "ok " },
      {
        type: "error",
        delivery: "partial",
        error: { code: "max_stream_buffer_length_exceeded" },
      },
    ]);
  });
});

it("orders progressive tail fragments and keeps completion free of payloads", async () => {
  const events = await collect(
    [delta("first "), delta("second "), delta("last"), stop()],
    chat,
    "progressive",
  );
  const part = { kind: "text", index: 0 };
  expect(events).toMatchObject([
    { type: "part-start", part },
    { type: "part-delta", part, sequence: 0, content: "first " },
    { type: "part-delta", part, sequence: 1, content: "second " },
    { type: "part-delta", part, sequence: 2, content: "last" },
    { type: "part-end", part },
    { type: "complete" },
  ]);
  expect(events.at(-1)).not.toHaveProperty("parts");
});
it("suppresses omitted parts and returns no partially assembled content on failure", async () => {
  const sdk = createTelemetryRedactor({
    adapter: "openai-compatible",
    redaction: {
      policyVersion: 1,
      scopes: {
        tool_arguments: { action: "omit" },
        output: { action: "omit" },
      },
    },
  });
  expect(
    await collect([delta("private"), args("{}"), stop(0, "tool_calls")], sdk),
  ).toMatchObject([{ type: "complete", report: { totalRedactions: 2 } }]);
  expect(
    await collect([delta("private"), args("{"), stop(0, "tool_calls")], sdk),
  ).toMatchObject([
    {
      type: "error",
      delivery: "none",
      error: { code: "malformed_tool_arguments" },
    },
  ]);
  const result = await collectTelemetryStream(
    chat.stream(source([delta("first "), delta("hidden")]), {
      mode: "progressive",
    }),
  );
  expect(result).toMatchObject({ type: "error", delivery: "partial" });
  expect(result).not.toHaveProperty("parts");
});

it.each(["atomic", "progressive"] as const)(
  "honors cancellation between start and the final %s delta",
  async (mode) => {
    const controller = new AbortController();
    const stream = chat.stream(source([delta("pending"), stop()]), {
      mode,
      signal: controller.signal,
    });
    expect((await stream.next()).value).toMatchObject({ type: "part-start" });
    controller.abort();
    expect((await stream.next()).value).toMatchObject({
      type: "error",
      delivery: "none",
      error: { code: "redaction_aborted" },
    });
    expect((await stream.next()).done).toBe(true);
  },
);
it("stops delivery between atomic parts on cancellation", async () => {
  const controller = new AbortController();
  const stream = chat.stream(
    source([delta("first"), delta("second", 1), stop(), stop(1)]),
    { mode: "atomic", signal: controller.signal },
  );
  const events = [];
  for await (const event of stream) {
    events.push(event);
    if (event.type === "part-end") controller.abort();
  }
  expect(events).toMatchObject([
    { type: "part-start" },
    { type: "part-delta", content: "first" },
    { type: "part-end" },
    { type: "error", delivery: "partial" },
  ]);
});
it("rejects interrupted and misordered part sequences during collection", async () => {
  const part = { kind: "text", index: 0 } as const;
  async function* incomplete() {
    yield { type: "part-start", part } as const;
  }
  async function* skipped() {
    yield* incomplete();
    yield {
      type: "part-delta",
      sequence: 1,
      part,
      content: "invalid",
    } as const;
  }
  await expect(collectTelemetryStream(incomplete())).rejects.toThrow(
    "Missing terminal",
  );
  await expect(collectTelemetryStream(skipped())).rejects.toThrow(
    "Invalid telemetry sequence",
  );
});

describe("progressiveParts", () => {
  const mode = { mode: "progressive", progressiveParts: true } as const;
  const run = (items: unknown[], sdk = chat) =>
    drain(sdk.stream(source(items), mode));
  it("routes interleaved choices through independent cursors without reading ahead", async () => {
    const read = vi.fn();
    async function* feed() {
      yield {
        choices: [...delta("contact a@", 2).choices, ...delta("x@", 1).choices],
      };
      read();
      yield delta("example.invalid done", 1);
      read();
      yield stop(1);
      read();
      yield delta("example.invalid", 2);
      yield stop(2);
      yield { choices: [], usage: {} };
    }
    const stream = chat.stream(feed(), mode);
    expect((await stream.next()).value).toEqual({
      type: "part-start",
      part: { kind: "text", index: 2 },
    });
    expect(read).not.toHaveBeenCalled();
    expect((await stream.next()).value).toMatchObject({
      type: "part-delta",
      sequence: 0,
      content: "contact ",
    });
    expect(read).not.toHaveBeenCalled();
    expect((await stream.next()).value).toMatchObject({
      type: "part-start",
      part: { index: 1 },
    });
    expect((await stream.next()).value).toMatchObject({
      type: "part-delta",
      sequence: 0,
      content: "[REDACTED:email] ",
    });
    expect((await stream.next()).value).toMatchObject({
      type: "part-delta",
      sequence: 1,
      content: "done",
    });
    expect((await stream.next()).value).toMatchObject({
      type: "part-end",
      part: { index: 1 },
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(await drain(stream)).toMatchObject([
      {
        type: "part-delta",
        part: { index: 2 },
        sequence: 1,
        content: "[REDACTED:email]",
      },
      { type: "part-end", part: { index: 2 } },
      { type: "complete", report: { totalRedactions: 2 } },
    ]);
  });
  it("finishes interleaved tools at their choice stop before the usage trailer", async () => {
    const trailer = vi.fn();
    async function* feed() {
      yield args('{"n":', 2, 0);
      yield args('{"x":', 1, 0);
      yield args("9007199254740993}", 2, 0);
      yield args('{"y":1}', 2, 1);
      yield stop(2, "tool_calls");
      trailer();
      yield args("2}", 1, 0);
      yield stop(1, "tool_calls");
      yield { choices: [], usage: {} };
    }
    const events = [];
    for await (const event of chat.stream(feed(), mode)) {
      if (event.type === "part-delta") {
        if (event.part.index === 2) expect(trailer).not.toHaveBeenCalled();
        events.push(event);
      }
    }
    expect(events).toMatchObject([
      {
        part: { kind: "tool_arguments", index: 2, toolIndex: 0 },
        sequence: 0,
        content: '{"n":9007199254740993}',
      },
      {
        part: { kind: "tool_arguments", index: 2, toolIndex: 1 },
        sequence: 0,
        content: '{"y":1}',
      },
      {
        part: { kind: "tool_arguments", index: 1, toolIndex: 0 },
        sequence: 0,
        content: '{"x":2}',
      },
    ]);
  });
  it("releases only sealed Anthropic blocks without waiting for message_stop", async () => {
    const next = vi.fn();
    async function* feed() {
      yield begin;
      yield start(0);
      yield start(1, true);
      yield add(0, "a@");
      yield add(1, json, true);
      yield close(1);
      next();
      yield add(0, "example.invalid");
      yield close(0);
      next();
      yield end;
    }
    const stream = anthropic.stream(feed(), mode);
    for (const [index, content] of [
      [1, masked],
      [0, "[REDACTED:email]"],
    ] as const) {
      expect((await stream.next()).value).toMatchObject({
        type: "part-start",
        part: { index },
      });
      expect((await stream.next()).value).toMatchObject({
        type: "part-delta",
        part: { index },
        sequence: 0,
        content,
      });
      expect((await stream.next()).value).toMatchObject({
        type: "part-end",
        part: { index },
      });
      expect(next).toHaveBeenCalledTimes(1 - index);
    }
    expect(await drain(stream)).toMatchObject([
      { type: "complete", report: { totalRedactions: 2 } },
    ]);
  });
  it("defers policy-dependent text and preserves structural tool edits", async () => {
    const redactor = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: {
        policyVersion: 1,
        scopes: { output: { action: "omit" } },
        fieldRules: [{ path: ["email"], action: "omit" }],
      },
    });
    const events = await run(
      [delta("private ", 2), args(json, 2), stop(2, "tool_calls")],
      redactor,
    );
    expect(events).toMatchObject([
      { type: "part-start", part: { kind: "tool_arguments" } },
      { type: "part-delta", content: ' { "n": 9007199254740993 } ' },
      { type: "part-end" },
      { type: "complete", report: { totalRedactions: 2 } },
    ]);
    expect(JSON.stringify(events)).not.toContain("private");
  });
  it("runs custom detection on completed choices, never individual fragments", async () => {
    const detect = vi.fn((_text: string) => []);
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: {
        detectors: [{ id: "example", reasons: ["custom:example"], detect }],
      },
    });
    const events = await run(
      [delta("a ", 1), delta("b ", 2), delta("c", 1), stop(1), stop(2)],
      sdk,
    );
    expect(text(events)).toBe("a cb ");
    expect(detect.mock.calls.map((call) => call[0])).toEqual(["a c", "b "]);
  });
  it("keeps an invalid event atomic even when earlier choices were ready", async () => {
    const malformed = {
      choices: [...delta("private ", 1).choices, ...delta("other", 1).choices],
    };
    for (const event of [
      malformed,
      {
        choices: [
          ...delta("private ", 1).choices,
          ...stop(2, "tool_calls").choices,
        ],
      },
    ]) {
      expect(await run([args("{", 2), event])).toMatchObject([
        { type: "error", delivery: "none" },
      ]);
    }
  });
  it("reports a late malformed tool once after a delivered block", async () => {
    const onReport = vi.fn();
    const sdk = createTelemetryRedactor({
      adapter: "anthropic-messages",
      onReport,
    });
    const events = await run(
      [
        begin,
        start(1),
        add(1, "a@example.invalid"),
        close(1),
        start(2, true),
        add(2, '{"private":', true),
        close(2),
        end,
      ],
      sdk,
    );
    expect(events).toMatchObject([
      { type: "part-start" },
      { type: "part-delta", content: "[REDACTED:email]" },
      { type: "part-end" },
      {
        type: "error",
        delivery: "partial",
        error: { code: "malformed_tool_arguments" },
        report: { status: "failed", totalRedactions: 1 },
      },
    ]);
    expect(onReport).toHaveBeenCalledOnce();
    expect(JSON.stringify(events)).not.toContain("private");
  });
  it.each([
    [{ maxDetectorRuns: 4 }, "max_detector_runs_exceeded"],
    [{ maxTotalDetections: 1 }, "max_total_detections_exceeded"],
    [{ maxTotalStringLength: 20 }, "max_total_string_length_exceeded"],
  ] as const)(
    "shares cumulative limits across closed choices %#",
    async (limits, code) => {
      const sdk = createTelemetryRedactor({
        adapter: "openai-compatible",
        redaction: { limits },
      });
      const events = await run(
        [
          delta("a@example.invalid", 0),
          stop(),
          delta("b@example.invalid", 1),
          stop(1),
        ],
        sdk,
      );
      expect(events.at(-1)).toMatchObject({
        type: "error",
        delivery: "partial",
        error: { code },
      });
    },
  );
  it("shares detection budget between rolling text and structured tools", async () => {
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: { limits: { maxTotalDetections: 1 } },
    });
    const events = await run(
      [
        delta("a@example.invalid ", 0),
        args(json, 1),
        stop(1, "tool_calls"),
        stop(),
      ],
      sdk,
    );
    expect(events.at(-1)).toMatchObject({
      type: "error",
      delivery: "partial",
      error: { code: "max_total_detections_exceeded" },
    });
  });
  it("bounds aggregate unfinished suffixes and reuses released capacity", async () => {
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: { limits: { maxStreamBufferLength: 4 } },
    });
    expect(await run([delta("abc"), args("{}", 1)], sdk)).toMatchObject([
      {
        type: "error",
        delivery: "none",
        error: { code: "max_stream_buffer_length_exceeded" },
      },
    ]);
    const events = await run(
      [delta("abcd"), stop(), args("{}", 1), stop(1, "tool_calls")],
      sdk,
    );
    expect(text(events)).toBe("abcd{}");
    expect(events.at(-1)?.type).toBe("complete");
  });
  it("rejects non-progressive opt-ins and unsupported Responses streams", async () => {
    for (const name of ["metadata-only", "atomic"] as const)
      expect(
        await drain(chat.stream(source([]), { ...mode, mode: name })),
      ).toMatchObject([
        { type: "error", error: { code: "invalid_redaction_options" } },
      ]);
    expect(
      await run([], createTelemetryRedactor({ adapter: "openai-responses" })),
    ).toMatchObject([{ type: "error", delivery: "none" }]);
  });
});

describe("part delivery boundaries", () => {
  const mode = { mode: "progressive", progressiveParts: true } as const;
  it("cancels before another choice from the same event and closes the input", async () => {
    const cleanup = vi.fn(),
      read = vi.fn(),
      controller = new AbortController();
    async function* feed() {
      try {
        yield {
          choices: [
            ...delta("ready ", 0).choices,
            ...delta("other ", 1).choices,
          ],
        };
        read();
        yield stop();
      } finally {
        cleanup();
      }
    }
    const stream = chat.stream(feed(), { ...mode, signal: controller.signal });
    expect((await stream.next()).value).toMatchObject({
      type: "part-start",
      part: { index: 0 },
    });
    expect((await stream.next()).value).toMatchObject({
      type: "part-delta",
      content: "ready ",
    });
    controller.abort();
    expect(await drain(stream)).toMatchObject([
      {
        type: "error",
        delivery: "partial",
        error: { code: "redaction_aborted" },
      },
    ]);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
  });
  it("releases capacity in provider order within a single event", async () => {
    const redactor = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: { limits: { maxStreamBufferLength: 4 } },
    });
    const events = [
      delta("abcd"),
      { choices: [...stop().choices, ...args("{}", 1).choices] },
      stop(1, "tool_calls"),
    ];
    const result = await collectTelemetryStream(
      redactor.stream(source(events), mode),
    );
    expect(result).toMatchObject({
      type: "complete",
      parts: [{ content: "abcd" }, { content: "{}" }],
    });
  });
  it("validates every tool before publishing any part of the same choice", async () => {
    const events = await drain(
      chat.stream(
        source([args(json), args("{", 0, 1), stop(0, "tool_calls")]),
        mode,
      ),
    );
    expect(events).toMatchObject([
      {
        type: "error",
        delivery: "none",
        error: { code: "malformed_tool_arguments" },
      },
    ]);
  });
  it("keeps the terminal protocol mandatory after early delivery", async () => {
    const events = await drain(
      anthropic.stream(source([begin, start(0, true), close(0)]), mode),
    );
    expect(events).toMatchObject([
      { type: "part-start" },
      { type: "part-delta", content: "{}" },
      { type: "part-end" },
      { type: "error", delivery: "partial" },
    ]);
  });
  it("matches one-shot text and lossless JSON for every split", async () => {
    const expected = await redactText(sample);
    if (!expected.ok) throw Error("invalid sample");
    for (let i = 0; i <= Math.max(sample.length, json.length); i++) {
      const events = [
        delta(sample.slice(0, i), 3),
        args(json.slice(0, i), 2),
        delta(sample.slice(i), 3),
        args(json.slice(i), 2),
        stop(2, "tool_calls"),
        stop(3),
      ];
      const result = await collectTelemetryStream(
        chat.stream(source(events), mode),
      );
      if (result.type !== "complete") throw Error(result.error.code);
      expect(result.parts).toHaveLength(2);
      expect(result.parts.find((p) => p.index === 3)?.content).toBe(
        expected.value,
      );
      expect(result.parts.find((p) => p.index === 2)?.content).toBe(masked);
      expect(result.report.totalRedactions).toBe(3);
    }
  });
});

describe("bounded progressive parts", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(1000);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const mode = {
    mode: "progressive",
    progressiveParts: true,
    incrementalToolArguments: true,
  } as const;
  const finish = stop(0, "tool_calls");
  const overflow = {
    type: "error",
    error: { code: "max_stream_buffer_length_exceeded" },
  };
  it("preserves lexemes and structural edits at every fragment boundary", async () => {
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: {
        policyVersion: 1,
        fieldRules: [
          { path: ["items", 0], action: "omit" },
          { path: ["items", 1], action: "omit" },
          { path: ["items", 3], action: "omit" },
          { path: ["replace"], action: "redact" },
        ],
      },
    });
    const raw = String.raw` { "items":[true, null, "a\u0040example.invalid",{}], "replace":{"a":1}, "keep":["👋\\\"\u0041",9007199254740993,-0,1e+22,false] } `;
    const run = (fragments: string[], incrementalToolArguments = true) =>
      drain(
        sdk.stream(source([...fragments.map((x) => args(x)), finish]), {
          ...mode,
          incrementalToolArguments,
        }),
      );
    const expected = await run([raw], false);
    expect(text(expected)).toContain('"items":["[REDACTED:email]"]');
    expect(text(expected)).toContain("9007199254740993,-0,1e+22,false");
    expect(expected.at(-1)).toMatchObject({
      type: "complete",
      report: { totalRedactions: 5 },
    });
    for (let i = 0; i <= raw.length; i++)
      expect(await run([raw.slice(0, i), raw.slice(i)])).toEqual(expected);
    expect(await run(raw.split(""))).toEqual(expected);
  });
  it.each([
    "01",
    "1e",
    "1 2",
    "[1,]",
    "{]",
    "[",
    "false true",
    '"abc\\',
    '{"x":1,"\\u0078":2}',
    '["a", "b" "c"]',
    '{"a":1,}',
    '"\\u00xx"',
  ])("rejects malformed input without exposing it %#", async (raw) => {
    const rows = [...raw.split("").map((x) => args(x)), finish];
    const events = await drain(chat.stream(source(rows), mode));
    expect(events).toMatchObject([{ type: "error", delivery: "none" }]);
    expect(events).toEqual(
      await drain(
        chat.stream(source(rows), { ...mode, incrementalToolArguments: false }),
      ),
    );
  });
  it("stops reading on invalid syntax and defers detectors until seal", async () => {
    const detect = vi.fn((_input: string) => []);
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: {
        detectors: [{ id: "example", reasons: ["custom:example"], detect }],
      },
    });
    const next = vi.fn();
    async function* invalid() {
      yield args('["private"]');
      yield args("]");
      next();
      yield finish;
    }
    expect(await drain(sdk.stream(invalid(), mode))).toMatchObject([
      { type: "error", error: { code: "malformed_tool_arguments" } },
    ]);
    expect(next).not.toHaveBeenCalled();
    expect(detect).not.toHaveBeenCalled();
  });
  it("isolates interleaved calls and charges their combined output before publication", async () => {
    const rows = [
      args('"a@'),
      args("1e", 0, 1),
      args('example.invalid"'),
      args("+2", 0, 1),
      finish,
    ];
    const output = '"[REDACTED:email]"1e+2';
    const run = (maxPendingOutputLength: number) =>
      drain(
        chat.stream(source(rows), {
          ...mode,
          maxPendingOutputLength,
          maxActiveParts: 2,
        }),
      );
    expect(text(await run(output.length))).toBe(output);
    expect(await run(output.length - 1)).toMatchObject([
      { ...overflow, delivery: "none" },
    ]);
    expect(
      await drain(chat.stream(source(rows), { ...mode, maxActiveParts: 1 })),
    ).toMatchObject([overflow]);
  });
  it("keeps partial JSON isolated across out-of-order Anthropic stops", async () => {
    const rows = [
      begin,
      start(0, true),
      start(1, true),
      add(0, '{"n":90', true),
      add(1, '"a@', true),
      add(0, "07199254740993}", true),
      add(1, 'example.invalid"', true),
      close(1),
      close(0),
      end,
    ];
    const events = await drain(
      anthropic.stream(source(rows), { ...mode, maxActiveParts: 2 }),
    );
    expect(events.filter((e) => e.type === "part-delta")).toMatchObject([
      { part: { index: 1 }, content: '"[REDACTED:email]"' },
      { part: { index: 0 }, content: '{"n":9007199254740993}' },
    ]);
    expect(events.at(-1)).toMatchObject({
      type: "complete",
      report: { totalRedactions: 1 },
    });
  });
  it("validates omitted tool calls even with no output capacity", async () => {
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: {
        policyVersion: 1,
        scopes: { tool_arguments: { action: "omit" } },
      },
    });
    const run = (raw: string) =>
      drain(
        sdk.stream(source([args(raw), finish]), {
          ...mode,
          maxPendingOutputLength: 0,
        }),
      );
    expect(await run(json)).toMatchObject([
      { type: "complete", report: { totalRedactions: 1 } },
    ]);
    expect(await run('{"x":')).toMatchObject([
      { type: "error", error: { code: "malformed_tool_arguments" } },
    ]);
  });
  it.each([
    [{ maxObjectDepth: 1 }, "[[0]]", "max_object_depth_exceeded"],
    [{ maxArrayLength: 2 }, "[0,1,2]", "max_array_length_exceeded"],
    [{ maxObjectKeys: 1 }, '{"x":1,"y":2}', "max_object_keys_exceeded"],
    [{ maxStringLength: 3 }, "[10]", "max_string_length_exceeded"],
  ] as const)(
    "enforces configured limits across fragments %#",
    async (limits, raw, code) => {
      const sdk = createTelemetryRedactor({
        adapter: "openai-compatible",
        redaction: { limits },
      });
      const rows = [args(raw.slice(0, 2)), args(raw.slice(2)), finish];
      expect(await drain(sdk.stream(source(rows), mode))).toMatchObject([
        { type: "error", delivery: "none", error: { code } },
      ]);
    },
  );
  it("counts empty Anthropic tools and releases slots only on close", async () => {
    const run = (rows: unknown[]) =>
      drain(
        anthropic.stream(source([begin, ...rows, end]), {
          ...mode,
          maxActiveParts: 1,
          maxPendingOutputLength: 2,
        }),
      );
    expect(await run([start(0, true), start(1, true)])).toMatchObject([
      overflow,
    ]);
    expect(
      text(
        await run([start(0, true), close(0), start(1), add(1, "👋"), close(1)]),
      ),
    ).toBe("{}👋");
    expect(
      (await run([start(0, true), close(0), start(0, true)])).at(-1),
    ).toMatchObject({ type: "error", delivery: "partial" });
    expect(
      (
        await run([start(0, true), close(0), start(1), add(1, "👋a"), close(1)])
      ).at(-1),
    ).toMatchObject({ ...overflow, delivery: "partial" });
  });
  it("shares node reservations across open tools and charges completed tools once", async () => {
    const run = (maxTotalNodes: number, rows: unknown[]) =>
      drain(chatWithLimit(maxTotalNodes).stream(source(rows), mode));
    function chatWithLimit(maxTotalNodes: number) {
      return createTelemetryRedactor({
        adapter: "openai-compatible",
        redaction: { limits: { maxTotalNodes } },
      });
    }
    const rows = [args("1"), finish, args("[]", 1), stop(1, "tool_calls")];
    expect(text(await run(12, rows))).toBe("1[]");
    expect((await run(11, rows)).at(-1)).toMatchObject({
      delivery: "partial",
      error: { code: "max_total_nodes_exceeded" },
    });
    expect(await run(9, [args("[1]"), args("[2]", 0, 1)])).toMatchObject([
      { error: { code: "max_total_nodes_exceeded" } },
    ]);
  });
  it("validates controls before consuming input", async () => {
    for (const options of [
      { ...mode, maxActiveParts: -1 },
      { ...mode, maxPendingOutputLength: 0.5 },
      { maxActiveParts: 1 },
      { incrementalToolArguments: true },
    ]) {
      const read = vi.fn();
      async function* rows() {
        read();
        yield finish;
      }
      expect(await drain(chat.stream(rows(), options))).toMatchObject([
        { error: { code: "invalid_redaction_options" } },
      ]);
      expect(read).not.toHaveBeenCalled();
    }
  });
});

describe("profileRolling", () => {
  const enabled = {
    mode: "progressive",
    progressiveParts: true,
    profileRolling: true,
  } as const;
  const ip = "192.0.2.1";
  it("matches atomic Chat output at every UTF-16 split with an augmented profile", async () => {
    const profile = createRedactionProfile({
      builtInDetectors: ["url"],
      scopes: {
        output: {
          action: "redact",
          additionalBuiltIns: ["email", "bearer_token"],
        },
      },
    });
    if (!profile.ok) throw Error(profile.error.code);
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: { profile: profile.value },
    });
    const input = sample + " Bearer " + "synthetic_value tail";
    const expected = await collectTelemetryStream(
      sdk.stream(source([delta(input), stop()]), { mode: "atomic" }),
    );
    if (expected.type !== "complete") throw Error(expected.error.code);
    expect(expected.report.countsByReason).toEqual({
      email: 1,
      url: 1,
      bearer_token: 1,
    });
    for (let i = 0; i <= input.length; i++) {
      const result = await collectTelemetryStream(
        sdk.stream(
          source([delta(input.slice(0, i)), delta(input.slice(i)), stop()]),
          enabled,
        ),
      );
      if (result.type !== "complete") throw Error(result.error.code);
      expect(result.parts).toEqual(expected.parts);
      expect(result.report.countsByReason).toEqual(
        expected.report.countsByReason,
      );
    }
  });
  it("preserves 1.4 timing unless requested and respects the selected subset", async () => {
    const profile = createRedactionProfile({ builtInDetectors: ["email"] });
    if (!profile.ok) throw Error(profile.error.code);
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: { profile: profile.value },
    });
    for (const optIn of [false, true]) {
      let reads = 0;
      async function* feed() {
        reads++;
        yield delta("first https://example.invalid a@");
        reads++;
        yield delta("example.invalid end");
        reads++;
        yield stop();
      }
      const result: TelemetryStreamEvent[] = [];
      for await (const event of sdk.stream(feed(), {
        ...enabled,
        profileRolling: optIn,
      })) {
        if (!result.length) expect(reads).toBe(optIn ? 1 : 3);
        result.push(event);
      }
      expect(text(result)).toBe(
        "first https://example.invalid [REDACTED:email] end",
      );
      expect(result.at(-1)).toMatchObject({
        type: "complete",
        report: { totalRedactions: 1 },
      });
    }
  });
  it.each([true, false])(
    "isolates output and tools whichever runs first, incremental=%s",
    async (incrementalToolArguments) => {
      const sdk = createTelemetryRedactor({
        adapter: "openai-compatible",
        redaction: {
          builtInDetectors: ["url"],
          scopes: {
            output: { action: "redact", additionalBuiltIns: ["email"] },
            tool_arguments: {
              action: "redact",
              additionalBuiltIns: ["ip_address"],
            },
          },
        },
      });
      const tools = [
        args('"a@example.invalid 192.', 1),
        args('0.2.1"', 1),
        stop(1, "tool_calls"),
      ];
      const output = [delta("a@"), delta("example.invalid 192.0.2.1"), stop()];
      for (const rows of [
        [...tools, ...output],
        [...output, ...tools],
      ]) {
        const result = await collectTelemetryStream(
          sdk.stream(source(rows), { ...enabled, incrementalToolArguments }),
        );
        if (result.type !== "complete") throw Error(result.error.code);
        expect(result.parts.find((p) => p.kind === "text")?.content).toBe(
          "[REDACTED:email] " + ip,
        );
        expect(
          result.parts.find((p) => p.kind === "tool_arguments")?.content,
        ).toBe('"a@example.invalid [REDACTED:ip_address]"');
        expect(result.report.countsByReason).toEqual({
          email: 1,
          ip_address: 1,
        });
      }
    },
  );
  it("defers a whole-choice detector even when rolling is requested", async () => {
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: {
        scopes: {
          output: { action: "redact", additionalBuiltIns: ["ip_address"] },
        },
      },
    });
    let closed = false;
    async function* feed() {
      yield delta("first 192.");
      yield delta("0.2.1 end");
      closed = true;
      yield stop();
    }
    const result: TelemetryStreamEvent[] = [];
    for await (const event of sdk.stream(feed(), enabled)) {
      expect(closed).toBe(true);
      result.push(event);
    }
    expect(text(result)).toBe("first [REDACTED:ip_address] end");
  });
  it("uses the complete choice for custom detectors, replacement callbacks and suppressed output", async () => {
    const detect = vi.fn((_value: string) => []);
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: {
        detectors: [{ id: "example", reasons: ["custom:example"], detect }],
        replacement: () => "masked",
      },
    });
    const rows = [delta("first a@"), delta("example.invalid"), stop()];
    expect(text(await drain(sdk.stream(source(rows), enabled)))).toBe(
      "first masked",
    );
    expect(detect.mock.calls).toEqual([
      ["first a@example.invalid", expect.objectContaining({ scope: "output" })],
    ]);
    const hidden = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: { policyVersion: 1, scopes: { output: { action: "omit" } } },
    });
    expect(await drain(hidden.stream(source(rows), enabled))).toMatchObject([
      { type: "complete", report: { totalRedactions: 1 } },
    ]);
  });
  it("shares a detection limit across rolled output and scoped JSON", async () => {
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      redaction: {
        builtInDetectors: ["email"],
        scopes: {
          tool_arguments: {
            action: "redact",
            additionalBuiltIns: ["ip_address"],
          },
        },
        limits: { maxTotalDetections: 1 },
      },
    });
    const events = await drain(
      sdk.stream(
        source([
          delta("a@example.invalid more"),
          args(JSON.stringify(ip), 1),
          stop(1, "tool_calls"),
          stop(),
        ]),
        enabled,
      ),
    );
    expect(events.at(-1)).toMatchObject({
      type: "error",
      delivery: "partial",
      error: { code: "max_total_detections_exceeded" },
    });
    expect(JSON.stringify(events)).not.toContain(ip);
  });
  it("rejects incompatible modes before reading a provider", async () => {
    const read = vi.fn();
    async function* feed() {
      read();
      yield delta("sample");
    }
    for (const input of [
      chat.stream(feed(), { profileRolling: true }),
      chat.stream(feed(), { mode: "progressive", profileRolling: true }),
      anthropic.stream(feed(), enabled),
    ]) {
      expect(await drain(input)).toMatchObject([
        { type: "error", error: { code: "invalid_redaction_options" } },
      ]);
    }
    expect(read).not.toHaveBeenCalled();
  });
});

describe("stream consumers", () => {
  const preset = progressiveStreamOptions({
    maxActiveParts: 2,
    maxPendingOutputLength: 128,
  });
  it("selects independent incremental streams and validates before reading", async () => {
    expect(Object.isFrozen(preset)).toBe(true);
    expect(preset).toMatchObject({
      mode: "progressive",
      progressiveParts: true,
      incrementalToolArguments: true,
    });
    expect(
      progressiveStreamOptions({ incrementalToolArguments: false })
        .incrementalToolArguments,
    ).toBe(false);
    expect(() => progressiveStreamOptions({ maxActiveParts: -1 })).toThrow(
      TypeError,
    );
    expect(() => progressiveStreamOptions({ ...preset })).toThrow(TypeError);
    const read = vi.fn();
    async function* input() {
      read();
      yield begin;
    }
    expect(
      await drain(
        anthropic.stream(
          input(),
          progressiveStreamOptions({ profileRolling: true }),
        ),
      ),
    ).toMatchObject([
      { type: "error", error: { code: "invalid_redaction_options" } },
    ]);
    expect(read).not.toHaveBeenCalled();
  });
  it("keeps start order for collection and forwards closing order and terminal identity", async () => {
    const events = await drain(
      chat.stream(
        source([delta("first tail", 1), delta("second tail"), stop(), stop(1)]),
        preset,
      ),
    );
    async function* replay() {
      yield* events;
    }
    const collected = await collectTelemetryStream(replay());
    expect(collected).toMatchObject({
      type: "complete",
      parts: [
        { index: 1, content: "first tail" },
        { index: 0, content: "second tail" },
      ],
    });
    const output = await drain(completedTelemetryParts(replay()));
    expect(output).toMatchObject([
      { type: "part", part: { index: 0, content: "second tail" } },
      { type: "part", part: { index: 1, content: "first tail" } },
      { type: "complete" },
    ]);
    expect(output.at(-1)).toBe(events.at(-1));
  });
  it("preserves completed tools and drops open parts after a late failure", async () => {
    const events = await drain(
      chat.stream(
        source([
          args(json, 0, 0),
          args("{}", 0, 1),
          stop(0, "tool_calls"),
          delta("open tail", 1),
          args("{", 2),
          stop(2, "tool_calls"),
        ]),
        preset,
      ),
    );
    async function* replay() {
      yield* events;
    }
    const output = await drain(completedTelemetryParts(replay()));
    expect(output).toMatchObject([
      { type: "part", part: { toolIndex: 0, content: masked } },
      { type: "part", part: { toolIndex: 1, content: "{}" } },
      { type: "error", delivery: "partial" },
    ]);
    expect(output.at(-1)).toBe(events.at(-1));
    expect(await collectTelemetryStream(replay())).toBe(events.at(-1));
  });
  it("pauses between completed parts and propagates return", async () => {
    const read = vi.fn(),
      closed = vi.fn();
    async function* feed() {
      try {
        yield delta("first tail");
        yield stop();
        read();
        yield delta("next", 1);
        yield stop(1);
      } finally {
        closed();
      }
    }
    const stream = completedTelemetryParts(chat.stream(feed(), preset));
    expect(await stream.next()).toMatchObject({
      done: false,
      value: { type: "part", part: { content: "first tail" } },
    });
    expect(read).not.toHaveBeenCalled();
    await stream.return();
    expect(closed).toHaveBeenCalledTimes(1);
  });
  it("counts redacted UTF-16 units and parts cumulatively through closure", async () => {
    const run = () =>
      chat.stream(
        source([delta("a@b.com"), stop(), delta("👋", 1), stop(1)]),
        preset,
      );
    expect(
      await collectTelemetryStream(run(), {
        maxCollectedParts: 2,
        maxCollectedLength: 18,
      }),
    ).toMatchObject({
      type: "complete",
      parts: [{ content: "[REDACTED:email]" }, { content: "👋" }],
    });
    await expect(
      collectTelemetryStream(run(), { maxCollectedLength: 17 }),
    ).rejects.toThrow(RangeError);
    await expect(
      collectTelemetryStream(run(), { maxCollectedParts: 1 }),
    ).rejects.toThrow(RangeError);
  });
  const part = { kind: "text", index: 0 } as const;
  const open = { type: "part-start", part } as const,
    endPart = { type: "part-end", part } as const;
  it("counts empty parts and closes without pulling past overflow", async () => {
    const read = vi.fn(),
      closed = vi.fn();
    async function* feed() {
      try {
        yield open;
        yield endPart;
        read();
        yield* chat.stream(source([]));
      } finally {
        closed();
      }
    }
    await expect(
      collectTelemetryStream(feed(), { maxCollectedParts: 0 }),
    ).rejects.toThrow(RangeError);
    expect(read).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(
      await collectTelemetryStream(feed(), { maxCollectedLength: 0 }),
    ).toMatchObject({ type: "complete", parts: [{ content: "" }] });
  });
  it("rejects invalid budgets before iteration", async () => {
    const read = vi.fn();
    async function* input() {
      read();
      yield open;
    }
    for (const limit of [-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(
        collectTelemetryStream(input(), { maxCollectedLength: limit }),
      ).rejects.toThrow(TypeError);
    }
    expect(read).not.toHaveBeenCalled();
  });
  it("shares sequence, closure and terminal validation", async () => {
    const terminal = await drain(chat.stream(source([])));
    const cases: TelemetryStreamEvent[][] = [
      [open, endPart, open, ...terminal],
      [
        open,
        { type: "part-delta", part, sequence: 1, content: "a" },
        endPart,
        ...terminal,
      ],
      [open, ...terminal],
      [open, endPart],
      [endPart, ...terminal],
    ];
    for (const events of cases) {
      async function* replay() {
        yield* events;
      }
      await expect(collectTelemetryStream(replay())).rejects.toThrow(TypeError);
      await expect(drain(completedTelemetryParts(replay()))).rejects.toThrow(
        TypeError,
      );
    }
  });
});

describe("stream observability", () => {
  const input = "gen_ai.usage.input_tokens",
    output = "gen_ai.usage.output_tokens",
    total = "genai_redactor.usage.total_tokens";
  const rows = [
    delta("sample@example.invalid"),
    stop(),
    {
      choices: [],
      usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 },
    },
  ];
  const read = (
    events: unknown[],
    options: TelemetryStreamOptions,
    redactor = chat,
  ) => collectTelemetryStream(redactor.stream(source(events), options));
  it("keeps both capabilities off by default and accepts explicit zero overrides per counter", async () => {
    const plain = await read(rows, { mode: "atomic" });
    expect(plain.report.timings?.stream).toBeUndefined();
    expect(plain.telemetry.attributes[input]).toBeUndefined();
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      telemetry: { tokenUsage: { inputTokens: 8, outputTokens: 0 } },
    });
    const override = await read(
      rows,
      {
        mode: "atomic",
        extractUsage: true,
        telemetry: { tokenUsage: { inputTokens: 0 } },
      },
      sdk,
    );
    expect(override.telemetry.attributes).toMatchObject({
      [input]: 0,
      [output]: 0,
      [total]: 10,
    });
    const invalid = await read(rows, {
      extractUsage: true,
      telemetry: { tokenUsage: { outputTokens: -1 } },
    });
    expect(invalid.telemetry.attributes[output]).toBeUndefined();
    expect(invalid.telemetry.attributes[input]).toBe(7);
    expect(invalid.telemetry.droppedMetadataKeys).toContain(
      "tokenUsage.outputTokens",
    );
  });
  it("extracts Chat trailers in every mode and discards incomplete or failed streams", async () => {
    for (const mode of ["atomic", "metadata-only", "progressive"] as const) {
      const result = await read(rows, { mode, extractUsage: true });
      expect(result.telemetry.attributes).toMatchObject({
        [input]: 7,
        [output]: 3,
        [total]: 10,
      });
    }
    expect(
      (
        await read([{ ...delta("x"), usage: { prompt_tokens: 4 } }, stop()], {
          extractUsage: true,
        })
      ).telemetry.attributes[input],
    ).toBeUndefined();
    for (const mode of ["atomic", "metadata-only"] as const)
      expect(
        (await read([...rows, stop()], { mode, extractUsage: true })).telemetry
          .attributes[input],
      ).toBeUndefined();
  });
  it("updates Anthropic cumulative values independently without inferring totals", async () => {
    const values = [
      {
        type: "message_start",
        message: { content: [], usage: { input_tokens: 5, output_tokens: 1 } },
      },
      { type: "message_delta", usage: { output_tokens: 3 } },
      { type: "message_delta", usage: { output_tokens: 6, input_tokens: -1 } },
      end,
    ];
    for (const mode of ["metadata-only", "atomic"] as const) {
      const result = await read(
        values,
        { mode, extractUsage: true },
        anthropic,
      );
      expect(result.telemetry.attributes).toMatchObject({
        [input]: 5,
        [output]: 6,
      });
      expect(result.telemetry.attributes[total]).toBeUndefined();
    }
    expect(
      (await read(values.slice(0, -1), { extractUsage: true }, anthropic))
        .telemetry.attributes[input],
    ).toBeUndefined();
  });
  it("reads only completed Responses usage and no model or identifier", async () => {
    const sdk = createTelemetryRedactor({ adapter: "openai-responses" });
    const response = { id: "example", model: "private_model", output: [] };
    const values = [
      {
        type: "response.created",
        response: { ...response, status: "in_progress" },
      },
      {
        type: "response.completed",
        response: {
          ...response,
          status: "completed",
          usage: { input_tokens: 1, output_tokens: 4, total_tokens: 5 },
        },
      },
    ];
    const result = await read(
      values,
      progressiveStreamOptions({ extractUsage: true }),
      sdk,
    );
    expect(result.telemetry.attributes).toMatchObject({
      [input]: 1,
      [output]: 4,
      [total]: 5,
    });
    expect(JSON.stringify(result)).not.toContain("private_model");
    expect(
      (
        await read(
          [
            values[0],
            { type: "response.failed", response: values[1]?.response },
          ],
          { extractUsage: true },
          sdk,
        )
      ).telemetry.attributes[input],
    ).toBeUndefined();
  });
  it("skips unsafe counters, inherited values, getters and opaque metadata", async () => {
    const get = vi.fn(() => 42);
    for (const usage of [
      Object.defineProperty(
        { completion_tokens: 1.2, total_tokens: 2 ** 53 },
        "prompt_tokens",
        { get },
      ),
      Object.create({ prompt_tokens: 1 }),
      new Proxy(
        {},
        {
          getOwnPropertyDescriptor() {
            throw Error("private");
          },
        },
      ),
    ]) {
      const result = await read([{ choices: [], usage }], {
        extractUsage: true,
      });
      expect(result.type).toBe("complete");
      for (const key of [input, output, total])
        expect(result.telemetry.attributes[key]).toBeUndefined();
    }
    expect(get).not.toHaveBeenCalled();
  });
  it("records separate peaks, callback snapshots and numeric span attributes", async () => {
    const onReport = vi.fn();
    const sdk = createTelemetryRedactor({
      adapter: "openai-compatible",
      onReport,
    });
    const values = [
      delta("abc", 1),
      args("{}", 0),
      stop(0, "tool_calls"),
      stop(1),
    ];
    for (const options of [
      { mode: "atomic", streamDiagnostics: true } as const,
      progressiveStreamOptions({ streamDiagnostics: true }),
    ]) {
      const result = await read(values, options, sdk);
      const metrics = result.report.timings?.stream;
      expect(metrics).toMatchObject({
        peakActiveParts: 2,
        peakRetainedLength: 5,
        peakPendingOutputLength: options.mode === "atomic" ? 5 : 3,
        completedParts: 2,
      });
      expect(metrics?.firstOutputReadyMs).toBeGreaterThanOrEqual(0);
      expect(metrics?.toolProcessingMs).toBeGreaterThanOrEqual(0);
      expect(metrics?.providerWaitMs).toBeGreaterThanOrEqual(0);
      expect(onReport.mock.calls.at(-1)?.[0].timings.stream).toEqual(metrics);
      expect(
        result.telemetry.attributes["genai_redactor.stream.completed_parts"],
      ).toBe(2);
    }
  });
  it("keeps partial diagnostics without inventing output latency", async () => {
    const result = await read([delta("hidden")], {
      mode: "atomic",
      streamDiagnostics: true,
    });
    expect(result.type).toBe("error");
    expect(result.report.timings?.stream).toMatchObject({
      completedParts: 0,
      peakRetainedLength: 6,
    });
    expect(
      result.telemetry.attributes[
        "genai_redactor.stream.first_output_ready_ms"
      ],
    ).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("hidden");
    const partial = await read(
      [delta("first"), stop(), stop()],
      progressiveStreamOptions({ streamDiagnostics: true }),
    );
    expect(partial).toMatchObject({
      type: "error",
      delivery: "partial",
      report: { timings: { stream: { completedParts: 1 } } },
    });
  });
});

it("separates provider waits from tool finalization and pauses at the first ready batch", async () => {
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  try {
    async function* feed() {
      now += 10;
      yield args("{}");
      now += 5;
      yield stop(0, "tool_calls");
      now += 7;
    }
    const events = chat.stream(
      feed(),
      progressiveStreamOptions({ streamDiagnostics: true }),
    );
    expect((await events.next()).value).toMatchObject({ type: "part-start" });
    now += 100;
    const terminal = (await drain(events)).at(-1);
    expect(terminal).toMatchObject({
      type: "complete",
      report: {
        timings: {
          stream: {
            firstOutputReadyMs: 15,
            providerWaitMs: 22,
            toolProcessingMs: 0,
            completedParts: 1,
          },
        },
      },
    });
  } finally {
    clock.mockRestore();
  }
});
