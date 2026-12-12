import { extractMetadata, metadataOptions } from "./metadata.js";
import { ExecutionBudget } from "../../core/src/execution-budget.js";
import type {
  RedactionOptions,
  RedactionReport,
  RedactionResult,
  RedactionWarningCode,
  RedactionWarning,
  SafeRedactionErrorCode,
} from "../../core/src/index.js";
import { mergeReports } from "../../core/src/report.js";
import { resolveRedactionOperationOptions } from "../../core/src/redaction-profile.js";
import { isSafeTelemetryLabel } from "../../core/src/safe-label.js";
import {
  redactAnthropicMessagesRequestWithBudget,
  redactAnthropicMessagesResponseWithBudget,
} from "../../anthropic-messages/src/anthropic-messages.js";
import {
  redactOpenAICompatibleRequestWithBudget,
  redactOpenAICompatibleResponseWithBudget,
} from "../../openai-compatible/src/openai-compatible.js";
import {
  redactOpenAIResponsesRequestWithBudget,
  redactOpenAIResponsesResponseWithBudget,
} from "../../openai-compatible/src/responses.js";
import { mapRedactionReportToGenAIMetadata } from "../../otel/src/index.js";
import type {
  RedactedTelemetryReportContext,
  WithRedactedTelemetryOptions,
  WithRedactedTelemetryResult,
  WithRedactedTelemetryValue,
} from "./types.js";

type AdapterRedactor = (
  input: unknown,
  options: RedactionOptions & { redactToolNames: boolean },
  budget: ExecutionBudget,
) => Promise<RedactionResult<unknown>>;

const REPORT_CONTEXT_KEYS = [
  "operationId",
  "attemptId",
  "idempotencyKey",
] as const;

export async function withRedactedTelemetry(
  options: WithRedactedTelemetryOptions,
): Promise<WithRedactedTelemetryResult> {
  try {
    if (!isRecord(options)) {
      return sdkFailure(
        "invalid_redaction_options",
        "Telemetry redaction options must be an object.",
      );
    }

    const adapter = options.adapter;
    switch (adapter) {
      case "anthropic-messages":
        if (options.openAICompatible !== undefined) {
          return sdkFailure(
            "invalid_redaction_options",
            "OpenAI-compatible options cannot be used with the Anthropic Messages adapter.",
            options,
          );
        }
        return await withAdapterRedactedTelemetry(
          options,
          redactAnthropicMessagesRequestWithBudget,
          redactAnthropicMessagesResponseWithBudget,
          readToolNamePolicy(options.anthropicMessages),
          options.anthropicMessages?.extendedBlocks,
        );
      case "openai-responses":
      case "openai-compatible": {
        if (options.anthropicMessages !== undefined) {
          return sdkFailure(
            "invalid_redaction_options",
            "Anthropic Messages options cannot be used with the OpenAI-compatible adapter.",
            options,
          );
        }
        const responses = adapter === "openai-responses";
        return await withAdapterRedactedTelemetry(
          options,
          responses
            ? redactOpenAIResponsesRequestWithBudget
            : redactOpenAICompatibleRequestWithBudget,
          responses
            ? redactOpenAIResponsesResponseWithBudget
            : redactOpenAICompatibleResponseWithBudget,
          readToolNamePolicy(options.openAICompatible),
        );
      }
      default:
        return sdkFailure(
          "unsupported_provider_shape",
          "Unsupported telemetry redaction adapter.",
          options,
        );
    }
  } catch {
    return sdkFailure(
      "invalid_redaction_options",
      "Telemetry redaction options could not be safely inspected.",
    );
  }
}

function readToolNamePolicy(options: unknown): boolean {
  if (options === undefined) return false;
  if (!isRecord(options)) throw new TypeError("Invalid adapter options.");
  const { redactToolNames = false } = options;
  if (typeof redactToolNames !== "boolean")
    throw new TypeError("Invalid tool name policy.");
  return redactToolNames;
}

