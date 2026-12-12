import {
  createFailure,
  createRedactionReportAccumulator,
  type RedactionReportAccumulator,
} from "./report.js";
import {
  resolveRedactionOperationOptions,
  type RedactionOperationOptions,
} from "./redaction-profile.js";
import { redactText } from "./redact-text.js";
import type {
  RedactionOptions,
  RedactionResult,
  RedactionWarning,
  SafeRedactionError,
} from "./types.js";

const DEFAULT_MAX_OBJECT_DEPTH = 16;
const DEFAULT_MAX_OBJECT_KEYS = 1_000;
const DEFAULT_MAX_ARRAY_LENGTH = 1_000;
const DEFAULT_MAX_TOTAL_NODES = 10_000;
const DEFAULT_MAX_TOTAL_STRING_LENGTH = 1_000_000;
const DEFAULT_MAX_TOTAL_DETECTIONS = 10_000;
const DEFAULT_MAX_DETECTOR_RUNS = 50_000;

type JsonLikeRecord = Record<string, unknown>;

type TraversalState = {
  options: RedactionOptions;
  warnings: RedactionWarning[];
  reportAccumulator: RedactionReportAccumulator;
  seen: WeakSet<object>;
  completed: WeakMap<object, { clone: unknown; height: number }>;
  deepestObject: number;
  startedAtMs: number;
  totalDeadlineEpochMs: number | undefined;
  limits: Required<
    Pick<
      NonNullable<RedactionOptions["limits"]>,
      | "maxObjectDepth"
      | "maxObjectKeys"
      | "maxArrayLength"
      | "maxTotalNodes"
      | "maxTotalStringLength"
      | "maxTotalDetections"
      | "maxDetectors"
      | "maxDetectorRuns"
    >
  >;
  totalNodes: number;
  totalStringLength: number;
  totalDetections: number;
  detectorRuns: number;
};

export async function redactJsonLike<T>(
  input: T,
  operationOptions: RedactionOperationOptions = {},
): Promise<RedactionResult<T>> {
  const warnings: RedactionWarning[] = [];
  const optionsResult = resolveRedactionOperationOptions(operationOptions);
  if (!optionsResult.ok) {
    warnings.push({ code: optionsResult.error.code });
    return createFailure(
      optionsResult.error.code,
      optionsResult.error.message,
      warnings,
    );
  }

  const options = optionsResult.value;
  const startedAtMs = Date.now();
  const state: TraversalState = {
    options,
    warnings,
    reportAccumulator: createRedactionReportAccumulator(),
    seen: new WeakSet<object>(),
    completed: new WeakMap(),
    deepestObject: 0,
    startedAtMs,
    totalDeadlineEpochMs: totalDeadlineEpochMsFromOptions(startedAtMs, options),
    limits: {
      maxObjectDepth:
        options.limits?.maxObjectDepth ?? DEFAULT_MAX_OBJECT_DEPTH,
      maxObjectKeys: options.limits?.maxObjectKeys ?? DEFAULT_MAX_OBJECT_KEYS,
      maxArrayLength:
        options.limits?.maxArrayLength ?? DEFAULT_MAX_ARRAY_LENGTH,
      maxTotalNodes: options.limits?.maxTotalNodes ?? DEFAULT_MAX_TOTAL_NODES,
      maxTotalStringLength:
        options.limits?.maxTotalStringLength ?? DEFAULT_MAX_TOTAL_STRING_LENGTH,
      maxTotalDetections:
        options.limits?.maxTotalDetections ?? DEFAULT_MAX_TOTAL_DETECTIONS,
      maxDetectors: options.limits?.maxDetectors ?? Number.MAX_SAFE_INTEGER,
      maxDetectorRuns:
        options.limits?.maxDetectorRuns ?? DEFAULT_MAX_DETECTOR_RUNS,
    },
    totalNodes: 0,
    totalStringLength: 0,
    totalDetections: 0,
    detectorRuns: 0,
  };

  try {
    const value = await visit(input, "$", 0, state);
    if (!value.ok) {
      return value;
    }

    const report = withTraversalTiming(
      state.reportAccumulator.snapshot(),
      state,
    );
    return {
      ok: true,
      value: value.value as T,
      report,
      warnings: report.warnings,
    };
  } catch {
    state.warnings.push({ code: "unsupported_json_like", path: "$" });
    return createTraversalFailure(
      state,
      "unsupported_json_like",
      "JSON-like input could not be safely inspected.",
    );
  }
}

