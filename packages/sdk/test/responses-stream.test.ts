import { describe, it, expect, vi } from "vitest";
import {
  createTelemetryRedactor,
  collectTelemetryStream,
  completedTelemetryParts,
  progressiveStreamOptions,
  type TelemetryStreamOptions,
} from "../src/index.js";

const sdk = createTelemetryRedactor({ adapter: "openai-responses" });
const atomic = { mode: "atomic" } as const;
const progressive = progressiveStreamOptions();
const address = "sample@example.invalid";
const text = "👋 " + address;
const json = '{"x":"' + address + '","n":9007199254740993}';
const part = (text: string) => ({ type: "output_text", text, annotations: [] });
const message = (content: unknown[]) => ({
  type: "message",
  id: "msg",
  role: "assistant",
  content,
});
const tool = (args: string) => ({
  type: "function_call",
  name: "lookup",
  id: "fn",
  call_id: "call",
  arguments: args,
});
const created = {
  type: "response.created",
  response: { id: "resp", status: "in_progress", output: [] },
};
const complete = (output: unknown[]) => ({
  type: "response.completed",
  response: { id: "resp", status: "completed", output },
});
const m = { item_id: "msg", output_index: 0, content_index: 0 };
const f = { item_id: "fn", output_index: 1 };
const add = {
  type: "response.output_item.added",
  output_index: 0,
  item: message([]),
};
const start = { type: "response.content_part.added", ...m, part: part("") };
const delta = (delta: string) => ({
  type: "response.output_text.delta",
  ...m,
  delta,
  logprobs: [],
});
const arg = (delta: string) => ({
  type: "response.function_call_arguments.delta",
  ...f,
  delta,
});
const endText = { type: "response.output_text.done", ...m, text };
const endPart = { type: "response.content_part.done", ...m, part: part(text) };
const endItem = {
  type: "response.output_item.done",
  output_index: 0,
  item: message([part(text)]),
};
const addTool = {
  type: "response.output_item.added",
  output_index: 1,
  item: tool(""),
};
const endArgs = {
  type: "response.function_call_arguments.done",
  ...f,
  arguments: json,
};
const endTool = {
  type: "response.output_item.done",
  output_index: 1,
  item: tool(json),
};
const last = complete([endItem.item]);
const simple = [
  created,
  add,
  start,
  delta(text),
  endText,
  endPart,
  endItem,
  last,
];
const mixed = [
  created,
  { type: "response.in_progress", response: created.response },
  add,
  start,
  addTool,
  delta(text.slice(0, 1)),
  arg(json.slice(0, 12)),
  delta(text.slice(1, 12)),
  arg(json.slice(12)),
  endArgs,
  endTool,
  delta(text.slice(12)),
  endText,
  endPart,
  endItem,
  complete([endItem.item, endTool.item]),
];
async function* source(values: unknown[]) {
  yield* values;
}
async function drain<T>(input: AsyncIterable<T>) {
  const result: T[] = [];
  for await (const event of input) result.push(event);
  return result;
}
const run = (values: unknown[], options: TelemetryStreamOptions = atomic) =>
  drain(sdk.stream(source(values), options));
