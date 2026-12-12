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
  redactAnthropicMessagesRequest,
  redactAnthropicMessagesResponse,
} from "../../anthropic-messages/src/index.js";
import {
  redactOpenAICompatibleRequest,
  redactOpenAICompatibleResponse,
} from "../../openai-compatible/src/index.js";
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
) => Promise<RedactionResult<unknown>>;

const REPORT_CONTEXT_KEYS = [
  "operationId",
  "attemptId",
  "idempotencyKey",
] as const;
const DEFAULT_MAX_TOTAL_DETECTIONS = 10_000;
const DEFAULT_MAX_DETECTOR_RUNS = 50_000;
const DEFAULT_MAX_TOTAL_NODES = 10_000;
const DEFAULT_MAX_TOTAL_STRING_LENGTH = 1_000_000;

type SdkRedactionBudget = {
  maxTotalDetections: number;
  maxDetectorRuns: number;
  maxTotalNodes: number;
  maxTotalStringLength: number;
  totalDetections: number;
  detectorRuns: number;
  totalNodes: number;
  totalStringLength: number;
};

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

    switch (options.adapter) {
      case "anthropic-messages":
        if (options.openAICompatible !== undefined) {
          return sdkFailure(
            "invalid_redaction_options",
            "OpenAI-compatible options cannot be used with the Anthropic Messages adapter.",
            options,
          );
        }
        return withAdapterRedactedTelemetry(
          options,
          redactAnthropicMessagesRequest,
          redactAnthropicMessagesResponse,
          readToolNamePolicy(options.anthropicMessages),
        );
      case "openai-compatible":
        if (options.anthropicMessages !== undefined) {
          return sdkFailure(
            "invalid_redaction_options",
            "Anthropic Messages options cannot be used with the OpenAI-compatible adapter.",
            options,
          );
        }
        return withAdapterRedactedTelemetry(
          options,
          redactOpenAICompatibleRequest,
          redactOpenAICompatibleResponse,
          readToolNamePolicy(options.openAICompatible),
        );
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
): Promise<WithRedactedTelemetryResult> {
  const reportContext = sanitizeReportContext(options.reportContext);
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
  const redaction = redactionResult.value;
  const totalDeadlineEpochMs = totalDeadlineFromOptions(redaction);
  const budget: SdkRedactionBudget = {
    maxTotalDetections:
      redaction.limits?.maxTotalDetections ?? DEFAULT_MAX_TOTAL_DETECTIONS,
    maxDetectorRuns:
      redaction.limits?.maxDetectorRuns ?? DEFAULT_MAX_DETECTOR_RUNS,
    maxTotalNodes: redaction.limits?.maxTotalNodes ?? DEFAULT_MAX_TOTAL_NODES,
    maxTotalStringLength:
      redaction.limits?.maxTotalStringLength ?? DEFAULT_MAX_TOTAL_STRING_LENGTH,
    totalDetections: 0,
    detectorRuns: 0,
    totalNodes: 0,
    totalStringLength: 0,
  };
  const reports: RedactionReport[] = [];

  const request = await redactRequest(
    options.request,
    adapterOptionsForCurrentBudget(
      redaction,
      totalDeadlineEpochMs,
      budget,
      redactToolNames,
    ),
  );
  if (!request.ok) {
    return await failureFromRedaction(request, options, reports);
  }
  reports.push(request.report);
  recordSdkBudget(budget, request.report);

  let redactedResponse: unknown;
  if ("response" in options) {
    const response = await redactResponse(
      options.response,
      adapterOptionsForCurrentBudget(
        redaction,
        totalDeadlineEpochMs,
        budget,
        redactToolNames,
      ),
    );
    if (!response.ok) {
      return await failureFromRedaction(response, options, reports);
    }

    reports.push(response.report);
    redactedResponse = response.value;
  }

  const report = mergeReports(reports);
  let telemetry = mapRedactionReportToGenAIMetadata(report, options.telemetry);
  const finalReport = await invokeReportCallback(
    options,
    report,
    telemetry,
    reportContext,
  );
  if (finalReport !== report) {
    telemetry = mapRedactionReportToGenAIMetadata(
      finalReport,
      options.telemetry,
    );
  }

  const value: WithRedactedTelemetryValue = {
    redactedRequest: request.value,
    telemetry,
    report: finalReport,
    reportContext,
    warnings: finalReport.warnings,
  };

  if ("response" in options) {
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

function totalDeadlineFromOptions(options: RedactionOptions) {
  const maxTotalDurationMs = options.limits?.maxTotalDurationMs;
  return maxTotalDurationMs === undefined
    ? undefined
    : Date.now() + Math.max(0, maxTotalDurationMs);
}

function adapterOptionsForCurrentBudget(
  redaction: RedactionOptions,
  totalDeadlineEpochMs: number | undefined,
  budget: SdkRedactionBudget,
  redactToolNames: boolean,
) {
  return {
    ...redaction,
    limits: {
      ...redaction.limits,
      maxTotalDetections: Math.max(
        0,
        budget.maxTotalDetections - budget.totalDetections,
      ),
      maxDetectorRuns: Math.max(
        0,
        budget.maxDetectorRuns - budget.detectorRuns,
      ),
      maxTotalNodes: Math.max(0, budget.maxTotalNodes - budget.totalNodes),
      maxTotalStringLength: Math.max(
        0,
        budget.maxTotalStringLength - budget.totalStringLength,
      ),
      ...(totalDeadlineEpochMs === undefined
        ? {}
        : {
            maxTotalDurationMs: Math.max(0, totalDeadlineEpochMs - Date.now()),
          }),
    },
    redactToolNames,
  };
}

function recordSdkBudget(budget: SdkRedactionBudget, report: RedactionReport) {
  budget.totalDetections += report.totalRedactions;
  budget.detectorRuns += report.timings?.detectorRuns ?? 0;
  budget.totalNodes += report.timings?.nodesVisited ?? 0;
  budget.totalStringLength += report.timings?.stringCodeUnits ?? 0;
}

async function failureFromRedaction<T>(
  result: Extract<RedactionResult<T>, { ok: false }>,
  options: WithRedactedTelemetryOptions,
  priorReports: readonly RedactionReport[],
): Promise<WithRedactedTelemetryResult> {
  const reportContext = sanitizeReportContext(options.reportContext);
  const report = mergeReports([...priorReports, result.report]);
  let telemetry = mapRedactionReportToGenAIMetadata(report, options.telemetry);
  const finalReport = await invokeReportCallback(
    options,
    report,
    telemetry,
    reportContext,
  );
  if (finalReport !== report) {
    telemetry = mapRedactionReportToGenAIMetadata(
      finalReport,
      options.telemetry,
    );
  }

  return {
    ok: false,
    telemetry,
    report: finalReport,
    reportContext,
    warnings: finalReport.warnings,
    error: result.error,
  };
}

async function invokeReportCallback(
  options: WithRedactedTelemetryOptions,
  report: RedactionReport,
  telemetry: ReturnType<typeof mapRedactionReportToGenAIMetadata>,
  context: RedactedTelemetryReportContext,
): Promise<RedactionReport> {
  if (!options.onReport) {
    return report;
  }

  try {
    await options.onReport(report, telemetry, context);
    return report;
  } catch {
    return appendReportWarning(report, "report_callback_failed");
  }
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

function sanitizeReportContext(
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
  const telemetry = mapRedactionReportToGenAIMetadata(
    report,
    isRecord(options?.telemetry) ? options.telemetry : undefined,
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
