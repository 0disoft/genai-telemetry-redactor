import { supportedOmission } from "./extended-blocks.js";
import type { Redacted } from "../../core/src/types.js";
import {
  cloneRecord,
  invalidRecordPath,
  isOptionalBoolean,
  isOptionalFiniteNumber,
  isOptionalInteger,
  isOptionalString,
  isOptionalStringOrNull,
  isRecord,
  type MutableRecord,
} from "../../core/src/adapter-record.js";
import {
  createFailure,
  failureFromResult,
  success,
} from "../../core/src/adapter-result.js";
import {
  ARRAY_LIMIT_EXCEEDED,
  dataEntries,
} from "../../core/src/data-array.js";
import { ExecutionBudget } from "../../core/src/execution-budget.js";
import {
  OMITTED,
  redactJsonLikeWithBudget,
} from "../../core/src/redact-json-like.js";
import {
  type ContentScope,
  type RedactionOptions,
  type RedactionResult,
  type RedactionWarning,
} from "../../core/src/index.js";
import {
  resolveRedactionOperationOptions,
  type ShapePreservingOptions,
} from "../../core/src/redaction-profile.js";
import {
  createRedactionReportAccumulator,
  stepSuccess,
  type StepResult,
  type RedactionReportAccumulator,
} from "../../core/src/report.js";
import type { AnthropicMessagesOptions } from "./types.js";

type MessageRole = "assistant" | "user";
type ContentBoundary = "request" | "response";

type AdapterState = {
  redaction: RedactionOptions;
  budget: ExecutionBudget;
  omitExtended: boolean;
  redactToolNames: boolean;
  reportAccumulator: RedactionReportAccumulator;
  warnings: RedactionWarning[];
};

const REQUEST_KEYS = new Set([
  "max_tokens",
  "messages",
  "metadata",
  "model",
  "stop_sequences",
  "stream",
  "system",
  "temperature",
  "tool_choice",
  "tools",
  "top_k",
  "top_p",
]);
const RESPONSE_KEYS = new Set([
  "content",
  "id",
  "model",
  "role",
  "stop_reason",
  "stop_sequence",
  "type",
  "usage",
]);
const MESSAGE_KEYS = new Set(["content", "role"]);
const TEXT_BLOCK_KEYS = new Set(["text", "type"]);
const TOOL_USE_BLOCK_KEYS = new Set(["id", "input", "name", "type"]);
const TOOL_RESULT_BLOCK_KEYS = new Set([
  "content",
  "is_error",
  "tool_use_id",
  "type",
]);

export function redactAnthropicMessagesRequest<T>(
  input: T,
  options?: ShapePreservingOptions & {
    redactToolNames?: boolean;
    extendedBlocks?: never;
  },
): Promise<RedactionResult<Redacted<T>>>;
export function redactAnthropicMessagesRequest<T>(
  input: T,
  options?: AnthropicMessagesOptions,
): Promise<RedactionResult<unknown>>;
export async function redactAnthropicMessagesRequest<T>(
  input: T,
  options: AnthropicMessagesOptions = {},
): Promise<RedactionResult<unknown>> {
  return redactAnthropicMessagesRequestWithBudget(input, options);
}

