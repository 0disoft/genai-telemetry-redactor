import {
  createDetectorControl,
  type DetectorControl,
} from "./detector-control.js";
import { builtInMatcher } from "./built-in-detectors.js";
import {
  isSafeReason,
  resolveDetectors,
  scopedDetectors,
  safeReplacementReason,
  safeWarningReasonFields,
} from "./detector-policy.js";
import {
  resolveRedactionOperationOptions,
  type RedactionOperationOptions,
} from "./redaction-profile.js";
import {
  createFailure,
  createEmptyReport,
  createRedactionReport,
  type StepResult,
} from "./report.js";
import type {
  ContentScope,
  Detection,
  Detector,
  RedactionOptions,
  RedactionResult,
  RedactionWarning,
  ReplacementTokenPolicy,
} from "./types.js";
import {
  DEFAULT_MAX_STRING_LENGTH,
  deadlineFromOptions,
  type ExecutionBudget,
} from "./execution-budget.js";

export const defaultReplacementToken: ReplacementTokenPolicy = (reason) =>
  `[REDACTED:${safeReplacementReason(reason)}]`;

export async function redactText(
  input: string,
  operationOptions: RedactionOperationOptions = {},
): Promise<RedactionResult<string>> {
  const startedAtMs = Date.now();
  const resolved = resolveRedactionOperationOptions(operationOptions);
  if (!resolved.ok) {
    return createFailure(
      resolved.error.code,
      resolved.error.message,
      [{ code: resolved.error.code }],
      {},
      {
        nodesVisited: 1,
        stringCodeUnits: typeof input === "string" ? input.length : 0,
      },
    );
  }
  return redactTextWithBudget(input, resolved.value, undefined, startedAtMs);
}

export async function redactTextWithBudget(
  input: string,
  options: RedactionOptions,
  budget?: ExecutionBudget,
  startedAtMs = Date.now(),
  policyScope?: ContentScope,
  target: "content" | "key" = "content",
): Promise<RedactionResult<string>> {
  const result = await redactTextInternal(
    input,
    options,
    budget,
    startedAtMs,
    target === "key" ? undefined : policyScope,
    policyScope,
  );
  result.report.timings = {
    ...result.report.timings,
    nodesVisited: 1,
    stringCodeUnits: typeof input === "string" ? input.length : 0,
  };
  return result;
}

