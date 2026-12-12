import { isRecord } from "../../core/src/adapter-record.js";
import {
  createFailure,
  failureFromResult,
  success,
} from "../../core/src/adapter-result.js";
import { ExecutionBudget } from "../../core/src/execution-budget.js";
import { redactJsonLikeWithBudget } from "../../core/src/redact-json-like.js";
import type {
  ContentScope,
  RedactionOptions,
  RedactionResult,
  RedactionWarning,
} from "../../core/src/index.js";
import { resolveRedactionOperationOptions } from "../../core/src/redaction-profile.js";
import {
  createRedactionReportAccumulator,
  stepSuccess,
  type StepResult,
  type RedactionReportAccumulator,
} from "../../core/src/report.js";
import type { OpenAICompatibleOptions } from "./types.js";
import {
  LosslessJsonToolArgumentsError,
  redactJsonToolArgumentsString,
} from "./lossless-json-tool-arguments.js";

export type AdapterState = {
  redaction: RedactionOptions;
  budget: ExecutionBudget;
  redactToolNames: boolean;
  reportAccumulator: RedactionReportAccumulator;
  warnings: RedactionWarning[];
};

export async function redactStructuredMetadata(
  value: unknown,
  state: AdapterState,
  path: string,
): Promise<StepResult<unknown>> {
  if (!isRecord(value)) {
    return unsupportedShape(state, path);
  }

  return redactValue(value, state);
}

export async function redactToolArgumentsValue(
  value: unknown,
  state: AdapterState,
  path: string,
): Promise<StepResult<unknown>> {
  if (typeof value === "string") {
    try {
      const result = await redactJsonToolArgumentsString(
        value,
        state.redaction,
        state.budget,
      );
      if (!result.ok) {
        return failureFromResult(result, state);
      }
      state.reportAccumulator.add(result.report);
      return stepSuccess(result.value);
    } catch (error) {
      if (error instanceof LosslessJsonToolArgumentsError) {
        state.warnings.push({ code: error.code, path });
        return createFailure(state, error.code, error.safeMessage);
      }
      if (error instanceof SyntaxError) {
        state.warnings.push({ code: "malformed_tool_arguments", path });
        return createFailure(
          state,
          "malformed_tool_arguments",
          "Malformed tool arguments could not be safely redacted.",
        );
      }
      throw error;
    }
  }

  return redactValue(value, state, "tool_arguments");
}

export async function redactStringValue(
  value: unknown,
  state: AdapterState,
  scope?: ContentScope,
): Promise<StepResult<unknown>> {
  if (typeof value !== "string") {
    return stepSuccess(value);
  }

  return redactValue(value, state, scope);
}

export async function redactValue(
  value: unknown,
  state: AdapterState,
  scope?: ContentScope,
): Promise<StepResult<unknown>> {
  const result = await redactJsonLikeWithBudget(
    value,
    state.redaction,
    state.budget,
    "$",
    scope,
  );
  if (!result.ok) {
    return failureFromResult(result, state);
  }

  state.reportAccumulator.add(result.report);
  return stepSuccess(result.value);
}

export function createAdapterState(
  options: OpenAICompatibleOptions,
  budget?: ExecutionBudget,
):
  | { ok: true; value: AdapterState }
  | { ok: false; failure: RedactionResult<never> } {
  try {
    if (!isRecord(options)) {
      return { ok: false, failure: invalidAdapterOptions() };
    }

    const { redactToolNames = false, ...operationOptions } = options;
    if (typeof redactToolNames !== "boolean") {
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
    redactToolNames: false,
    reportAccumulator: createRedactionReportAccumulator(),
    warnings: [{ code: "invalid_redaction_options" }],
  };
  return createFailure(
    state,
    "invalid_redaction_options",
    "OpenAI-compatible redaction options are invalid.",
  );
}

// Empty provider collections may never enter a core redaction pass.
export function finishPayload<T>(
  value: T,
  state: AdapterState,
  message = "Provider redaction was interrupted.",
): RedactionResult<T> {
  const aborted = state.redaction.signal?.aborted;
  if (aborted || state.budget.expired) {
    const code = aborted ? "redaction_aborted" : "max_total_duration_exceeded";
    state.warnings.push({ code });
    return createFailure(state, code, message);
  }
  return success(value, state);
}

export function unsupportedShape(
  state: AdapterState,
  path = "$",
): Extract<RedactionResult<never>, { ok: false }> {
  state.warnings.push({ code: "unsupported_provider_shape", path });
  return createFailure(
    state,
    "unsupported_provider_shape",
    "Unsupported OpenAI-compatible shape; content-bearing fields were not exported.",
  );
}