export async function redactAnthropicMessagesRequestWithBudget(
  input: unknown,
  options: AnthropicMessagesOptions,
  budget?: ExecutionBudget,
): Promise<RedactionResult<unknown>> {
  const stateResult = createAdapterState(options, budget);
  if (!stateResult.ok) {
    return stateResult.failure;
  }
  const state = stateResult.value;

  try {
    if (!isRecord(input)) {
      return unsupportedShape(state);
    }

    const keyResult = validateAllowedKeys(input, REQUEST_KEYS, state, "$");
    if (!keyResult.ok) {
      return keyResult;
    }
    if (!validateRequestMetadata(input)) {
      return unsupportedShape(state);
    }
    if (!("messages" in input)) {
      return unsupportedShape(state, "$.messages");
    }

    const cloned: MutableRecord = cloneRecord(input);
    const messages = await redactMessages(cloned.messages, state);
    if (!messages.ok) {
      return messages;
    }
    cloned.messages = messages.value;

    if ("system" in cloned) {
      const system = await redactSystem(cloned.system, state);
      if (!system.ok) {
        return system;
      }
      if (system.value === OMITTED) delete cloned.system;
      else cloned.system = system.value;
    }

    for (const key of [
      "metadata",
      "stop_sequences",
      "tool_choice",
      "tools",
    ] as const) {
      if (!(key in cloned)) {
        continue;
      }
      const structured = await redactStructured(cloned[key], state, `$.${key}`);
      if (!structured.ok) {
        return structured;
      }
      cloned[key] = structured.value;
    }

    return finishPayload(cloned, state);
  } catch (error) {
    if (error === ARRAY_LIMIT_EXCEEDED) {
      const code = "max_array_length_exceeded";
      state.warnings.push({ code });
      return createFailure(
        state,
        code,
        "Provider array exceeded the configured length limit.",
      );
    }
    return unsupportedShape(state);
  }
}

export function redactAnthropicMessagesResponse<T>(
  input: T,
  options?: ShapePreservingOptions & {
    redactToolNames?: boolean;
    extendedBlocks?: never;
  },
): Promise<RedactionResult<Redacted<T>>>;
export function redactAnthropicMessagesResponse<T>(
  input: T,
  options?: AnthropicMessagesOptions,
): Promise<RedactionResult<unknown>>;
export async function redactAnthropicMessagesResponse<T>(
  input: T,
  options: AnthropicMessagesOptions = {},
): Promise<RedactionResult<unknown>> {
  return redactAnthropicMessagesResponseWithBudget(input, options);
}

export async function redactAnthropicMessagesResponseWithBudget(
  input: unknown,
  options: AnthropicMessagesOptions,
  budget?: ExecutionBudget,
): Promise<RedactionResult<unknown>> {
  const stateResult = createAdapterState(options, budget);
  if (!stateResult.ok) {
    return stateResult.failure;
  }
  const state = stateResult.value;

  try {
    if (!isRecord(input)) {
      return unsupportedShape(state);
    }

    const keyResult = validateAllowedKeys(input, RESPONSE_KEYS, state, "$");
    if (!keyResult.ok) {
      return keyResult;
    }
    if (!validateResponseMetadata(input) || !("content" in input)) {
      return unsupportedShape(state);
    }

    const cloned: MutableRecord = cloneRecord(input);
    const content = await redactContentBlocks(
      cloned.content,
      state,
      "$.content",
      "assistant",
      "response",
    );
    if (!content.ok) {
      return content;
    }
    cloned.content = content.value;

    if (typeof cloned.stop_sequence === "string") {
      const stop = await redactString(
        cloned.stop_sequence,
        state,
        "$.stop_sequence",
      );
      if (!stop.ok) return stop;
      cloned.stop_sequence = stop.value;
    }

    if ("usage" in cloned) {
      const usage = await redactStructured(cloned.usage, state, "$.usage");
      if (!usage.ok) {
        return usage;
      }
      cloned.usage = usage.value;
    }

    return finishPayload(cloned, state);
  } catch (error) {
    if (error === ARRAY_LIMIT_EXCEEDED) {
      const code = "max_array_length_exceeded";
      state.warnings.push({ code });
      return createFailure(
        state,
        code,
        "Provider array exceeded the configured length limit.",
      );
    }
    return unsupportedShape(state);
  }
}

async function redactSystem(
  value: unknown,
  state: AdapterState,
): Promise<StepResult<unknown>> {
  if (typeof value === "string") {
    return redactString(value, state, "$.system", "system");
  }
  return redactTextBlocks(value, state, "$.system", "system");
}

