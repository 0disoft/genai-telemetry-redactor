import type { SafeRedactionErrorCode } from "../../core/src/index.js";
import type { TelemetryStreamPart } from "./types.js";

export class StreamFailure extends Error {
  constructor(
    readonly code: SafeRedactionErrorCode = "unsupported_provider_shape",
  ) {
    super(code);
  }
}
export function requireShape(condition: unknown): asserts condition {
  if (!condition) throw new StreamFailure();
}

type RecordValue = Record<string, unknown>;
// Snapshot only plain data fields. Unknown keys, getters and provider
// identifiers must never become report paths or stream output.
export function record(value: unknown, allowed: string[]): RecordValue {
  requireShape(value && typeof value === "object" && !Array.isArray(value));
  const proto = Object.getPrototypeOf(value);
  requireShape(proto === null || proto === Object.prototype);
  const result: RecordValue = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    requireShape(typeof key === "string" && allowed.includes(key));
    const d = Object.getOwnPropertyDescriptor(value, key);
    requireShape(d?.enumerable && "value" in d);
    result[key] = d.value;
  }
  return result;
}
export function array(value: unknown, limit: number) {
  requireShape(Array.isArray(value));
  const length = value.length;
  if (length > limit) throw new StreamFailure("max_array_length_exceeded");
  requireShape(Reflect.ownKeys(value).length === length + 1);
  const result: unknown[] = [];
  for (let i = 0; i < length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, i);
    requireShape(d?.enumerable && "value" in d);
    result.push(d.value);
  }
  return result;
}
export function indexOf(value: unknown, limit: number) {
  requireShape(
    typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= 0 &&
      value < limit,
  );
  return value;
}
export type Seal = (part: TelemetryStreamPart) => void;
export type Append = (part: TelemetryStreamPart, fragment: string) => void;
export function chatEvents(
  limit: number,
  rolling: boolean,
  append: Append,
  charge: () => void,
  seal?: Seal,
  onClosed?: Seal,
) {
  const choices = new Map<
    number,
    {
      text: TelemetryStreamPart;
      tools: Map<number, TelemetryStreamPart>;
    }
  >();
  const finished = new Set<number>();
  let usageSeen = false;
  let streamId: string | undefined;
  return {
    push(raw: unknown) {
      const event = record(raw, [
        "id",
        "object",
        "created",
        "model",
        "choices",
        "usage",
        "system_fingerprint",
        "service_tier",
      ]);
      requireShape(
        !usageSeen &&
          (event.object === undefined ||
            event.object === "chat.completion.chunk"),
      );
      if (event.id !== undefined) {
        requireShape(
          typeof event.id === "string" &&
            event.id.length <= 256 &&
            (streamId === undefined || event.id === streamId),
        );
        streamId = event.id;
      }
      const batch = array(event.choices, limit);
      if (!batch.length) {
        requireShape(
          event.usage &&
            finished.size > 0 &&
            (seal ? choices.size === 0 : choices.size === finished.size),
        );
        usageSeen = true;
        return;
      }
      const seen = new Set<number>();
      for (const value of batch) {
        charge();
        const choice = record(value, [
          "index",
          "delta",
          "finish_reason",
          "logprobs",
        ]);
        const index = indexOf(choice.index, limit);
        requireShape(
          !seen.has(index) &&
            !finished.has(index) &&
            (!rolling || index === 0) &&
            choice.logprobs == null,
        );
        seen.add(index);
        let state = choices.get(index);
        if (!state) {
          state = {
            text: { kind: "text", index, content: "" },
            tools: new Map(),
          };
          choices.set(index, state);
        }

        const delta = record(choice.delta, [
          "role",
          "content",
          "tool_calls",
          "refusal",
        ]);
        requireShape(
          (delta.role === undefined || delta.role === "assistant") &&
            delta.refusal == null,
        );
        if (delta.content != null) {
          requireShape(typeof delta.content === "string");
          append(state.text, delta.content);
        }
        if (delta.tool_calls != null) {
          requireShape(!rolling);
          const tools = new Set<number>();
          for (const entry of array(delta.tool_calls, limit)) {
            charge();
            const tool = record(entry, ["index", "id", "type", "function"]);
            const toolIndex = indexOf(tool.index, limit);
            requireShape(
              !tools.has(toolIndex) &&
                (tool.type == null || tool.type === "function"),
            );
            tools.add(toolIndex);
            const fn = record(tool.function, ["name", "arguments"]);
            let target = state.tools.get(toolIndex);
            if (!target) {
              target = {
                kind: "tool_arguments",
                index,
                toolIndex,
                content: "",
              };
              state.tools.set(toolIndex, target);
            } else requireShape(tool.id == null && fn.name == null);
            requireShape(typeof fn.arguments === "string");
            append(target, fn.arguments);
          }
        }
        if (choice.finish_reason != null) {
          requireShape(
            choice.finish_reason === (state.tools.size ? "tool_calls" : "stop"),
          );
          finished.add(index);
          if (onClosed) {
            onClosed(state.text);
            for (const tool of state.tools.values()) onClosed(tool);
          }
          if (seal) {
            seal(state.text);
            for (const tool of state.tools.values()) seal(tool);
            choices.delete(index);
          }
        }
      }
    },
    finish() {
      requireShape(
        finished.size > 0 &&
          (seal ? choices.size === 0 : choices.size === finished.size),
      );
      const parts: TelemetryStreamPart[] = [];
      for (const state of choices.values()) {
        if (state.text.content.length) parts.push(state.text);
        for (const tool of state.tools.values()) parts.push(tool);
      }
      return parts;
    },
  };
}

