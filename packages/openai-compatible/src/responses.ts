import type { Redacted } from "../../core/src/types.js";
import {
  DEFAULT_MAX_ARRAY_LENGTH,
  type ExecutionBudget,
} from "../../core/src/execution-budget.js";
import type { ContentScope, RedactionResult } from "../../core/src/index.js";
import { OMITTED } from "../../core/src/redact-json-like.js";
import { stepSuccess, type StepResult } from "../../core/src/report.js";
import type { ShapePreservingOptions } from "../../core/src/redaction-profile.js";
import type { OpenAICompatibleOptions } from "./types.js";
import {
  type AdapterState,
  createAdapterState,
  finishPayload,
  redactStringValue,
  redactValue,
  redactStructuredMetadata,
  redactToolArgumentsValue,
  unsupportedShape,
} from "./adapter-common.js";
import { createFailure } from "../../core/src/adapter-result.js";

type PlainOptions = ShapePreservingOptions & { redactToolNames?: boolean };
type Item = Record<string, unknown>;

export function redactOpenAIResponsesRequest<T>(
  input: T,
  options?: PlainOptions,
): Promise<RedactionResult<Redacted<T>>>;
export function redactOpenAIResponsesRequest(
  input: unknown,
  options?: OpenAICompatibleOptions,
): Promise<RedactionResult<unknown>>;
export function redactOpenAIResponsesRequest(
  input: unknown,
  options: OpenAICompatibleOptions = {},
) {
  return redactOpenAIResponsesRequestWithBudget(input, options);
}

export function redactOpenAIResponsesResponse<T>(
  input: T,
  options?: PlainOptions,
): Promise<RedactionResult<Redacted<T>>>;
export function redactOpenAIResponsesResponse(
  input: unknown,
  options?: OpenAICompatibleOptions,
): Promise<RedactionResult<unknown>>;
export function redactOpenAIResponsesResponse(
  input: unknown,
  options: OpenAICompatibleOptions = {},
) {
  return redactOpenAIResponsesResponseWithBudget(input, options);
}

export function redactOpenAIResponsesRequestWithBudget(
  input: unknown,
  options: OpenAICompatibleOptions,
  budget?: ExecutionBudget,
) {
  return processEnvelope(input, options, budget, "input");
}
export function redactOpenAIResponsesResponseWithBudget(
  input: unknown,
  options: OpenAICompatibleOptions,
  budget?: ExecutionBudget,
) {
  return processEnvelope(input, options, budget, "output");
}

// Snapshot data descriptors once. Never spread untrusted items, invoke
// accessors or interpolate a provider key into a warning.
function snapshot(value: unknown, keys: readonly string[]): Item | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return;
  const out: Item = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !keys.includes(key)) return;
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc?.enumerable || !("value" in desc)) return;
    if (desc.value !== undefined) out[key] = desc.value;
  }
  return out;
}

function list(
  value: unknown,
  state: AdapterState,
  path: string,
): StepResult<unknown[]> {
  if (!Array.isArray(value)) return unsupportedShape(state, path);
  const length = value.length;
  if (
    length >
    (state.redaction.limits?.maxArrayLength ?? DEFAULT_MAX_ARRAY_LENGTH)
  ) {
    state.warnings.push({ code: "max_array_length_exceeded", path });
    return createFailure(
      state,
      "max_array_length_exceeded",
      "Provider array exceeds the configured length.",
    );
  }
  if (Reflect.ownKeys(value).length !== length + 1)
    return unsupportedShape(state, path);
  const values: unknown[] = [];
  for (let i = 0; i < length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, i);
    if (!d?.enumerable || !("value" in d)) return unsupportedShape(state, path);
    values.push(d.value);
  }
  return stepSuccess(values);
}

const common = [
  "model",
  "instructions",
  "temperature",
  "top_p",
  "max_output_tokens",
  "store",
  "parallel_tool_calls",
  "previous_response_id",
];
const requestKeys = [...common, "input", "stream"];
const responseKeys = [
  ...common,
  "id",
  "object",
  "created_at",
  "status",
  "output",
  "output_text",
  "usage",
];
const statuses = new Set([
  "completed",
  "in_progress",
  "incomplete",
  "failed",
  "cancelled",
  "queued",
]);
function validMetadata(data: Item) {
  return (
    ["model", "id"].every(
      (k) => data[k] === undefined || typeof data[k] === "string",
    ) &&
    (data.previous_response_id == null ||
      typeof data.previous_response_id === "string") &&
    (data.object === undefined || data.object === "response") &&
    (data.status === undefined ||
      (typeof data.status === "string" && statuses.has(data.status))) &&
    ["store", "stream", "parallel_tool_calls"].every(
      (k) => data[k] === undefined || typeof data[k] === "boolean",
    ) &&
    ["temperature", "top_p"].every(
      (k) => data[k] == null || Number.isFinite(data[k]),
    ) &&
    ["created_at", "max_output_tokens"].every(
      (k) => data[k] == null || Number.isSafeInteger(data[k]),
    )
  );
}