async function redactMessages(
  value: unknown,
  state: AdapterState,
): Promise<StepResult<unknown>> {
  if (!Array.isArray(value)) {
    return unsupportedShape(state, "$.messages");
  }

  const messages: unknown[] = [];
  for (const [index, candidate] of dataEntries(
    value,
    state.redaction.limits?.maxArrayLength,
  )) {
    const path = `$.messages[${index}]`;
    if (!isRecord(candidate)) {
      return unsupportedShape(state, path);
    }
    const keyResult = validateAllowedKeys(candidate, MESSAGE_KEYS, state, path);
    if (!keyResult.ok) {
      return keyResult;
    }
    if (
      (candidate.role !== "user" && candidate.role !== "assistant") ||
      !("content" in candidate)
    ) {
      return unsupportedShape(state, path);
    }

    const message = cloneRecord(candidate);
    const content =
      typeof message.content === "string"
        ? await redactString(message.content, state, `${path}.content`, "input")
        : await redactContentBlocks(
            message.content,
            state,
            `${path}.content`,
            candidate.role,
            "request",
          );
    if (!content.ok) {
      return content;
    }
    if (content.value === OMITTED) continue;
    message.content = content.value;
    messages.push(message);
  }

  return stepSuccess(messages);
}

async function redactContentBlocks(
  value: unknown,
  state: AdapterState,
  path: string,
  role: MessageRole,
  boundary: ContentBoundary,
): Promise<StepResult<unknown>> {
  if (!Array.isArray(value)) {
    return unsupportedShape(state, path);
  }

  const blocks: unknown[] = [];
  for (const [index, candidate] of dataEntries(
    value,
    state.redaction.limits?.maxArrayLength,
  )) {
    const blockPath = `${path}[${index}]`;
    if (!isRecord(candidate)) {
      return unsupportedShape(state, blockPath);
    }

    switch (Object.getOwnPropertyDescriptor(candidate, "type")?.value) {
      case "text": {
        const text = await redactTextBlock(
          candidate,
          state,
          blockPath,
          boundary === "response" ? "output" : "input",
        );
        if (!text.ok) {
          return text;
        }
        if (text.value !== OMITTED) blocks.push(text.value);
        break;
      }
      case "tool_use": {
        if (role !== "assistant") {
          return unsupportedShape(state, blockPath);
        }
        const toolUse = await redactToolUseBlock(candidate, state, blockPath);
        if (!toolUse.ok) {
          return toolUse;
        }
        if (toolUse.value !== OMITTED) blocks.push(toolUse.value);
        break;
      }
      case "tool_result": {
        if (role !== "user" || boundary !== "request") {
          return unsupportedShape(state, blockPath);
        }
        const toolResult = await redactToolResultBlock(
          candidate,
          state,
          blockPath,
        );
        if (!toolResult.ok) {
          return toolResult;
        }
        if (toolResult.value !== OMITTED) blocks.push(toolResult.value);
        break;
      }
      default: {
        if (!state.omitExtended) return unsupportedShape(state, blockPath);
        // Validate hidden data under the same operation budget without passing
        // opaque source fields to a detector, replacement or telemetry callback.
        const checked = await redactJsonLikeWithBudget(
          candidate,
          {
            ...state.redaction,
            scopes: { input: { action: "omit" } },
          },
          state.budget,
          blockPath,
          "input",
        );
        if (!checked.ok) return failureFromResult(checked, state);
        if (checked.value !== OMITTED || !supportedOmission(candidate, role))
          return unsupportedShape(state, blockPath);
        state.reportAccumulator.add(checked.report);
        break;
      }
    }
  }

  return stepSuccess(blocks);
}