export function anthropicEvents(
  limit: number,
  append: Append,
  seal?: Seal,
  onClosed?: Seal,
) {
  let phase: "initial" | "blocks" | "closing" | "done" = "initial";
  const blocks = new Map<number, TelemetryStreamPart>();
  const closed = new Set<number>();
  const hasDelta = new Set<number>();
  return {
    push(raw: unknown) {
      const event = record(raw, [
        "type",
        "message",
        "index",
        "delta",
        "content_block",
        "usage",
      ]);
      requireShape(phase !== "done");
      const fields =
        event.type === "message_start"
          ? ["message"]
          : event.type === "message_delta"
            ? ["delta", "usage"]
            : event.type === "content_block_start"
              ? ["index", "content_block"]
              : event.type === "content_block_delta"
                ? ["index", "delta"]
                : event.type === "content_block_stop"
                  ? ["index"]
                  : [];
      requireShape(
        Object.keys(event).every(
          (key) => key === "type" || fields.includes(key),
        ),
      );
      if (event.type === "ping") return;
      if (event.type === "message_start") {
        requireShape(phase === "initial");
        if (event.message !== undefined) {
          const message = record(event.message, [
            "id",
            "type",
            "role",
            "content",
            "model",
            "stop_reason",
            "stop_sequence",
            "usage",
            "container",
          ]);
          requireShape(array(message.content, limit).length === 0);
        }
        phase = "blocks";
        return;
      }
      requireShape(phase !== "initial");
      if (event.type === "message_stop" || event.type === "message_delta") {
        requireShape(seal ? blocks.size === 0 : blocks.size === closed.size);
        if (event.type === "message_delta" && event.delta !== undefined) {
          const delta = record(event.delta, [
            "stop_reason",
            "stop_sequence",
            "container",
          ]);
          requireShape(
            delta.stop_reason == null ||
              delta.stop_reason === "end_turn" ||
              delta.stop_reason === "tool_use" ||
              delta.stop_reason === "stop_sequence",
          );
        }
        phase = event.type === "message_stop" ? "done" : "closing";
        return;
      }
      requireShape(phase === "blocks");
      const index = indexOf(event.index, limit);
      if (event.type === "content_block_start") {
        requireShape(!blocks.has(index) && !closed.has(index));
        const block = record(event.content_block, [
          "type",
          "text",
          "id",
          "name",
          "input",
        ]);
        let part: TelemetryStreamPart;
        if (block.type === "text") {
          requireShape(
            typeof block.text === "string" && block.input === undefined,
          );
          part = { kind: "text", index, content: "" };
          append(part, block.text);
        } else {
          requireShape(block.type === "tool_use" && block.text === undefined);
          record(block.input, []);
          part = {
            kind: "tool_arguments",
            index,
            toolIndex: index,
            content: "",
          };
        }
        if ((seal || onClosed) && part.kind === "tool_arguments")
          append(part, "");
        blocks.set(index, part);
        return;
      }
      const part = blocks.get(index);
      requireShape(part && !closed.has(index));
      if (event.type === "content_block_stop") {
        closed.add(index);
        if (part.kind === "tool_arguments" && !hasDelta.has(index))
          append(part, "{}");
        hasDelta.delete(index);
        onClosed?.(part);
        if (seal) {
          seal(part);
          blocks.delete(index);
        }
        return;
      }
      requireShape(event.type === "content_block_delta");
      const text = part.kind === "text";
      const delta = record(event.delta, [
        "type",
        text ? "text" : "partial_json",
      ]);
      const fragment = text ? delta.text : delta.partial_json;
      requireShape(
        delta.type === (text ? "text_delta" : "input_json_delta") &&
          typeof fragment === "string",
      );
      hasDelta.add(index);
      append(part, fragment);
    },
    finish() {
      requireShape(phase === "done");
      return seal ? [] : [...blocks.values()];
    },
  };
}