export function redactToolArguments(
  input: unknown,
  options: RedactionOperationOptions = {},
): Promise<RedactionResult<unknown>> {
  return redactJsonLike(input, options);
}

async function visit(
  value: unknown,
  path: string,
  depth: number,
  state: TraversalState,
): Promise<RedactionResult<unknown>> {
  if (isTotalDurationExceeded(state)) {
    state.warnings.push({ code: "max_total_duration_exceeded", path });
    return createTraversalFailure(
      state,
      "max_total_duration_exceeded",
      "Redaction exceeded the configured total operation duration.",
    );
  }

  state.totalNodes += 1;
  if (state.totalNodes > state.limits.maxTotalNodes) {
    state.warnings.push({ code: "max_total_nodes_exceeded", path });
    return createTraversalFailure(
      state,
      "max_total_nodes_exceeded",
      "Node count exceeded the configured redaction limit.",
    );
  }

  if (typeof value === "string") {
    state.totalStringLength += value.length;
    if (state.totalStringLength > state.limits.maxTotalStringLength) {
      state.warnings.push({
        code: "max_total_string_length_exceeded",
        path,
      });
      return createTraversalFailure(
        state,
        "max_total_string_length_exceeded",
        "Total string length exceeded the configured redaction limit.",
      );
    }

    const runBudget = countDetectorRunsForPath(state, path);
    if (!runBudget.ok) {
      return runBudget;
    }

    const result = await redactText(value, optionsForCurrentBudget(state));
    if (!result.ok) {
      state.reportAccumulator.add(result.report);
      return createTraversalFailure(
        state,
        result.error.code,
        result.error.message,
        result.error.detectorId ? { detectorId: result.error.detectorId } : {},
      );
    }

    state.totalDetections += result.report.totalRedactions;
    if (state.totalDetections > state.limits.maxTotalDetections) {
      state.reportAccumulator.add(result.report);
      state.warnings.push({ code: "max_total_detections_exceeded", path });
      return createTraversalFailure(
        state,
        "max_total_detections_exceeded",
        "Detection count exceeded the configured redaction limit.",
      );
    }

    state.reportAccumulator.add(result.report);
    return {
      ok: true,
      value: result.value,
      report: result.report,
      warnings: result.warnings,
    };
  }

  if (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return unchanged(value, state);
  }

  if (typeof value !== "object") {
    state.warnings.push({ code: "unsupported_json_like", path });
    return createTraversalFailure(
      state,
      "unsupported_json_like",
      "Only JSON-serializable values can be safely traversed.",
    );
  }

  if (state.seen.has(value)) {
    state.warnings.push({ code: "circular_reference", path });
    return createTraversalFailure(
      state,
      "circular_reference",
      "Circular reference encountered before content could be safely redacted.",
    );
  }

  const completed = state.completed.get(value);
  // A shared subtree may be attached farther from the root on this path.
  const deepest = depth + (completed?.height ?? 0);
  if (deepest >= state.limits.maxObjectDepth) {
    state.warnings.push({ code: "max_object_depth_exceeded", path });
    return createTraversalFailure(
      state,
      "max_object_depth_exceeded",
      "Object depth exceeded the configured redaction limit.",
    );
  }

  if (completed !== undefined) {
    state.deepestObject = Math.max(state.deepestObject, deepest);
    return unchanged(completed.clone, state);
  }

  const previousDeepest = state.deepestObject;
  state.deepestObject = depth;
  state.seen.add(value);
  try {
    let result: RedactionResult<unknown[] | JsonLikeRecord>;
    if (Array.isArray(value)) {
      result = await visitArray(value, path, depth, state);
    } else if (!isPlainObject(value)) {
      state.warnings.push({ code: "unsupported_json_like", path });
      return createTraversalFailure(
        state,
        "unsupported_json_like",
        "Only plain JSON-like objects can be safely traversed.",
      );
    } else {
      result = await visitObject(value as JsonLikeRecord, path, depth, state);
    }

    if (result.ok) {
      state.completed.set(value, {
        clone: result.value,
        height: state.deepestObject - depth,
      });
    }

    return result;
  } finally {
    state.deepestObject = Math.max(previousDeepest, state.deepestObject);
    state.seen.delete(value);
  }
}