describe("Responses streams", () => {
  it("matches both delivery modes across interleaved split text and lossless JSON", async () => {
    const events = mixed.map((e, sequence_number) => ({
      ...e,
      sequence_number,
    }));
    const expected = [
      { kind: "text", index: 0, content: "👋 [REDACTED:email]" },
      {
        kind: "tool_arguments",
        index: 1,
        toolIndex: 1,
        content: json.replace(address, "[REDACTED:email]"),
      },
    ];
    for (const mode of [
      atomic,
      progressive,
      progressiveStreamOptions({ incrementalToolArguments: false }),
    ]) {
      const result = await collectTelemetryStream(
        sdk.stream(source(events), mode),
      );
      expect(result).toMatchObject({
        type: "complete",
        report: { totalRedactions: 2 },
      });
      if (result.type !== "complete") throw Error("Expected completion");
      expect(result.parts).toEqual(
        mode === atomic ? expected : expected.toReversed(),
      );
      expect(JSON.stringify(result)).not.toContain(address);
    }
  });
  it("redacts every text split once and keeps metadata-only as default", async () => {
    for (let i = 0; i <= text.length; i++) {
      const events = [
        created,
        add,
        start,
        delta(text.slice(0, i)),
        delta(text.slice(i)),
        endText,
        endPart,
        endItem,
        last,
      ];
      expect(
        await collectTelemetryStream(sdk.stream(source(events), atomic)),
      ).toMatchObject({
        type: "complete",
        parts: [{ content: "👋 [REDACTED:email]" }],
        report: { totalRedactions: 1 },
      });
    }
    expect(await run(mixed, {})).toMatchObject([
      {
        type: "complete",
        report: { warnings: [{ code: "streaming_content_omitted" }] },
      },
    ]);
    expect(await run([created, complete([])])).toMatchObject([
      { type: "complete" },
    ]);
  });
  it("rejects bad order, missing closures, unknown extensions and mismatched snapshots atomically", async () => {
    const invalid: unknown[][] = [
      ...simple.map((_, i) => simple.filter((_, j) => i !== j)),
      ...simple
        .map((e, i) => [...simple.slice(0, i), e, ...simple.slice(i)])
        .filter((_, i) => i !== 3),
      [...simple, created],
      [created, { type: "response.failed" }],
      [created, { type: "response.incomplete" }],
      simple.map((e, i) => ({ ...e, sequence_number: i + (i === 4 ? 1 : 0) })),
      simple.map((e) =>
        e === last
          ? { ...last, response: { ...last.response, id: "other" } }
          : e,
      ),
      simple.map((e) =>
        e === endText ? { ...endText, text: "X" + text.slice(1) } : e,
      ),
      simple.map((e) =>
        e === endPart ? { ...endPart, part: part("different") } : e,
      ),
      simple.map((e) =>
        e === endItem ? { ...endItem, item: message([part("different")]) } : e,
      ),
      [...simple.slice(0, -1), complete([message([part("different")])])],
      ...[
        { item_id: "other" },
        { content_index: 1 },
        { output_index: 1 },
        { logprobs: [{}] },
        { extra: address },
        { type: "response.refusal.delta" },
      ].map((change) => [
        created,
        add,
        start,
        { ...delta(text), ...change },
        ...simple.slice(4),
      ]),
      mixed.map((e) => (e === endArgs ? { ...endArgs, arguments: "{}" } : e)),
      mixed.map((e) =>
        e === endTool
          ? { ...endTool, item: { ...endTool.item, call_id: "other" } }
          : e,
      ),
      mixed.map((e) =>
        e === endTool
          ? { ...endTool, item: { ...endTool.item, name: "other" } }
          : e,
      ),
    ];
    for (const events of invalid) {
      const output = await run(events);
      expect(output).toMatchObject([
        {
          type: "error",
          delivery: "none",
          error: { code: "unsupported_provider_shape" },
        },
      ]);
      expect(JSON.stringify(output)).not.toContain(address);
    }
  });
  it("never invokes accessors or pulls past failure", async () => {
    const get = vi.fn(() => address),
      closed = vi.fn(),
      after = vi.fn();
    async function* input() {
      try {
        yield created;
        yield add;
        yield start;
        yield Object.defineProperty(delta(""), "delta", {
          get,
          enumerable: true,
        });
        after();
      } finally {
        closed();
      }
    }
    expect(await drain(sdk.stream(input(), atomic))).toMatchObject([
      { type: "error", delivery: "none" },
    ]);
    expect(get).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledOnce();
  });
  it("delivers at item closure and preserves partial delivery on terminal mismatch", async () => {
    const read = vi.fn();
    async function* input() {
      yield* simple.slice(0, -1);
      read();
      yield complete([]);
    }
    const consumer = completedTelemetryParts(sdk.stream(input(), progressive));
    expect(await consumer.next()).toMatchObject({
      value: { type: "part", part: { content: "👋 [REDACTED:email]" } },
    });
    expect(read).not.toHaveBeenCalled();
    expect(await consumer.next()).toMatchObject({
      value: { type: "error", delivery: "partial" },
    });
    expect(read).toHaveBeenCalledOnce();
  });
  it("enforces active, retained and pending limits and rejects malformed tool input", async () => {
    for (const options of [
      progressiveStreamOptions({ maxActiveParts: 1 }),
      progressiveStreamOptions({ maxPendingOutputLength: 1 }),
    ]) {
      expect(await run(mixed, options)).toMatchObject([
        {
          type: "error",
          delivery: "none",
          error: { code: "max_stream_buffer_length_exceeded" },
        },
      ]);
    }
    const limited = createTelemetryRedactor({
      adapter: "openai-responses",
      redaction: { limits: { maxStreamBufferLength: text.length - 1 } },
    });
    for (const options of [atomic, progressive])
      expect(
        await drain(limited.stream(source(simple), options)),
      ).toMatchObject([
        { type: "error", error: { code: "max_stream_buffer_length_exceeded" } },
      ]);
    const bad = tool("{");
    const events = [
      ...simple.slice(0, -1),
      addTool,
      arg("{"),
      { ...endArgs, arguments: "{" },
      { ...endTool, item: bad },
      complete([endItem.item, bad]),
    ];
    expect(await run(events)).toMatchObject([
      {
        type: "error",
        delivery: "none",
        error: { code: "malformed_tool_arguments" },
      },
    ]);
    expect((await run(events, progressive)).at(-1)).toMatchObject({
      type: "error",
      delivery: "partial",
      error: { code: "malformed_tool_arguments" },
    });
  });
  it("applies output and tool policies with the same budget and no provider metadata", async () => {
    const scoped = createTelemetryRedactor({
      adapter: "openai-responses",
      redaction: {
        policyVersion: 1,
        scopes: { output: { action: "omit" } },
        fieldRules: [{ path: ["x"], action: "omit" }],
      },
    });
    for (const mode of [atomic, progressive]) {
      const result = await collectTelemetryStream(
        scoped.stream(source(mixed), mode),
      );
      expect(result).toMatchObject({
        type: "complete",
        parts: [{ kind: "tool_arguments", content: '{"n":9007199254740993}' }],
      });
      expect(JSON.stringify(result)).not.toContain("lookup");
    }
  });
  it("closes on abort between items and keeps provider values out of callbacks", async () => {
    const controller = new AbortController(),
      closed = vi.fn(),
      onReport = vi.fn();
    const redactor = createTelemetryRedactor({
      adapter: "openai-responses",
      onReport,
    });
    async function* input() {
      try {
        yield* mixed;
      } finally {
        closed();
      }
    }
    const events = redactor.stream(
      input(),
      progressiveStreamOptions({ signal: controller.signal }),
    );
    const first = await events.next();
    expect(first.value).toMatchObject({ type: "part-start" });
    controller.abort();
    expect(await drain(events)).toMatchObject([
      { type: "error", delivery: "none", error: { code: "redaction_aborted" } },
    ]);
    expect(closed).toHaveBeenCalledOnce();
    expect(onReport).toHaveBeenCalledOnce();
    const report = JSON.stringify(onReport.mock.calls);
    for (const value of [address, "lookup", "9007199254740993"])
      expect(report).not.toContain(value);
  });
  it("reuses capacity on closure without resetting cumulative limits", async () => {
    const values = [
      ...simple.slice(0, -1),
      addTool,
      arg(json),
      endArgs,
      endTool,
      complete([endItem.item, endTool.item]),
    ];
    const bounded = (maxTotalStringLength: number) =>
      createTelemetryRedactor({
        adapter: "openai-responses",
        redaction: {
          limits: { maxStreamBufferLength: json.length, maxTotalStringLength },
        },
      });
    expect(
      await collectTelemetryStream(
        bounded(512).stream(source(values), progressive),
      ),
    ).toMatchObject({ type: "complete", report: { totalRedactions: 2 } });
    expect(
      await collectTelemetryStream(bounded(512).stream(source(values), atomic)),
    ).toMatchObject({
      type: "error",
      delivery: "none",
      error: { code: "max_stream_buffer_length_exceeded" },
    });
    expect(
      await collectTelemetryStream(
        bounded(text.length + json.length - 1).stream(
          source(values),
          progressive,
        ),
      ),
    ).toMatchObject({
      type: "error",
      delivery: "partial",
      error: { code: "max_total_string_length_exceeded" },
    });
  });
});
