import type { RedactionReport } from "../../core/src/index.js";
import type { OtelGenAIMetadataOptions } from "./types.js";
import { ALL_BUILT_INS } from "../../core/src/built-in-detectors.js";

import { REDACTION_WARNING_CODES } from "../../core/src/warning-codes.js";
import { isSafeTelemetryLabel } from "../../core/src/safe-label.js";
import {
  OTEL_GENAI_SEMCONV_STATUS,
  OTEL_GENAI_SEMCONV_SOURCE,
} from "./semconv.js";
export const BUILT_IN_REASON_KEYS = new Set<string>([
  ...ALL_BUILT_INS,
  "field",
  "omitted",
]);
export const SAFE_WARNING_CODES = new Set<string>(REDACTION_WARNING_CODES);

type Kind = "label" | "count" | "duration";
type Field = {
  key: string;
  kind: Kind;
  source: string;
  read: (options: OtelGenAIMetadataOptions, report: RedactionReport) => unknown;
};
export const fields: readonly Field[] = [
  {
    key: "gen_ai.operation.name",
    kind: "label",
    source: "operationName",
    read: (options, report) => options.operationName,
  },
  {
    key: "gen_ai.provider.name",
    kind: "label",
    source: "providerName",
    read: (options, report) => options.providerName,
  },
  {
    key: "gen_ai.request.model",
    kind: "label",
    source: "requestModel",
    read: (options, report) => options.requestModel,
  },
  {
    key: "gen_ai.response.model",
    kind: "label",
    source: "responseModel",
    read: (options, report) => options.responseModel,
  },
  {
    key: "error.type",
    kind: "label",
    source: "errorClass",
    read: (options, report) => options.errorClass,
  },
  {
    key: "genai_redactor.operation.duration_ms",
    kind: "duration",
    source: "latencyMs",
    read: (options, report) => options.latencyMs,
  },
  {
    key: "genai_redactor.redaction.duration_ms",
    kind: "duration",
    source: "report.timings.durationMs",
    read: (options, report) => report.timings?.durationMs,
  },
  {
    key: "genai_redactor.redaction.detector_duration_ms",
    kind: "duration",
    source: "report.timings.detectorDurationMs",
    read: (options, report) => report.timings?.detectorDurationMs,
  },
  {
    key: "genai_redactor.redaction.detector_runs",
    kind: "count",
    source: "report.timings.detectorRuns",
    read: (options, report) => report.timings?.detectorRuns,
  },
  {
    key: "gen_ai.usage.input_tokens",
    kind: "count",
    source: "tokenUsage.inputTokens",
    read: (options, report) => options.tokenUsage?.inputTokens,
  },
  {
    key: "gen_ai.usage.output_tokens",
    kind: "count",
    source: "tokenUsage.outputTokens",
    read: (options, report) => options.tokenUsage?.outputTokens,
  },
  {
    key: "genai_redactor.usage.total_tokens",
    kind: "count",
    source: "tokenUsage.totalTokens",
    read: (options, report) => options.tokenUsage?.totalTokens,
  },
  {
    key: "genai_redactor.stream.peak_active_parts",
    kind: "count",
    source: "report.timings.stream.peakActiveParts",
    read: (_, report) => report.timings?.stream?.peakActiveParts,
  },
  {
    key: "genai_redactor.stream.peak_retained_length",
    kind: "count",
    source: "report.timings.stream.peakRetainedLength",
    read: (_, report) => report.timings?.stream?.peakRetainedLength,
  },
  {
    key: "genai_redactor.stream.peak_pending_output_length",
    kind: "count",
    source: "report.timings.stream.peakPendingOutputLength",
    read: (_, report) => report.timings?.stream?.peakPendingOutputLength,
  },
  {
    key: "genai_redactor.stream.completed_parts",
    kind: "count",
    source: "report.timings.stream.completedParts",
    read: (_, report) => report.timings?.stream?.completedParts,
  },
  {
    key: "genai_redactor.stream.first_output_ready_ms",
    kind: "duration",
    source: "report.timings.stream.firstOutputReadyMs",
    read: (_, report) => report.timings?.stream?.firstOutputReadyMs,
  },
  {
    key: "genai_redactor.stream.provider_wait_ms",
    kind: "duration",
    source: "report.timings.stream.providerWaitMs",
    read: (_, report) => report.timings?.stream?.providerWaitMs,
  },
  {
    key: "genai_redactor.stream.tool_processing_ms",
    kind: "duration",
    source: "report.timings.stream.toolProcessingMs",
    read: (_, report) => report.timings?.stream?.toolProcessingMs,
  },
];
const kinds = new Map<string, Kind>(fields.map(({ key, kind }) => [key, kind]));
kinds.set("genai_redactor.otel.genai.semconv.label", "label");
kinds.set("genai_redactor.redaction.total_count", "count");
kinds.set("genai_redactor.redaction.metadata_dropped_count", "count");
for (const reason of [...BUILT_IN_REASON_KEYS, "custom"])
  kinds.set("genai_redactor.redaction.reason_count." + reason, "count");

export function validated(key: string, value: unknown) {
  const kind = kinds.get(key);
  if (kind === "label" && isSafeTelemetryLabel(value)) return value;
  if (typeof value === "number" && value >= 0) {
    if (kind === "count" && Number.isSafeInteger(value)) return value;
    if (kind === "duration" && Number.isFinite(value)) return value;
  }
  switch (key) {
    case "genai_redactor.content_capture.enabled":
      return value === false ? false : undefined;
    case "genai_redactor.otel.genai.semconv.source":
      return value === OTEL_GENAI_SEMCONV_SOURCE ? value : undefined;
    case "genai_redactor.otel.genai.semconv.status":
      return value === OTEL_GENAI_SEMCONV_STATUS ? value : undefined;
    case "genai_redactor.redaction.status":
      return value === "redacted" || value === "unchanged" || value === "failed"
        ? value
        : undefined;
    case "genai_redactor.redaction.warning_codes": {
      if (!Array.isArray(value) || value.length > SAFE_WARNING_CODES.size)
        return;
      const warnings: string[] = [];
      const length = value.length;
      for (let i = 0; i < length; i++) {
        const code = Object.getOwnPropertyDescriptor(value, i)?.value;
        if (typeof code !== "string" || !SAFE_WARNING_CODES.has(code)) return;
        warnings.push(code);
      }
      return warnings;
    }
  }
}
