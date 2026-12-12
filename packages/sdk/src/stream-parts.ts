import type { StreamDiagnostics } from "./stream-diagnostics.js";
import { IncrementalToolArguments } from "../../openai-compatible/src/incremental-tool-arguments.js";
import type {
  RedactionOptions,
  RedactionResult,
  RollingTextStreamRedactor,
} from "../../core/src/index.js";
import type { ExecutionBudget } from "../../core/src/execution-budget.js";
import { createRollingStreamWithBudget } from "../../core/src/rolling-stream-redactor.js";
import {
  OMITTED,
  redactJsonLikeWithBudget,
} from "../../core/src/redact-json-like.js";
import {
  LosslessJsonToolArgumentsError,
  redactJsonToolArgumentsString,
} from "../../openai-compatible/src/lossless-json-tool-arguments.js";
import { StreamFailure } from "./provider-events.js";
import type { TelemetryStreamEvent, TelemetryStreamPart } from "./types.js";

type Take = <T>(result: RedactionResult<T>) => T;

function toolFailure(error: unknown): never {
  if (error instanceof StreamFailure) throw error;
  throw new StreamFailure(
    error instanceof LosslessJsonToolArgumentsError
      ? error.code
      : "malformed_tool_arguments",
  );
}

export async function redactCompletePart(
  part: TelemetryStreamPart,
  options: RedactionOptions,
  budget: ExecutionBudget,
  take: Take,
  diagnostics?: StreamDiagnostics,
  parser?: IncrementalToolArguments,
): Promise<TelemetryStreamPart | undefined> {
  let content: unknown;
  if (part.kind === "text") {
    content = take(
      await redactJsonLikeWithBudget(
        part.content,
        options,
        budget,
        "$",
        "output",
      ),
    );
  } else {
    try {
      const finish = () =>
        parser
          ? parser.finish()
          : redactJsonToolArgumentsString(part.content, options, budget);
      content = take(
        await (diagnostics
          ? diagnostics.measure("toolProcessingMs", finish)
          : finish()),
      );
    } catch (error) {
      toolFailure(error);
    }
  }
  if (content === OMITTED) return;
  if (typeof content !== "string") throw new StreamFailure();
  return { ...part, content };
}

type Cursor = {
  stream: RollingTextStreamRedactor;
  sequence: number;
  retained: number;
};

// The parser enqueues fragments and seals in provider order. An absent
// fragment denotes the explicit end of a choice or content block.
type Pending = { part: TelemetryStreamPart; fragment?: string };

export function createProgressiveParts({
  options,
  budget,
  capacity,
  maxActiveParts,
  maxPendingOutputLength,
  incrementalToolArguments,
  take,
  check,
  chat,
  rollText,
  diagnostics,
}: {
  options: RedactionOptions;
  budget: ExecutionBudget;
  capacity: number;
  maxActiveParts: number | undefined;
  maxPendingOutputLength: number | undefined;
  incrementalToolArguments: boolean;
  take: Take;
  check: () => void;
  chat: boolean;
  rollText: boolean;
  diagnostics: StreamDiagnostics | undefined;
}) {
  const cursors = new Map<number, Cursor>();
  const pending: Pending[] = [];
  const active = new Set<TelemetryStreamPart>();
  const parsers = new Map<TelemetryStreamPart, IncrementalToolArguments>();
  let parsingNodes = 0;
  let retained = 0;
  let received = 0;

  function reserve(change: number) {
    retained += change;
    if (retained > capacity)
      throw new StreamFailure("max_stream_buffer_length_exceeded");
    diagnostics?.retained(retained);
  }
  function append(part: TelemetryStreamPart, fragment: string) {
    if (maxActiveParts !== undefined) {
      active.add(part);
      if (active.size > maxActiveParts)
        throw new StreamFailure("max_stream_buffer_length_exceeded");
    }
    received += fragment.length;
    if (received > budget.maxTotalStringLength)
      throw new StreamFailure("max_total_string_length_exceeded");
    if (fragment) pending.push({ part, fragment });
  }
  function seal(part: TelemetryStreamPart) {
    active.delete(part);
    pending.push({ part });
  }

  async function roll(
    index: number,
    fragment: string | undefined,
    enqueue: (event: TelemetryStreamEvent) => void,
  ) {
    let cursor = cursors.get(index);
    if (!cursor) {
      if (fragment === undefined) return;
      cursor = {
        stream: createRollingStreamWithBudget(options, budget, "output"),
        sequence: 0,
        retained: 0,
      };
      cursors.set(index, cursor);
    }
    const chunk = take(
      await (fragment === undefined
        ? cursor.stream.close()
        : cursor.stream.push(fragment)),
    );
    reserve(chunk.retainedCodeUnits - cursor.retained);
    cursor.retained = chunk.retainedCodeUnits;
    const ref = Object.freeze({ kind: "text", index } as const);
    if (chunk.content) {
      if (!cursor.sequence) enqueue({ type: "part-start", part: ref });
      enqueue({
        type: "part-delta",
        part: ref,
        sequence: cursor.sequence++,
        content: chunk.content,
      });
    }
    if (chunk.final) {
      if (cursor.sequence) enqueue({ type: "part-end", part: ref });
      cursors.delete(index);
    }
  }

  function pushJson(part: TelemetryStreamPart, fragment: string) {
    let parser = parsers.get(part);
    if (!parser) {
      parser = new IncrementalToolArguments(options, budget, () => {
        if (++parsingNodes > budget.remainingNodes)
          throw new StreamFailure("max_total_nodes_exceeded");
      });
      parsers.set(part, parser);
    }
    try {
      parser.push(fragment);
    } catch (error) {
      toolFailure(error);
    }
  }

  async function drain() {
    const ready: TelemetryStreamEvent[] = [];
    let queued = 0;
    function enqueue(event: TelemetryStreamEvent) {
      if (event.type === "part-delta") {
        queued += event.content.length;
        if (
          maxPendingOutputLength !== undefined &&
          queued > maxPendingOutputLength
        )
          throw new StreamFailure("max_stream_buffer_length_exceeded");
      }
      diagnostics?.pending(queued);
      ready.push(event);
    }
    for (const { part, fragment } of pending) {
      check();
      if (rollText && part.kind === "text") {
        await roll(part.index, fragment, enqueue);
      } else if (fragment !== undefined) {
        reserve(fragment.length);
        if (incrementalToolArguments && part.kind === "tool_arguments")
          pushJson(part, fragment);
        else part.content += fragment;
      } else {
        if (chat && part.kind === "text" && !part.content) continue;
        const parser = parsers.get(part);
        const result = await redactCompletePart(
          part,
          options,
          budget,
          take,
          diagnostics,
          parser,
        );
        if (parser) {
          parsers.delete(part);
          parsingNodes -= parser.nodes;
        }
        reserve(-(parser?.length ?? part.content.length));
        part.content = "";
        if (!result) continue;
        const { content, ...identity } = result;
        const ref = Object.freeze(identity);
        enqueue({ type: "part-start", part: ref });
        enqueue({ type: "part-delta", part: ref, sequence: 0, content });
        enqueue({ type: "part-end", part: ref });
      }
    }
    // Pending JSON nodes reserve space but are charged only by core traversal.
    if (parsingNodes > budget.remainingNodes)
      throw new StreamFailure("max_total_nodes_exceeded");
    pending.length = 0;
    return ready;
  }
  return { append, seal, drain };
}