function countDetectorRuns(options: RedactionOptions): number {
  const builtInDetectorCount =
    options.builtInDetectors === false
      ? 0
      : (options.builtInDetectors?.length ?? 4);
  return builtInDetectorCount + (options.detectors?.length ?? 0);
}

function countDetectorRunsForPath(
  state: TraversalState,
  path: string,
): RedactionResult<void> {
  if (isTotalDurationExceeded(state)) {
    state.warnings.push({ code: "max_total_duration_exceeded", path });
    return createTraversalFailure(
      state,
      "max_total_duration_exceeded",
      "Redaction exceeded the configured total operation duration.",
    );
  }

  const detectorRunCount = countDetectorRuns(state.options);
  if (detectorRunCount > state.limits.maxDetectors) {
    state.warnings.push({ code: "max_detectors_exceeded", path });
    return createTraversalFailure(
      state,
      "max_detectors_exceeded",
      "Detector count exceeded the configured redaction limit.",
    );
  }

  state.detectorRuns += detectorRunCount;
  if (state.detectorRuns > state.limits.maxDetectorRuns) {
    state.warnings.push({ code: "max_detector_runs_exceeded", path });
    return createTraversalFailure(
      state,
      "max_detector_runs_exceeded",
      "Detector execution count exceeded the configured redaction limit.",
    );
  }

  const report = state.reportAccumulator.snapshot();
  return {
    ok: true,
    value: undefined,
    report,
    warnings: report.warnings,
  };
}

async function visitArray(
  value: readonly unknown[],
  path: string,
  depth: number,
  state: TraversalState,
): Promise<RedactionResult<unknown[]>> {
  if (value.length > state.limits.maxArrayLength) {
    state.warnings.push({ code: "max_array_length_exceeded", path });
    return createTraversalFailure(
      state,
      "max_array_length_exceeded",
      "Array length exceeded the configured redaction limit.",
    );
  }

  const next: unknown[] = [];
  for (const [index, item] of value.entries()) {
    const result = await visit(item, `${path}[${index}]`, depth + 1, state);
    if (!result.ok) {
      return result;
    }

    next.push(result.value);
  }

  return unchanged(next, state);
}