async function redactTextInternal(
  input: string,
  options: RedactionOptions,
  budget?: ExecutionBudget,
  startedAtMs = Date.now(),
  scope?: ContentScope,
  policyScope = scope,
): Promise<RedactionResult<string>> {
  const warnings: RedactionWarning[] = [];
  const totalDeadlineEpochMs =
    budget?.deadline ?? deadlineFromOptions(options, startedAtMs);
  let detectorRuns = 0;
  let detectorDurationMs = 0;
  if (typeof input !== "string") {
    warnings.push({ code: "invalid_redaction_input" });
    return createFailure(
      "invalid_redaction_input",
      "Redaction input must be a string.",
      warnings,
      {},
      timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
    );
  }

  if (isTotalDurationExceeded(totalDeadlineEpochMs)) {
    return totalDurationFailure(
      warnings,
      startedAtMs,
      detectorDurationMs,
      detectorRuns,
    );
  }

  const maxStringLength =
    options.limits?.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH;

  if (options.signal?.aborted) {
    warnings.push({ code: "redaction_aborted" });
    return createFailure(
      "redaction_aborted",
      "Redaction was aborted before content could be safely redacted.",
      warnings,
      {},
      timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
    );
  }

  if (input.length > maxStringLength) {
    warnings.push({ code: "max_string_length_exceeded" });
    return createFailure(
      "max_string_length_exceeded",
      "Input exceeded the configured redaction limit.",
      warnings,
      {},
      timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
    );
  }

  if (isTotalDurationExceeded(totalDeadlineEpochMs)) {
    return totalDurationFailure(
      warnings,
      startedAtMs,
      detectorDurationMs,
      detectorRuns,
    );
  }

  const base = budget
    ? (budget.detectorPlan ??= resolveDetectors(options))
    : resolveDetectors(options);
  const detectorResult = policyScope
    ? scopedDetectors(base, options.scopes?.[policyScope])
    : base;
  if (!detectorResult.ok) {
    warnings.push({
      code: detectorResult.error.code,
      ...(detectorResult.error.detectorId === undefined
        ? {}
        : { detectorId: detectorResult.error.detectorId }),
    });
    return createFailure(
      detectorResult.error.code,
      detectorResult.error.message,
      warnings,
      detectorResult.error.detectorId === undefined
        ? {}
        : { detectorId: detectorResult.error.detectorId },
    );
  }

  const detectors = detectorResult.value;
  const maxDetectors = options.limits?.maxDetectors;
  if (
    maxDetectors !== undefined &&
    detectors.length > Math.max(0, maxDetectors)
  ) {
    warnings.push({ code: "max_detectors_exceeded" });
    return createFailure(
      "max_detectors_exceeded",
      "Detector count exceeded the configured redaction limit.",
      warnings,
      {},
      timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
    );
  }

  // Reserve enough capacity for the entire pass before calling any detector.
  // Charge only dispatched calls, including when a detector fails early.
  if (
    budget &&
    budget.detectorRuns + detectors.length > budget.maxDetectorRuns
  ) {
    warnings.push({ code: "max_detector_runs_exceeded" });
    return createFailure(
      "max_detector_runs_exceeded",
      "Detector execution count exceeded the configured redaction limit.",
      warnings,
      {},
      timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
    );
  }

  const detections: Detection[] = [];

  for (const detector of detectors) {
    if (isTotalDurationExceeded(totalDeadlineEpochMs)) {
      return totalDurationFailure(
        warnings,
        startedAtMs,
        detectorDurationMs,
        detectorRuns,
      );
    }

    let detectorDetections: Detection[];
    const match =
      options.signal === undefined &&
      options.limits?.maxDetectorDurationMs === undefined
        ? builtInMatcher(detector)
        : undefined;
    let detectorControl: DetectorControl | undefined;
    const detectorStartedAtMs = Date.now();
    let detectorDurationRecorded = false;
    detectorRuns += 1;
    if (budget) budget.detectorRuns += 1;

    try {
      const remaining = Math.max(
        0,
        (budget?.remainingDetections ??
          options.limits?.maxTotalDetections ??
          Number.MAX_SAFE_INTEGER) - detections.length,
      );
      if (match) {
        detectorDetections = match(input);
        if (detectorDetections.length > remaining) {
          throw new DetectorRunError("max_total_detections_exceeded");
        }
      } else if (
        !options.signal &&
        options.limits?.maxDetectorDurationMs === undefined &&
        totalDeadlineEpochMs === undefined
      ) {
        // With no cancellation source or timer, an abort race cannot win.
        // Still isolate each custom call and validate every returned range.
        const output = await detector.detect(input, {
          detectorId: detector.id,
          inputLength: input.length,
          signal: new AbortController().signal,
          ...(scope ? { scope } : {}),
        });
        detectorDetections = normalizeDetectorOutput(output, remaining);
      } else {
        detectorControl = createDetectorControl(options, totalDeadlineEpochMs);
        detectorDetections = await runDetector(
          detector,
          input,
          detectorControl,
          remaining,
          scope,
        );
      }
      if (options.signal?.aborted)
        throw new DetectorRunError("redaction_aborted");
    } catch (error) {
      detectorDurationMs += Date.now() - detectorStartedAtMs;
      detectorDurationRecorded = true;
      const failureCode =
        error instanceof DetectorRunError ? error.code : "detector_failed";
      warnings.push({ code: failureCode, detectorId: detector.id });
      return createFailure(
        failureCode,
        detectorFailureMessage(failureCode),
        warnings,
        {
          detectorId: detector.id,
        },
        timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
      );
    } finally {
      if (!detectorDurationRecorded) {
        detectorDurationMs += Date.now() - detectorStartedAtMs;
      }
      detectorControl?.dispose();
    }

    if (isTotalDurationExceeded(totalDeadlineEpochMs)) {
      return totalDurationFailure(
        warnings,
        startedAtMs,
        detectorDurationMs,
        detectorRuns,
      );
    }

    for (const detection of detectorDetections) {
      if (!isValidDetection(input, detection)) {
        warnings.push({
          code: "invalid_detection_range",
          detectorId: detector.id,
          ...safeWarningReasonFields(detection.reason),
        });
        return createFailure(
          "invalid_detection_range",
          "A detector returned an invalid range.",
          warnings,
          {
            detectorId: detector.id,
          },
          timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
        );
      }

      if (!isSafeReason(detection.reason)) {
        warnings.push({
          code: "invalid_redaction_reason",
          detectorId: detector.id,
        });
        return createFailure(
          "invalid_redaction_reason",
          "A detector returned an unsafe redaction reason.",
          warnings,
          {
            detectorId: detector.id,
          },
          timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
        );
      }

      detections.push(detection);
    }
  }

  if (budget) budget.remainingDetections -= detections.length;
  if (detections.length === 0) {
    if (isTotalDurationExceeded(totalDeadlineEpochMs)) {
      return totalDurationFailure(
        warnings,
        startedAtMs,
        detectorDurationMs,
        detectorRuns,
      );
    }
    return {
      ok: true,
      value: input,
      warnings,
      report: createEmptyReport(
        warnings,
        timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
      ),
    };
  }
  const selectedDetectionsResult = selectNonOverlappingDetections(
    detections,
    warnings,
    timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
  );
  if (!selectedDetectionsResult.ok) {
    return selectedDetectionsResult;
  }

  const selectedDetections = selectedDetectionsResult.value;
  if (budget?.audit) {
    for (const { start, end, reason } of selectedDetections) {
      const range = [start, end, reason].join("/");
      budget.audit.edits.add(budget.audit.path + "|" + range);
      budget.audit.ranges.push(range);
    }
  }
  const replacement = options.replacement ?? defaultReplacementToken;
  const redaction = applyRedactions(
    input,
    selectedDetections,
    replacement,
    warnings,
    timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
    options.signal,
  );
  if (!redaction.ok) {
    return redaction;
  }
  if (isTotalDurationExceeded(totalDeadlineEpochMs)) {
    return totalDurationFailure(
      warnings,
      startedAtMs,
      detectorDurationMs,
      detectorRuns,
    );
  }

  const report = createRedactionReport(
    selectedDetections.map((detection) => detection.reason),
    warnings,
    timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
  );

  return {
    ok: true,
    value: redaction.value,
    report,
    warnings,
  };
}