async function redactTextBlocks(
  value: unknown,
  state: AdapterState,
  path: string,
  scope: ContentScope,
): Promise<StepResult<unknown>> {
  if (!Array.isArray(value)) {
    return unsupportedShape(state, path);
  }

  const blocks: unknown[] = [];
  for (const [index, candidate] of dataEntries(
    value,
    state.redaction.limits?.maxArrayLength,
  )) {
    if (
      !isRecord(candidate) ||
      Object.getOwnPropertyDescriptor(candidate, "type")?.value !== "text"
    ) {
      return unsupportedShape(state, `${path}[${index}]`);
    }
    const result = await redactTextBlock(
      candidate,
      state,
      `${path}[${index}]`,
      scope,
    );
    if (!result.ok) {
      return result;
    }
    if (result.value !== OMITTED) blocks.push(result.value);
  }
  return stepSuccess(
    state.redaction.scopes?.[scope]?.action === "omit" ? OMITTED : blocks,
  );
}

async function redactTextBlock(
  value: MutableRecord,
  state: AdapterState,
  path: string,
  scope: ContentScope,
): Promise<StepResult<unknown>> {
  const keyResult = validateAllowedKeys(value, TEXT_BLOCK_KEYS, state, path);
  if (!keyResult.ok) {
    return keyResult;
  }
  if (value.type !== "text" || typeof value.text !== "string") {
    return unsupportedShape(state, path);
  }

  const block = cloneRecord(value);
  const text = await redactString(value.text, state, `${path}.text`, scope);
  if (!text.ok) {
    return text;
  }
  if (text.value === OMITTED) return text;
  block.text = text.value;
  return stepSuccess(block);
}

async function redactToolUseBlock(
  value: MutableRecord,
  state: AdapterState,
  path: string,
): Promise<StepResult<unknown>> {
  const keyResult = validateAllowedKeys(
    value,
    TOOL_USE_BLOCK_KEYS,
    state,
    path,
  );
  if (!keyResult.ok) {
    return keyResult;
  }
  if (
    value.type !== "tool_use" ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    !isRecord(value.input)
  ) {
    return unsupportedShape(state, path);
  }

  const block = cloneRecord(value);
  if (state.redactToolNames) {
    const name = await redactString(value.name, state, `${path}.name`);
    if (!name.ok) {
      return name;
    }
    block.name = name.value;
  }

  const input = await redactJsonLikeWithBudget(
    value.input,
    state.redaction,
    state.budget,
    "$",
    "tool_arguments",
  );
  if (!input.ok) {
    return failureFromResult(input, state);
  }
  state.reportAccumulator.add(input.report);
  if (input.value === OMITTED) return stepSuccess(OMITTED);
  block.input = input.value;
  return stepSuccess(block);
}

async function redactToolResultBlock(
  value: MutableRecord,
  state: AdapterState,
  path: string,
): Promise<StepResult<unknown>> {
  const keyResult = validateAllowedKeys(
    value,
    TOOL_RESULT_BLOCK_KEYS,
    state,
    path,
  );
  if (!keyResult.ok) {
    return keyResult;
  }
  if (
    value.type !== "tool_result" ||
    typeof value.tool_use_id !== "string" ||
    !isOptionalBoolean(value.is_error)
  ) {
    return unsupportedShape(state, path);
  }

  const block = cloneRecord(value);
  if ("content" in value) {
    const content =
      typeof value.content === "string"
        ? await redactString(
            value.content,
            state,
            `${path}.content`,
            "tool_result",
          )
        : await redactTextBlocks(
            value.content,
            state,
            `${path}.content`,
            "tool_result",
          );
    if (!content.ok) {
      return content;
    }
    if (content.value === OMITTED) return content;
    block.content = content.value;
  }
  return stepSuccess(block);
}

async function redactStructured(
  value: unknown,
  state: AdapterState,
  path: string,
): Promise<StepResult<unknown>> {
  if (!Array.isArray(value) && !isRecord(value)) {
    return unsupportedShape(state, path);
  }
  const result = await redactJsonLikeWithBudget(
    value,
    state.redaction,
    state.budget,
  );
  if (!result.ok) {
    return failureFromResult(result, state);
  }
  state.reportAccumulator.add(result.report);
  return stepSuccess(result.value);
}

