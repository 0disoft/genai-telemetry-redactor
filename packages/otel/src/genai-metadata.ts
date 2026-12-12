import {
  BUILT_IN_REASON_KEYS,
  SAFE_WARNING_CODES,
  fields,
  validated,
} from "./attributes.js";
import type { RedactionReport } from "../../core/src/index.js";
import type {
  OtelGenAIAttributeMap,
  OtelGenAIMetadata,
  OtelGenAIMetadataOptions,
} from "./types.js";
import {
  OTEL_GENAI_SEMCONV_LABEL,
  OTEL_GENAI_SEMCONV_SOURCE,
  OTEL_GENAI_SEMCONV_STATUS,
} from "./semconv.js";

export function mapRedactionReportToGenAIMetadata(
  report: RedactionReport,
  options: OtelGenAIMetadataOptions = {},
): OtelGenAIMetadata {
  try {
    return mapRedactionReportToGenAIMetadataInternal(report, options);
  } catch {
    return failedMapperMetadata();
  }
}

function mapRedactionReportToGenAIMetadataInternal(
  report: RedactionReport,
  options: OtelGenAIMetadataOptions,
): OtelGenAIMetadata {
  const droppedMetadataKeys: string[] = [];
  const redactionStatus = safeRedactionStatus(
    report.status,
    droppedMetadataKeys,
  );
  const attributes: OtelGenAIAttributeMap = {
    "genai_redactor.otel.genai.semconv.label": safeLabelOrDefault(
      options.conventionLabel,
      OTEL_GENAI_SEMCONV_LABEL,
    ),
    "genai_redactor.otel.genai.semconv.status": OTEL_GENAI_SEMCONV_STATUS,
    "genai_redactor.otel.genai.semconv.source": OTEL_GENAI_SEMCONV_SOURCE,
    "genai_redactor.content_capture.enabled": false,
    "genai_redactor.redaction.status": redactionStatus,
    "genai_redactor.redaction.total_count": nonNegativeInteger(
      report.totalRedactions,
    ),
  };
  for (const { key, source, read } of fields) {
    const value = read(options, report);
    if (value === undefined) continue;
    const safe = validated(key, value);
    if (safe === undefined) droppedMetadataKeys.push(source);
    else attributes[key] = safe;
  }

  if ((options as { captureContent?: unknown }).captureContent === true) {
    droppedMetadataKeys.push("captureContent");
  }

  const reasonCounts = safeReasonCounts(report.countsByReason);
  for (const [reason, count] of Object.entries(reasonCounts)) {
    attributes[`genai_redactor.redaction.reason_count.${reason}`] = count;
  }

  const warningCodes = uniqueSortedWarningCodes(report, droppedMetadataKeys);
  if (warningCodes.length > 0) {
    attributes["genai_redactor.redaction.warning_codes"] = warningCodes;
  }

  if (droppedMetadataKeys.length > 0) {
    attributes["genai_redactor.redaction.metadata_dropped_count"] =
      droppedMetadataKeys.length;
  }

  return {
    attributes,
    droppedMetadataKeys,
  };
}

function failedMapperMetadata(): OtelGenAIMetadata {
  return {
    attributes: {
      "genai_redactor.otel.genai.semconv.label": OTEL_GENAI_SEMCONV_LABEL,
      "genai_redactor.otel.genai.semconv.status": OTEL_GENAI_SEMCONV_STATUS,
      "genai_redactor.otel.genai.semconv.source": OTEL_GENAI_SEMCONV_SOURCE,
      "genai_redactor.content_capture.enabled": false,
      "genai_redactor.redaction.status": "failed",
      "genai_redactor.redaction.total_count": 0,
      "genai_redactor.redaction.metadata_dropped_count": 1,
    },
    droppedMetadataKeys: ["mapperInput"],
  };
}

function safeLabelOrDefault(value: string | undefined, fallback: string) {
  if (!value) {
    return fallback;
  }

  return validated("genai_redactor.otel.genai.semconv.label", value) ===
    undefined
    ? fallback
    : value;
}

function nonNegativeInteger(value: number) {
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
    return 0;
  }

  return Math.trunc(value);
}

function safeReasonCounts(countsByReason: Record<string, number>) {
  const counts: Record<string, number> = {};

  for (const [reason, count] of Object.entries(countsByReason)) {
    const key = BUILT_IN_REASON_KEYS.has(reason) ? reason : "custom";
    counts[key] = Math.min(
      Number.MAX_SAFE_INTEGER,
      (counts[key] ?? 0) + nonNegativeInteger(count),
    );
  }

  return counts;
}

function safeRedactionStatus(
  value: unknown,
  droppedMetadataKeys: string[],
): RedactionReport["status"] {
  const status = validated("genai_redactor.redaction.status", value);
  if (status === "unchanged" || status === "redacted" || status === "failed")
    return status;

  droppedMetadataKeys.push("report.status");
  return "failed";
}

function uniqueSortedWarningCodes(
  report: RedactionReport,
  droppedMetadataKeys: string[],
) {
  const safeCodes: string[] = [];
  let dropped = false;

  for (const warning of report.warnings) {
    const code: unknown =
      warning !== null && typeof warning === "object"
        ? Object.getOwnPropertyDescriptor(warning, "code")?.value
        : undefined;
    if (typeof code === "string" && SAFE_WARNING_CODES.has(code)) {
      safeCodes.push(code);
    } else {
      dropped = true;
    }
  }

  if (dropped) {
    droppedMetadataKeys.push("report.warnings");
  }

  return Array.from(new Set(safeCodes)).sort();
}
