import { createHash, type Hash } from "node:crypto";
import {
  array,
  indexOf,
  record,
  requireShape,
  type Append,
  type Seal,
} from "./provider-events.js";
import type { TelemetryStreamPart } from "./types.js";

type Item = {
  id: string;
  call?: { id: string; name: string };
  part: TelemetryStreamPart;
  phase: "added" | "streaming" | "text-done" | "ready" | "closed";
  length: number;
  hash?: Hash;
  digest?: string;
};

function identifier(value: unknown) {
  requireShape(
    typeof value === "string" && value.length > 0 && value.length <= 256,
  );
  return value;
}

function empty(value: unknown, limit: number) {
  requireShape(array(value, limit).length === 0);
}

function textOf(value: unknown, limit: number) {
  const part = record(value, ["type", "text", "annotations", "logprobs"]);
  requireShape(part.type === "output_text" && typeof part.text === "string");
  if (part.annotations !== undefined) empty(part.annotations, limit);
  if (part.logprobs !== undefined) empty(part.logprobs, limit);
  return part.text;
}

// Repeated provider snapshots confirm the deltas. Keep only a digest after
// closure. UTF-16 preserves exact code units even across split surrogate pairs.
function confirm(item: Item, value: unknown) {
  requireShape(
    typeof value === "string" &&
      value.length === item.length &&
      createHash("sha256").update(value, "utf16le").digest("hex") ===
        item.digest,
  );
}

function snapshot(raw: unknown, limit: number, expected?: Item) {
  const data = record(raw, [
    "id",
    "type",
    "status",
    "role",
    "content",
    "arguments",
    "name",
    "call_id",
  ]);
  const id = identifier(data.id);
  requireShape(
    (!expected || id === expected.id) &&
      (data.status === undefined ||
        data.status === (expected ? "completed" : "in_progress")),
  );
  if (data.type === "message") {
    requireShape(
      !expected?.call &&
        data.role === "assistant" &&
        data.arguments === undefined &&
        data.name === undefined &&
        data.call_id === undefined,
    );
    const content = array(data.content, limit);
    requireShape(content.length === (expected ? 1 : 0));
    if (expected) confirm(expected, textOf(content[0], limit));
    return { id };
  }
  requireShape(
    data.type === "function_call" &&
      data.content === undefined &&
      data.role === undefined,
  );
  const call = { id: identifier(data.call_id), name: identifier(data.name) };
  if (expected) {
    requireShape(
      expected.call?.id === call.id && expected.call.name === call.name,
    );
    confirm(expected, data.arguments);
  } else requireShape(data.arguments === "");
  return { id, call };
}

const fields = new Map<string, string[]>([
  ["response.created", ["response"]],
  ["response.in_progress", ["response"]],
  ["response.completed", ["response"]],
  ["response.output_item.added", ["output_index", "item"]],
  ["response.output_item.done", ["output_index", "item"]],
  ...["added", "done"].map((suffix): [string, string[]] => [
    "response.content_part." + suffix,
    ["output_index", "item_id", "content_index", "part"],
  ]),
  [
    "response.output_text.delta",
    [
      "output_index",
      "item_id",
      "content_index",
      "delta",
      "logprobs",
      "obfuscation",
    ],
  ],
  [
    "response.output_text.done",
    ["output_index", "item_id", "content_index", "text", "logprobs"],
  ],
  [
    "response.function_call_arguments.delta",
    ["output_index", "item_id", "delta", "obfuscation"],
  ],
  [
    "response.function_call_arguments.done",
    ["output_index", "item_id", "arguments", "name"],
  ],
]);

