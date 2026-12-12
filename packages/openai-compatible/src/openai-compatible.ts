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
import { createFailure } from "../../core/src/adapter-result.js";
import {
  ARRAY_LIMIT_EXCEEDED,
  dataEntries,
} from "../../core/src/data-array.js";
import type { ExecutionBudget } from "../../core/src/execution-budget.js";
import { OMITTED } from "../../core/src/redact-json-like.js";
import {
  type ContentScope,
  type RedactionResult,
  type RedactionWarning,
} from "../../core/src/index.js";
import { type ShapePreservingOptions } from "../../core/src/redaction-profile.js";
import { stepSuccess, type StepResult } from "../../core/src/report.js";
import type {
  OpenAICompatibleOptions,
  OpenAICompatibleStreamRedactionMetadata,
} from "./types.js";
import {
  type AdapterState,
  createAdapterState,
  redactStructuredMetadata,
  redactToolArgumentsValue,
  redactStringValue,
  redactValue,
  finishPayload,
  unsupportedShape,
} from "./adapter-common.js";

const REQUEST_KEYS = new Set([
  "messages",
  "prompt",
  "input",
  "model",
  "temperature",
  "top_p",
  "n",
  "stream",
  "max_tokens",
  "max_completion_tokens",
  "response_format",
]);
const RESPONSE_KEYS = new Set([
  "id",
  "object",
  "created",
  "model",
  "choices",
  "usage",
  "system_fingerprint",
]);
const CHOICE_KEYS = new Set(["index", "text", "message", "finish_reason"]);
const MESSAGE_KEYS = new Set(["role", "content", "tool_calls"]);
const TOOL_CALL_KEYS = new Set(["id", "type", "function"]);
const FUNCTION_KEYS = new Set(["name", "arguments"]);

export function redactOpenAICompatibleRequest<T>(
  input: T,
  options?: ShapePreservingOptions & { redactToolNames?: boolean },
): Promise<RedactionResult<Redacted<T>>>;
export function redactOpenAICompatibleRequest<T>(
  input: T,
  options?: OpenAICompatibleOptions,
): Promise<RedactionResult<unknown>>;
export async function redactOpenAICompatibleRequest<T>(
  input: T,
  options: OpenAICompatibleOptions = {},
): Promise<RedactionResult<unknown>> {
  return redactOpenAICompatibleRequestWithBudget(input, options);
}