class DetectorRunError extends Error {
  constructor(
    readonly code:
      | "detector_timeout"
      | "max_total_detections_exceeded"
      | "max_total_duration_exceeded"
      | "redaction_aborted",
  ) {
    super(code);
  }
}

async function runDetector(
  detector: Detector,
  input: string,
  control: DetectorControl,
  maxDetections: number,
  scope?: ContentScope,
): Promise<Detection[]> {
  if (control.signal.aborted) {
    throw new DetectorRunError(control.failureCode());
  }

  let removeAbortListener = () => undefined;
  const abortPromise = new Promise<never>((_, reject) => {
    const abort = () => {
      reject(new DetectorRunError(control.failureCode()));
    };
    control.signal.addEventListener("abort", abort, { once: true });
    removeAbortListener = () => {
      control.signal.removeEventListener("abort", abort);
    };
  });

  try {
    if (control.signal.aborted) {
      throw new DetectorRunError(control.failureCode());
    }

    // Capture synchronous throws too, so an abort during setup is always observed.
    const detectPromise = new Promise<Detection[]>((resolve) => {
      resolve(
        detector.detect(input, {
          detectorId: detector.id,
          inputLength: input.length,
          signal: control.signal,
          ...(scope ? { scope } : {}),
          ...(control.deadlineEpochMs === undefined
            ? {}
            : { deadlineEpochMs: control.deadlineEpochMs }),
        }),
      );
    });
    let output: Detection[];
    try {
      output = await Promise.race([abortPromise, detectPromise]);
    } catch (error) {
      if (control.signal.aborted) throw error;
      control.checkDeadline();
      if (control.signal.aborted) {
        throw new DetectorRunError(control.failureCode());
      }
      throw error;
    }
    control.checkDeadline();
    if (control.signal.aborted) {
      throw new DetectorRunError(control.failureCode());
    }

    return normalizeDetectorOutput(output, maxDetections);
  } finally {
    removeAbortListener();
  }
}

function normalizeDetectorOutput(
  output: unknown,
  maxDetections: number,
): Detection[] {
  if (!Array.isArray(output) || output.length > maxDetections) {
    if (Array.isArray(output) && output.length > maxDetections) {
      throw new DetectorRunError("max_total_detections_exceeded");
    }
    throw new Error("invalid detector output");
  }

  const normalized: Detection[] = [];
  for (let index = 0; index < output.length; index += 1) {
    const itemDescriptor = Object.getOwnPropertyDescriptor(output, index);
    if (!itemDescriptor || !("value" in itemDescriptor)) {
      throw new Error("invalid detector output");
    }

    const item = itemDescriptor.value;
    if (typeof item !== "object" || item === null) {
      throw new Error("invalid detector output");
    }

    const descriptors = Object.getOwnPropertyDescriptors(item);
    const reason = ownDataPropertyValue(descriptors, "reason");
    const start = ownDataPropertyValue(descriptors, "start");
    const end = ownDataPropertyValue(descriptors, "end");
    normalized.push({
      reason: reason as Detection["reason"],
      start: start as number,
      end: end as number,
    });
  }

  return normalized;
}