async function redactString(
  value: string,
  state: AdapterState,
  path: string,
  scope?: ContentScope,
): Promise<StepResult<unknown>> {
  const result = await redactJsonLikeWithBudget(
    value,
    state.redaction,
    state.budget,
    path,
    scope,
  );
  if (!result.ok) {
    return failureFromResult(result, state);
  }
  state.reportAccumulator.add(result.report);
  return stepSuccess(result.value);
}

function createAdapterState(
  options: AnthropicMessagesOptions,
  budget?: ExecutionBudget,
):
  | { ok: true; value: AdapterState }
  | { ok: false; failure: RedactionResult<never> } {
  try {
    if (!isRecord(options)) {
      return { ok: false, failure: invalidAdapterOptions() };
    }
    const {
      redactToolNames = false,
      extendedBlocks,
      ...operationOptions
    } = options;
    if (
      (extendedBlocks !== undefined && extendedBlocks !== "omit") ||
      typeof redactToolNames !== "boolean"
    ) {
      return { ok: false, failure: invalidAdapterOptions() };
    }
    const redactionResult = resolveRedactionOperationOptions(operationOptions);
    if (!redactionResult.ok) {
      return { ok: false, failure: invalidAdapterOptions() };
    }

    const redaction = redactionResult.value;
    return {
      ok: true,
      value: {
        redaction,
        budget: budget ?? new ExecutionBudget(redaction),
        omitExtended: extendedBlocks === "omit",
        redactToolNames,
        reportAccumulator: createRedactionReportAccumulator(),
        warnings: [],
      },
    };
  } catch {
    return { ok: false, failure: invalidAdapterOptions() };
  }
}

function invalidAdapterOptions<T>(): RedactionResult<T> {
  const state: AdapterState = {
    redaction: {},
    budget: new ExecutionBudget({}),
    omitExtended: false,
    redactToolNames: false,
    reportAccumulator: createRedactionReportAccumulator(),
    warnings: [{ code: "invalid_redaction_options" }],
  };
  return createFailure(
    state,
    "invalid_redaction_options",
    "Anthropic Messages redaction options are invalid.",
  );
}

function validateRequestMetadata(record: MutableRecord) {
  return (
    isOptionalString(record.model) &&
    isOptionalInteger(record.max_tokens) &&
    isOptionalBoolean(record.stream) &&
    isOptionalFiniteNumber(record.temperature) &&
    isOptionalInteger(record.top_k) &&
    isOptionalFiniteNumber(record.top_p)
  );
}

function validateResponseMetadata(record: MutableRecord) {
  return (
    isOptionalString(record.id) &&
    isOptionalString(record.type) &&
    (record.role === undefined || record.role === "assistant") &&
    isOptionalString(record.model) &&
    isOptionalStringOrNull(record.stop_reason) &&
    isOptionalStringOrNull(record.stop_sequence)
  );
}

function validateAllowedKeys(
  record: MutableRecord,
  allowedKeys: ReadonlySet<string>,
  state: AdapterState,
  path: string,
): StepResult<void> {
  const invalidPath = invalidRecordPath(record, allowedKeys, path);
  if (invalidPath !== undefined) return unsupportedShape(state, invalidPath);
  return stepSuccess(undefined);
}

// Empty provider collections may never enter a core redaction pass.
function finishPayload<T>(value: T, state: AdapterState): RedactionResult<T> {
  const aborted = state.redaction.signal?.aborted;
  if (aborted || state.budget.expired) {
    const code = aborted ? "redaction_aborted" : "max_total_duration_exceeded";
    state.warnings.push({ code });
    return createFailure(state, code, "Provider redaction was interrupted.");
  }
  return success(value, state);
}

function unsupportedShape(
  state: AdapterState,
  path = "$",
): Extract<RedactionResult<never>, { ok: false }> {
  state.warnings.push({ code: "unsupported_provider_shape", path });
  return createFailure(
    state,
    "unsupported_provider_shape",
    "Unsupported Anthropic Messages shape; content-bearing fields were not exported.",
  );
}