export async function redactOpenAICompatibleRequestWithBudget(
  input: unknown,
  options: OpenAICompatibleOptions,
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

    const metadataResult = validateRequestMetadata(input, state);
    if (!metadataResult.ok) {
      return metadataResult;
    }

    const cloned = cloneRecord(input);
    const redactResult = await redactRequestRecord(cloned, state);
    if (!redactResult.ok) {
      return redactResult;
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

export function redactOpenAICompatibleResponse<T>(
  input: T,
  options?: ShapePreservingOptions & { redactToolNames?: boolean },
): Promise<RedactionResult<Redacted<T>>>;
export function redactOpenAICompatibleResponse<T>(
  input: T,
  options?: OpenAICompatibleOptions,
): Promise<RedactionResult<unknown>>;
export async function redactOpenAICompatibleResponse<T>(
  input: T,
  options: OpenAICompatibleOptions = {},
): Promise<RedactionResult<unknown>> {
  return redactOpenAICompatibleResponseWithBudget(input, options);
}

export async function redactOpenAICompatibleResponseWithBudget(
  input: unknown,
  options: OpenAICompatibleOptions,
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

    const metadataResult = validateResponseMetadata(input, state);
    if (!metadataResult.ok) {
      return metadataResult;
    }

    const cloned = cloneRecord(input);
    const redactResult = await redactResponseRecord(cloned, state);
    if (!redactResult.ok) {
      return redactResult;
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

export function redactOpenAICompatibleStreamEvent<T>(
  _input: T,
): RedactionResult<OpenAICompatibleStreamRedactionMetadata> {
  const warnings: RedactionWarning[] = [{ code: "streaming_content_omitted" }];
  return {
    ok: true,
    value: {
      contentOmitted: true,
      warningCode: "streaming_content_omitted",
    },
    report: {
      status: "unchanged",
      totalRedactions: 0,
      countsByReason: {},
      warnings,
    },
    warnings,
  };
}

async function redactRequestRecord(
  record: MutableRecord,
  state: AdapterState,
): Promise<StepResult<MutableRecord>> {
  if (
    !("messages" in record) &&
    !("prompt" in record) &&
    !("input" in record)
  ) {
    return unsupportedShape(state);
  }

  if ("messages" in record) {
    const result = await redactMessages(record.messages, state);
    if (!result.ok) {
      return result;
    }
    record.messages = result.value;
  }

  if ("prompt" in record) {
    const result = await redactStringOrStringArray(record.prompt, state);
    if (!result.ok) {
      return result;
    }
    if (result.value === OMITTED) delete record.prompt;
    else record.prompt = result.value;
  }

  if ("input" in record) {
    const result = await redactInputField(record.input, state);
    if (!result.ok) {
      return result;
    }
    if (result.value === OMITTED) delete record.input;
    else record.input = result.value;
  }

  if ("response_format" in record) {
    const result = await redactStructuredMetadata(
      record.response_format,
      state,
      "$.response_format",
    );
    if (!result.ok) {
      return result;
    }
    record.response_format = result.value;
  }

  return stepSuccess(record);
}

async function redactResponseRecord(
  record: MutableRecord,
  state: AdapterState,
): Promise<StepResult<MutableRecord>> {
  if (!Array.isArray(record.choices)) {
    return unsupportedShape(state, "$.choices");
  }

  const choices: unknown[] = [];
  for (const [index, choice] of dataEntries(
    record.choices,
    state.redaction.limits?.maxArrayLength,
  )) {
    if (!isRecord(choice)) {
      return unsupportedShape(state, `$.choices[${index}]`);
    }

    const keyResult = validateAllowedKeys(
      choice,
      CHOICE_KEYS,
      state,
      `$.choices[${index}]`,
    );
    if (!keyResult.ok) {
      return keyResult;
    }

    if (!("text" in choice) && !("message" in choice)) {
      return unsupportedShape(state, `$.choices[${index}]`);
    }

    const clonedChoice = cloneRecord(choice);

    if (
      !isOptionalInteger(clonedChoice.index) ||
      !isOptionalStringOrNull(clonedChoice.finish_reason)
    ) {
      return unsupportedShape(state, `$.choices[${index}]`);
    }

    if ("text" in clonedChoice) {
      if (typeof clonedChoice.text !== "string") {
        return unsupportedShape(state, `$.choices[${index}].text`);
      }
      const result = await redactStringValue(
        clonedChoice.text,
        state,
        "output",
      );
      if (!result.ok) {
        return result;
      }
      if (result.value === OMITTED) {
        if (!("message" in clonedChoice)) continue;
        delete clonedChoice.text;
      } else clonedChoice.text = result.value;
    }

    if ("message" in clonedChoice) {
      const result = await redactMessage(
        clonedChoice.message,
        state,
        `$.choices[${index}].message`,
        "output",
      );
      if (!result.ok) {
        return result;
      }
      clonedChoice.message = result.value;
    }

    choices.push(clonedChoice);
  }

  record.choices = choices;

  if ("usage" in record) {
    const result = await redactStructuredMetadata(
      record.usage,
      state,
      "$.usage",
    );
    if (!result.ok) {
      return result;
    }
    record.usage = result.value;
  }

  return stepSuccess(record);
}

async function redactMessages(
  value: unknown,
  state: AdapterState,
): Promise<StepResult<unknown>> {
  if (!Array.isArray(value)) {
    return unsupportedShape(state, "$.messages");
  }

  const messages: unknown[] = [];
  for (const [index, message] of dataEntries(
    value,
    state.redaction.limits?.maxArrayLength,
  )) {
    const result = await redactMessage(message, state, `$.messages[${index}]`);
    if (!result.ok) {
      return result;
    }
    messages.push(result.value);
  }

  return stepSuccess(messages);
}

async function redactMessage(
  value: unknown,
  state: AdapterState,
  path: string,
  boundary: "input" | "output" = "input",
): Promise<StepResult<unknown>> {
  if (!isRecord(value)) {
    return unsupportedShape(state, path);
  }

  const keyResult = validateAllowedKeys(value, MESSAGE_KEYS, state, path);
  if (!keyResult.ok) {
    return keyResult;
  }

  const message = cloneRecord(value);

  if (!isOptionalString(message.role)) {
    return unsupportedShape(state, `${path}.role`);
  }

  if ("content" in message) {
    const result = await redactContent(
      message.content,
      state,
      `${path}.content`,
      boundary === "output"
        ? "output"
        : message.role === "system" || message.role === "developer"
          ? "system"
          : message.role === "tool" || message.role === "function"
            ? "tool_result"
            : "input",
    );
    if (!result.ok) {
      return result;
    }
    if (result.value === OMITTED) delete message.content;
    else message.content = result.value;
  }

  if ("tool_calls" in message) {
    const result = await redactToolCalls(
      message.tool_calls,
      state,
      `${path}.tool_calls`,
    );
    if (!result.ok) {
      return result;
    }
    message.tool_calls = result.value;
  }

  return stepSuccess(message);
}

async function redactContent(
  value: unknown,
  state: AdapterState,
  path: string,
  scope: ContentScope,
): Promise<StepResult<unknown>> {
  if (typeof value === "string") {
    return redactStringValue(value, state, scope);
  }

  if (Array.isArray(value)) {
    const parts: unknown[] = [];
    for (const [index, part] of dataEntries(
      value,
      state.redaction.limits?.maxArrayLength,
    )) {
      if (!isRecord(part)) {
        return unsupportedShape(state, `${path}[${index}]`);
      }

      const result = await redactValue(part, state, scope);
      if (!result.ok) return result;
      if (result.value !== OMITTED) parts.push(result.value);
    }
    return stepSuccess(
      state.redaction.scopes?.[scope]?.action === "omit" ? OMITTED : parts,
    );
  }

  if (value == null) {
    return stepSuccess(value);
  }

  if (isRecord(value)) {
    return redactValue(value, state, scope);
  }

  return unsupportedShape(state, path);
}

async function redactToolCalls(
  value: unknown,
  state: AdapterState,
  path: string,
): Promise<StepResult<unknown>> {
  if (!Array.isArray(value)) {
    return unsupportedShape(state, path);
  }

  const toolCalls: unknown[] = [];
  for (const [index, toolCall] of dataEntries(
    value,
    state.redaction.limits?.maxArrayLength,
  )) {
    if (!isRecord(toolCall)) {
      return unsupportedShape(state, `${path}[${index}]`);
    }

    const keyResult = validateAllowedKeys(
      toolCall,
      TOOL_CALL_KEYS,
      state,
      `${path}[${index}]`,
    );
    if (!keyResult.ok) {
      return keyResult;
    }

    const clonedToolCall = cloneRecord(toolCall);
    if (
      !isOptionalString(clonedToolCall.id) ||
      !isOptionalString(clonedToolCall.type)
    ) {
      return unsupportedShape(state, `${path}[${index}]`);
    }
    if ("function" in clonedToolCall && !isRecord(clonedToolCall.function)) {
      return unsupportedShape(state, `${path}[${index}].function`);
    }

    if (isRecord(clonedToolCall.function)) {
      const functionKeyResult = validateAllowedKeys(
        clonedToolCall.function,
        FUNCTION_KEYS,
        state,
        `${path}[${index}].function`,
      );
      if (!functionKeyResult.ok) {
        return functionKeyResult;
      }

      const fn = cloneRecord(clonedToolCall.function);

      if (!isOptionalString(fn.name)) {
        return unsupportedShape(state, `${path}[${index}].function.name`);
      }

      if (state.redactToolNames && typeof fn.name === "string") {
        const result = await redactStringValue(fn.name, state);
        if (!result.ok) {
          return result;
        }
        fn.name = result.value;
      }

      if ("arguments" in fn) {
        const result = await redactToolArgumentsValue(
          fn.arguments,
          state,
          `${path}[${index}].function.arguments`,
        );
        if (!result.ok) {
          return result;
        }
        if (result.value === OMITTED) continue;
        fn.arguments = result.value;
      }

      clonedToolCall.function = fn;
    }

    toolCalls.push(clonedToolCall);
  }

  return stepSuccess(toolCalls);
}

async function redactInputField(
  value: unknown,
  state: AdapterState,
): Promise<StepResult<unknown>> {
  if (typeof value === "string") {
    return redactStringValue(value, state, "input");
  }

  if (Array.isArray(value) || isRecord(value)) {
    return redactValue(value, state, "input");
  }

  if (value == null) {
    return stepSuccess(value);
  }

  return unsupportedShape(state, "$.input");
}

async function redactStringOrStringArray(
  value: unknown,
  state: AdapterState,
): Promise<StepResult<unknown>> {
  if (typeof value === "string") {
    return redactStringValue(value, state, "input");
  }

  if (Array.isArray(value)) {
    const values: unknown[] = [];
    for (const [index, item] of dataEntries(
      value,
      state.redaction.limits?.maxArrayLength,
    )) {
      if (typeof item !== "string") {
        return unsupportedShape(state, `$.prompt[${index}]`);
      }

      const result = await redactStringValue(item, state, "input");
      if (!result.ok) {
        return result;
      }
      if (result.value !== OMITTED) values.push(result.value);
    }
    return stepSuccess(
      state.redaction.scopes?.input?.action === "omit" ? OMITTED : values,
    );
  }

  return unsupportedShape(state, "$.prompt");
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

function validateRequestMetadata(
  record: MutableRecord,
  state: AdapterState,
): StepResult<void> {
  if (
    !isOptionalString(record.model) ||
    !isOptionalFiniteNumber(record.temperature) ||
    !isOptionalFiniteNumber(record.top_p) ||
    !isOptionalInteger(record.n) ||
    !isOptionalBoolean(record.stream) ||
    !isOptionalInteger(record.max_tokens) ||
    !isOptionalInteger(record.max_completion_tokens)
  ) {
    return unsupportedShape(state);
  }

  return stepSuccess(undefined);
}

function validateResponseMetadata(
  record: MutableRecord,
  state: AdapterState,
): StepResult<void> {
  if (
    !isOptionalString(record.id) ||
    !isOptionalString(record.object) ||
    !isOptionalInteger(record.created) ||
    !isOptionalString(record.model) ||
    !isOptionalString(record.system_fingerprint)
  ) {
    return unsupportedShape(state);
  }

  return stepSuccess(undefined);
}