function ownDataPropertyValue(
  descriptors: PropertyDescriptorMap,
  key: string,
): unknown {
  const descriptor = descriptors[key];
  if (!descriptor || !("value" in descriptor)) {
    throw new Error("invalid detector output");
  }

  return descriptor.value;
}

function detectorFailureMessage(
  code:
    | "detector_failed"
    | "detector_timeout"
    | "max_total_detections_exceeded"
    | "max_total_duration_exceeded"
    | "redaction_aborted",
): string {
  switch (code) {
    case "detector_timeout":
      return "A detector timed out before content could be safely redacted.";
    case "max_total_duration_exceeded":
      return "Redaction exceeded the configured total operation duration.";
    case "max_total_detections_exceeded":
      return "Detection count exceeded the configured redaction limit.";
    case "redaction_aborted":
      return "Redaction was aborted before content could be safely redacted.";
    case "detector_failed":
      return "A detector failed before content could be safely redacted.";
  }
}

export function isValidDetection(input: string, detection: Detection): boolean {
  return (
    Number.isInteger(detection.start) &&
    Number.isInteger(detection.end) &&
    detection.start >= 0 &&
    detection.end <= input.length &&
    detection.start < detection.end &&
    isUtf16Boundary(input, detection.start) &&
    isUtf16Boundary(input, detection.end)
  );
}

function isUtf16Boundary(input: string, index: number): boolean {
  if (index === 0 || index === input.length) {
    return true;
  }

  const previous = input.charCodeAt(index - 1);
  const current = input.charCodeAt(index);
  return !(isHighSurrogate(previous) && isLowSurrogate(current));
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

function selectNonOverlappingDetections(
  detections: Detection[],
  warnings: RedactionWarning[],
  timings: ReturnType<typeof timingMetrics>,
): StepResult<Detection[]> {
  const sorted = detections.sort((left, right) => {
    if (left.start !== right.start) {
      return left.start - right.start;
    }

    return right.end - left.end;
  });

  const selected: Detection[] = [];
  let lastEnd = -1;
  let lastStart = -1;

  for (const detection of sorted) {
    if (detection.start < lastEnd) {
      warnings.push({
        code: "overlapping_detection",
        ...safeWarningReasonFields(detection.reason),
      });

      if (detection.start === lastStart) {
        continue;
      }

      return createFailure(
        "overlapping_detection",
        "Overlapping detector ranges could not be safely resolved.",
        warnings,
        {},
        timings,
      );
    }

    selected.push(detection);
    lastStart = detection.start;
    lastEnd = detection.end;
  }

  return { ok: true, value: selected };
}

function applyRedactions(
  input: string,
  detections: readonly Detection[],
  replacement: ReplacementTokenPolicy,
  warnings: RedactionWarning[],
  timings: ReturnType<typeof timingMetrics>,
  signal?: AbortSignal,
): StepResult<string> {
  let output = "";
  let cursor = 0;

  for (const detection of detections) {
    output += input.slice(cursor, detection.start);
    try {
      output += replacement(detection.reason);
    } catch {
      warnings.push({ code: "replacement_failed" });
      return createFailure(
        "replacement_failed",
        "Replacement token generation failed before content could be safely redacted.",
        warnings,
        {},
        timings,
      );
    }
    if (signal?.aborted) {
      warnings.push({ code: "redaction_aborted" });
      return createFailure(
        "redaction_aborted",
        "Redaction was aborted during replacement.",
        warnings,
        {},
        timings,
      );
    }
    cursor = detection.end;
  }

  output += input.slice(cursor);
  return { ok: true, value: output };
}

function timingMetrics(
  startedAtMs: number,
  detectorDurationMs: number,
  detectorRuns: number,
) {
  return {
    durationMs: Date.now() - startedAtMs,
    detectorDurationMs,
    detectorRuns,
  };
}

function isTotalDurationExceeded(deadlineEpochMs: number | undefined): boolean {
  return deadlineEpochMs !== undefined && Date.now() >= deadlineEpochMs;
}

function totalDurationFailure<T>(
  warnings: RedactionWarning[],
  startedAtMs: number,
  detectorDurationMs: number,
  detectorRuns: number,
): RedactionResult<T> {
  warnings.push({ code: "max_total_duration_exceeded" });
  return createFailure(
    "max_total_duration_exceeded",
    "Redaction exceeded the configured total operation duration.",
    warnings,
    {},
    timingMetrics(startedAtMs, detectorDurationMs, detectorRuns),
  );
}