async function processEnvelope(
  input: unknown,
  options: OpenAICompatibleOptions,
  budget: ExecutionBudget | undefined,
  side: "input" | "output",
): Promise<RedactionResult<unknown>> {
  const init = createAdapterState(options, budget);
  if (!init.ok) return init.failure;
  const state = init.value;
  try {
    const data = snapshot(input, side === "input" ? requestKeys : responseKeys);
    if (!data || !validMetadata(data)) return unsupportedShape(state);
    for (const key of ["instructions", "output_text"] as const) {
      if (
        data[key] === undefined ||
        (key === "instructions" && data[key] === null)
      )
        continue;
      if (typeof data[key] !== "string")
        return unsupportedShape(state, "$." + key);
      const text = await redactStringValue(
        data[key],
        state,
        key === "instructions" ? "system" : "output",
      );
      if (!text.ok) return text;
      if (text.value === OMITTED) delete data[key];
      else data[key] = text.value;
    }
    if (side === "input" && typeof data.input === "string") {
      const text = await redactStringValue(data.input, state, "input");
      if (!text.ok) return text;
      if (text.value === OMITTED) delete data.input;
      else data.input = text.value;
    } else {
      const items = list(data[side], state, "$." + side);
      if (!items.ok) return items;
      for (const [index, item] of items.value.entries()) {
        const result = await redactItem(
          item,
          state,
          side,
          "$." + side + "[" + index + "]",
        );
        if (!result.ok) return result;
        items.value[index] = result.value;
      }
      data[side] = items.value.filter((value) => value !== OMITTED);
    }
    if (data.usage != null) {
      const usage = await redactStructuredMetadata(
        data.usage,
        state,
        "$.usage",
      );
      if (!usage.ok) return usage;
      data.usage = usage.value;
    }
    return finishPayload(data, state, "Responses redaction did not complete.");
  } catch {
    return unsupportedShape(state);
  }
}

const message = ["type", "id", "status", "role", "content"];
const call = ["type", "id", "status", "call_id", "name", "arguments"];
const resultKeys = ["type", "id", "status", "call_id", "output"];
const itemKeys = [...new Set([...message, ...call, ...resultKeys])];
async function redactItem(
  value: unknown,
  state: AdapterState,
  side: "input" | "output",
  path: string,
): Promise<StepResult<Item | typeof OMITTED>> {
  const item = snapshot(value, itemKeys);
  if (!item || !validMetadata(item)) return unsupportedShape(state, path);
  const keys =
    item.type === "function_call"
      ? call
      : item.type === "function_call_output"
        ? resultKeys
        : message;
  if (Object.keys(item).some((k) => !keys.includes(k)))
    return unsupportedShape(state, path);
  if (item.type !== "function_call" && item.type !== "function_call_output") {
    if (
      item.type !== "message" &&
      !(side === "input" && item.type === undefined)
    )
      return unsupportedShape(state, path);
    const role = item.role;
    if (
      role !== "assistant" &&
      (side === "output" ||
        (role !== "user" && role !== "system" && role !== "developer"))
    )
      return unsupportedShape(state, path);
    const scope = role === "system" || role === "developer" ? "system" : side;
    const content = await redactParts(
      item.content,
      state,
      scope,
      path + ".content",
      role === "assistant",
    );
    if (!content.ok) return content;
    if (content.value === OMITTED) return stepSuccess(OMITTED);
    item.content = content.value;
  } else {
    if (typeof item.call_id !== "string") return unsupportedShape(state, path);
    if (item.type === "function_call") {
      if (typeof item.name !== "string" || typeof item.arguments !== "string")
        return unsupportedShape(state, path);
      if (state.redactToolNames) {
        const name = await redactStringValue(item.name, state);
        if (!name.ok) return name;
        item.name = name.value;
      }
      const args = await redactToolArgumentsValue(
        item.arguments,
        state,
        path + ".arguments",
      );
      if (!args.ok) return args;
      if (args.value === OMITTED) return stepSuccess(OMITTED);
      item.arguments = args.value;
    } else {
      if (side !== "input") return unsupportedShape(state, path);
      const result = await redactParts(
        item.output,
        state,
        "tool_result",
        path + ".output",
        false,
      );
      if (!result.ok) return result;
      if (result.value === OMITTED) return stepSuccess(OMITTED);
      item.output = result.value;
    }
  }
  return stepSuccess(item);
}

async function redactParts(
  value: unknown,
  state: AdapterState,
  scope: ContentScope,
  path: string,
  assistant: boolean,
): Promise<StepResult<unknown>> {
  if (typeof value === "string") return redactStringValue(value, state, scope);
  const parts = list(value, state, path);
  if (!parts.ok) return parts;
  for (const [index, raw] of parts.value.entries()) {
    const partPath = path + "[" + index + "]";
    const part = snapshot(raw, [
      "type",
      "text",
      "refusal",
      "annotations",
      "logprobs",
    ]);
    if (!part) return unsupportedShape(state, partPath);
    if (part.type === "refusal" && assistant) {
      if (typeof part.refusal !== "string" || Object.keys(part).length !== 2)
        return unsupportedShape(state, partPath);
    } else {
      if (
        typeof part.text !== "string" ||
        "refusal" in part ||
        !(
          (part.type === "input_text" && scope !== "output") ||
          (part.type === "output_text" && assistant)
        )
      )
        return unsupportedShape(state, partPath);
      for (const key of ["annotations", "logprobs"]) {
        if (!(key in part)) continue;
        const extra = list(part[key], state, partPath + "." + key);
        if (!extra.ok) return extra;
        if (part.type !== "output_text" || extra.value.length)
          return unsupportedShape(state, partPath);
        part[key] = [];
      }
    }
    const result = await redactValue(part, state, scope);
    if (!result.ok) return result;
    const projected = result.value;
    if (
      projected &&
      typeof projected === "object" &&
      (!Object.hasOwn(projected, "type") ||
        !Object.hasOwn(projected, part.type === "refusal" ? "refusal" : "text"))
    ) {
      parts.value[index] = OMITTED;
    } else parts.value[index] = projected;
  }
  return state.redaction.scopes?.[scope]?.action === "omit"
    ? stepSuccess(OMITTED)
    : stepSuccess(parts.value.filter((value) => value !== OMITTED));
}