async function withAdapterRedactedTelemetry(
  options: WithRedactedTelemetryOptions,
  redactRequest: AdapterRedactor,
  redactResponse: AdapterRedactor,
  redactToolNames: boolean,
  extendedBlocks?: "omit",
): Promise<WithRedactedTelemetryResult> {
  const redactionResult = resolveRedactionOperationOptions(
    options.redaction ?? {},
  );
  if (!redactionResult.ok) {
    return sdkFailure(
      redactionResult.error.code,
      redactionResult.error.message,
      options,
    );
  }
  const reportContext = sanitizeReportContext(options.reportContext);
  const redaction = redactionResult.value;
  const budget = new ExecutionBudget(redaction);
  const adapterOptions = {
    ...redaction,
    redactToolNames,
    ...(extendedBlocks === undefined ? {} : { extendedBlocks }),
  };
  const reports: RedactionReport[] = [];

  const request = await redactRequest(options.request, adapterOptions, budget);
  if (!request.ok) {
    return await failureFromRedaction(request, options, reports, reportContext);
  }
  reports.push(request.report);

  let redactedResponse: unknown;
  const hasResponse = "response" in options;
  if (hasResponse) {
    const response = await redactResponse(
      options.response,
      adapterOptions,
      budget,
    );
    if (!response.ok) {
      return await failureFromRedaction(
        response,
        options,
        reports,
        reportContext,
      );
    }

    reports.push(response.report);
    redactedResponse = response.value;
  }

  const report = mergeReports(reports);
  const candidates =
    options.extractMetadata === true
      ? metadataOptions(
          extractMetadata(options.adapter, request.value, redactedResponse),
          options.telemetry,
        )
      : options.telemetry;
  const { telemetry, finalReport } = await finalizeReport(
    options,
    report,
    reportContext,
    candidates,
  );

  const value: WithRedactedTelemetryValue = {
    redactedRequest: request.value,
    telemetry,
    report: finalReport,
    reportContext,
    warnings: finalReport.warnings,
  };

  if (hasResponse) {
    value.redactedResponse = redactedResponse;
  }

  return {
    ok: true,
    value,
    telemetry,
    report: finalReport,
    reportContext,
    warnings: finalReport.warnings,
  };
}

async function failureFromRedaction<T>(
  result: Extract<RedactionResult<T>, { ok: false }>,
  options: WithRedactedTelemetryOptions,
  priorReports: readonly RedactionReport[],
  reportContext: RedactedTelemetryReportContext,
): Promise<WithRedactedTelemetryResult> {
  const report = mergeReports([...priorReports, result.report]);
  const { telemetry, finalReport } = await finalizeReport(
    options,
    report,
    reportContext,
  );

  return {
    ok: false,
    telemetry,
    report: finalReport,
    reportContext,
    warnings: finalReport.warnings,
    error: result.error,
  };
}

export async function finalizeReport(
  options: Pick<WithRedactedTelemetryOptions, "telemetry" | "onReport">,
  report: RedactionReport,
  context: RedactedTelemetryReportContext,
  metadataOptions = options.telemetry,
) {
  const telemetry = mapRedactionReportToGenAIMetadata(report, metadataOptions);
  const callback = options.onReport;
  if (callback) {
    try {
      const snapshot = structuredClone({ report, telemetry, context });
      await callback(snapshot.report, snapshot.telemetry, snapshot.context);
    } catch {
      const finalReport = appendReportWarning(report, "report_callback_failed");
      return {
        finalReport,
        telemetry: mapRedactionReportToGenAIMetadata(
          finalReport,
          metadataOptions,
        ),
      };
    }
  }
  return { finalReport: report, telemetry };
}

function appendReportWarning(
  report: RedactionReport,
  code: RedactionWarningCode,
): RedactionReport {
  return {
    ...report,
    warnings: [...report.warnings, { code }],
  };
}

export function sanitizeReportContext(
  input: WithRedactedTelemetryOptions["reportContext"],
): RedactedTelemetryReportContext {
  const context: RedactedTelemetryReportContext = {
    droppedContextKeys: [],
  };

  if (!isRecord(input)) {
    return context;
  }

  for (const key of REPORT_CONTEXT_KEYS) {
    const value = input[key];
    if (value === undefined) {
      continue;
    }

    if (isSafeTelemetryLabel(value)) {
      context[key] = value;
      continue;
    }

    context.droppedContextKeys.push(key);
  }

  return context;
}

function sdkFailure(
  code: SafeRedactionErrorCode,
  message: string,
  options?: Partial<WithRedactedTelemetryOptions>,
): WithRedactedTelemetryResult {
  const warnings: RedactionWarning[] = [{ code }];
  const report: RedactionReport = {
    status: "failed",
    totalRedactions: 0,
    countsByReason: {},
    warnings,
  };
  const metadataOptions = options?.telemetry;
  const telemetry = mapRedactionReportToGenAIMetadata(
    report,
    isRecord(metadataOptions) ? metadataOptions : undefined,
  );
  const reportContext = sanitizeReportContext(options?.reportContext);

  return {
    ok: false,
    telemetry,
    report,
    reportContext,
    warnings,
    error: {
      code,
      message,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