export function responsesEvents(
  limit: number,
  append: Append,
  charge: () => void,
  seal?: Seal,
  closed?: Seal,
) {
  const items: Item[] = [];
  const ids = new Set<string>();
  const calls = new Set<string>();
  let responseId: string | undefined;
  let inProgress = false;
  let done = false;
  let numbered: boolean | undefined;
  let sequence = 0;
  return {
    push(raw: unknown) {
      requireShape(!done && raw && typeof raw === "object");
      const type: unknown = Object.getOwnPropertyDescriptor(raw, "type")?.value;
      requireShape(typeof type === "string");
      const keys = fields.get(type);
      requireShape(keys);
      const event = record(raw, ["type", "sequence_number", ...keys]);
      requireShape(event.type === type);
      numbered ??= event.sequence_number !== undefined;
      requireShape(
        numbered
          ? event.sequence_number === sequence++
          : event.sequence_number === undefined,
      );
      if (
        type === "response.created" ||
        type === "response.in_progress" ||
        type === "response.completed"
      ) {
        const response = record(event.response, [
          "id",
          "object",
          "created_at",
          "model",
          "usage",
          "status",
          "output",
          "error",
          "incomplete_details",
        ]);
        const id = identifier(response.id);
        requireShape(
          (response.object === undefined || response.object === "response") &&
            response.error == null &&
            response.incomplete_details == null,
        );
        const output = array(response.output, limit);
        if (type === "response.created") {
          requireShape(
            responseId === undefined &&
              response.status === "in_progress" &&
              !output.length,
          );
          responseId = id;
          return;
        }
        requireShape(id === responseId);
        if (type === "response.in_progress") {
          requireShape(
            !inProgress &&
              !items.length &&
              !output.length &&
              response.status === "in_progress",
          );
          inProgress = true;
          return;
        }
        requireShape(
          response.status === "completed" && output.length === items.length,
        );
        for (const [index, item] of items.entries()) {
          charge();
          requireShape(item.phase === "closed");
          snapshot(output[index], limit, item);
        }
        done = true;
        return;
      }
      requireShape(responseId !== undefined);
      const index = indexOf(event.output_index, limit);
      if (type === "response.output_item.added") {
        requireShape(index === items.length);
        const data = snapshot(event.item, limit);
        requireShape(!ids.has(data.id));
        ids.add(data.id);
        if (data.call) {
          requireShape(!calls.has(data.call.id));
          calls.add(data.call.id);
        }
        const part: TelemetryStreamPart = data.call
          ? { kind: "tool_arguments", index, toolIndex: index, content: "" }
          : { kind: "text", index, content: "" };
        append(part, "");
        items.push({
          ...data,
          part,
          phase: data.call ? "streaming" : "added",
          length: 0,
          hash: createHash("sha256"),
        });
        return;
      }
      const item = items[index];
      requireShape(item && item.phase !== "closed");
      if (type === "response.output_item.done") {
        requireShape(item.phase === "ready");
        snapshot(event.item, limit, item);
        item.phase = "closed";
        closed?.(item.part);
        seal?.(item.part);
        return;
      }
      requireShape(event.item_id === item.id);
      if (item.call) {
        requireShape(
          type === "response.function_call_arguments.delta" ||
            type === "response.function_call_arguments.done",
        );
        requireShape(event.name === undefined || event.name === item.call.name);
      } else {
        requireShape(event.content_index === 0);
        if (event.logprobs !== undefined) empty(event.logprobs, limit);
        if (type === "response.content_part.added") {
          requireShape(
            item.phase === "added" && textOf(event.part, limit) === "",
          );
          item.phase = "streaming";
          return;
        }
        if (type === "response.content_part.done") {
          requireShape(item.phase === "text-done");
          confirm(item, textOf(event.part, limit));
          item.phase = "ready";
          return;
        }
      }
      requireShape(item.phase === "streaming" && item.hash);
      if (
        type === "response.output_text.delta" ||
        type === "response.function_call_arguments.delta"
      ) {
        requireShape(
          typeof event.delta === "string" &&
            (event.obfuscation === undefined ||
              typeof event.obfuscation === "string"),
        );
        append(item.part, event.delta);
        item.length += event.delta.length;
        item.hash.update(event.delta, "utf16le");
        return;
      }
      item.digest = item.hash.digest("hex");
      delete item.hash;
      confirm(item, item.call ? event.arguments : event.text);
      item.phase = item.call ? "ready" : "text-done";
    },
    finish() {
      requireShape(done);
      return seal ? [] : items.map((item) => item.part);
    },
  };
}