async function visitObject(
  value: JsonLikeRecord,
  path: string,
  depth: number,
  state: TraversalState,
): Promise<RedactionResult<JsonLikeRecord>> {
  const keys = Reflect.ownKeys(value);
  if (keys.length > state.limits.maxObjectKeys) {
    state.warnings.push({ code: "max_object_keys_exceeded", path });
    return createTraversalFailure(
      state,
      "max_object_keys_exceeded",
      "Object key count exceeded the configured redaction limit.",
    );
  }

  if (keys.some((key) => typeof key !== "string")) {
    state.warnings.push({ code: "unsupported_json_like", path });
    return createTraversalFailure(
      state,
      "unsupported_json_like",
      "JSON-like objects cannot contain symbol keys.",
    );
  }

  const descriptors = Object.getOwnPropertyDescriptors(value);

  const next: JsonLikeRecord =
    Object.getPrototypeOf(value) === null ? Object.create(null) : {};
  for (const [index, key] of (keys as string[]).entries()) {
    const safeChildPath = `${path}.{${index}}`;
    const descriptor = descriptors[key];
    if (
      descriptor === undefined ||
      !descriptor.enumerable ||
      !("value" in descriptor)
    ) {
      state.warnings.push({
        code: "unsupported_json_like",
        path: safeChildPath,
      });
      return createTraversalFailure(
        state,
        "unsupported_json_like",
        "JSON-like objects must contain enumerable data properties only.",
      );
    }

    state.totalStringLength += key.length;
    if (state.totalStringLength > state.limits.maxTotalStringLength) {
      state.warnings.push({
        code: "max_total_string_length_exceeded",
        path: safeChildPath,
      });
      return createTraversalFailure(
        state,
        "max_total_string_length_exceeded",
        "Total string length exceeded the configured redaction limit.",
      );
    }

    const keyRunBudget = countDetectorRunsForPath(state, safeChildPath);
    if (!keyRunBudget.ok) {
      return keyRunBudget;
    }

    const keySafety = await redactText(key, optionsForCurrentBudget(state));
    if (!keySafety.ok) {
      state.reportAccumulator.add(keySafety.report);
      state.warnings.push({ code: keySafety.error.code, path: safeChildPath });
      return createTraversalFailure(
        state,
        keySafety.error.code,
        keySafety.error.message,
        keySafety.error.detectorId
          ? { detectorId: keySafety.error.detectorId }
          : {},
      );
    }

    if (keySafety.report.totalRedactions > 0 || keySafety.value !== key) {
      state.warnings.push({ code: "unsafe_object_key", path: safeChildPath });
      return createTraversalFailure(
        state,
        "unsafe_object_key",
        "Object keys that look content-bearing cannot be safely preserved.",
      );
    }

    const result = await visit(
      descriptor.value,
      safeChildPath,
      depth + 1,
      state,
    );
    if (!result.ok) {
      return result;
    }

    Object.defineProperty(next, key, {
      configurable: true,
      enumerable: true,
      value: result.value,
      writable: true,
    });
  }

  return unchanged(next, state);
}

function unchanged<T>(value: T, state: TraversalState): RedactionResult<T> {
  const report = withTraversalTiming(state.reportAccumulator.snapshot(), state);
  return {
    ok: true,
    value,
    report,
    warnings: report.warnings,
  };
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function createTraversalFailure<T>(
  state: TraversalState,
  code: SafeRedactionError["code"],
  message: string,
  fields: Pick<SafeRedactionError, "detectorId"> = {},
): RedactionResult<T> {
  state.reportAccumulator.addWarnings(state.warnings);
  state.reportAccumulator.markFailed();
  const report = withTraversalTiming(state.reportAccumulator.snapshot(), state);

  return {
    ok: false,
    report,
    warnings: report.warnings,
    error: {
      code,
      message,
      ...fields,
    },
  };
}

function withTraversalTiming(
  report: ReturnType<RedactionReportAccumulator["snapshot"]>,
  state: TraversalState,
) {
  return {
    ...report,
    timings: {
      ...report.timings,
      durationMs: Date.now() - state.startedAtMs,
      detectorRuns: state.detectorRuns,
      nodesVisited: state.totalNodes,
      stringCodeUnits: state.totalStringLength,
    },
  };
}

function totalDeadlineEpochMsFromOptions(
  startedAtMs: number,
  options: RedactionOptions,
): number | undefined {
  const maxTotalDurationMs = options.limits?.maxTotalDurationMs;
  return maxTotalDurationMs === undefined
    ? undefined
    : startedAtMs + Math.max(0, maxTotalDurationMs);
}

function remainingTotalDurationMs(state: TraversalState): number | undefined {
  return state.totalDeadlineEpochMs === undefined
    ? undefined
    : Math.max(0, state.totalDeadlineEpochMs - Date.now());
}

function isTotalDurationExceeded(state: TraversalState): boolean {
  const remainingMs = remainingTotalDurationMs(state);
  return remainingMs !== undefined && remainingMs <= 0;
}

function optionsForCurrentBudget(state: TraversalState): RedactionOptions {
  const remainingMs = remainingTotalDurationMs(state);
  if (remainingMs === undefined) {
    return state.options;
  }

  return {
    ...state.options,
    limits: {
      ...state.options.limits,
      maxTotalDurationMs: remainingMs,
    },
  };
}
