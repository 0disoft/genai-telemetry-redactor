import type { Redacted } from "./types.js";
import {
  matchingRules,
  ruleIndex,
  terminalAction,
  type RuleCursor,
} from "./structural-policy.js";
import {
  createFailure,
  stepSuccess,
  type StepResult,
  createRedactionReportAccumulator,
  type RedactionReportAccumulator,
} from "./report.js";
import {
  resolveRedactionOperationOptions,
  type RedactionOperationOptions,
  type ShapePreservingOptions,
} from "./redaction-profile.js";
import { redactTextWithBudget } from "./redact-text.js";
import type {
  RedactionOptions,
  RedactionReport,
  ContentScope,
  FieldRule,
  RedactionResult,
  RedactionWarning,
  SafeRedactionError,
} from "./types.js";
import {
  ExecutionBudget,
  DEFAULT_MAX_OBJECT_DEPTH,
  DEFAULT_MAX_STRING_LENGTH,
  DEFAULT_MAX_OBJECT_KEYS,
  DEFAULT_MAX_ARRAY_LENGTH,
} from "./execution-budget.js";

export const OMITTED = Symbol("omitted");
type JsonLikeRecord = Record<string, unknown>;

type TraversalState = {
  // Only the incremental parser supplies an exclusively owned tree. It has
  // no shared references and is never exposed to an application.
  projection: "compact" | "preserve" | "owned";
  options: RedactionOptions;
  scope: ContentScope | undefined;
  warnings: RedactionWarning[];
  reportAccumulator: RedactionReportAccumulator;
  seen: WeakSet<object>;
  completed: WeakMap<object, { clone: unknown; height: number }>;
  deepestObject: number;
  startedAtMs: number;
  budget: ExecutionBudget;
  initial: { nodes: number; stringLength: number; detectorRuns: number };
  limits: Required<
    Pick<
      NonNullable<RedactionOptions["limits"]>,
      "maxObjectDepth" | "maxObjectKeys" | "maxArrayLength"
    >
  >;
};

export function redactJsonLike<T>(
  input: T,
  options?: ShapePreservingOptions,
): Promise<RedactionResult<Redacted<T>>>;
export function redactJsonLike<T, const Rules extends readonly FieldRule[]>(
  input: T,
  options: RedactionOptions & { policyVersion: 1; fieldRules: Rules },
): Promise<RedactionResult<Redacted<T, Rules>>>;
export function redactJsonLike<T>(
  input: T,
  options?: RedactionOperationOptions,
): Promise<RedactionResult<unknown>>;
export async function redactJsonLike<T>(
  input: T,
  operationOptions: RedactionOperationOptions = {},
): Promise<RedactionResult<unknown>> {
  return redactRoot(input, operationOptions);
}

async function redactRoot(
  input: unknown,
  operationOptions: RedactionOperationOptions,
  scope?: ContentScope,
): Promise<RedactionResult<unknown>> {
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
  return redactJsonLikeWithBudget(
    input,
    options,
    new ExecutionBudget(options),
    "$",
    scope,
  );
}

export async function redactJsonLikeWithBudget(
  input: unknown,
  options: RedactionOptions,
  budget: ExecutionBudget,
  rootPath = "$",
  scope?: ContentScope,
  projection: TraversalState["projection"] = "compact",
): Promise<RedactionResult<unknown>> {
  const warnings: RedactionWarning[] = [];
  const startedAtMs = Date.now();
  const state: TraversalState = {
    projection,
    options,
    scope,
    warnings,
    reportAccumulator: createRedactionReportAccumulator(),
    seen: new WeakSet<object>(),
    completed: new WeakMap(),
    deepestObject: 0,
    startedAtMs,
    budget,
    initial: {
      nodes: budget.nodes,
      stringLength: budget.stringLength,
      detectorRuns: budget.detectorRuns,
    },
    limits: {
      maxObjectDepth:
        options.limits?.maxObjectDepth ?? DEFAULT_MAX_OBJECT_DEPTH,
      maxObjectKeys: options.limits?.maxObjectKeys ?? DEFAULT_MAX_OBJECT_KEYS,
      maxArrayLength:
        options.limits?.maxArrayLength ?? DEFAULT_MAX_ARRAY_LENGTH,
    },
  };

  try {
    const action = scope && options.scopes?.[scope]?.action;
    const value = await visit(
      input,
      rootPath,
      0,
      state,
      ruleIndex(options.fieldRules),
      action === "omit" || action === "mask" ? action : "scan",
    );
    if (!value.ok) {
      return value;
    }

    if (state.budget.expired || state.options.signal?.aborted) {
      const code = state.options.signal?.aborted
        ? "redaction_aborted"
        : "max_total_duration_exceeded";
      state.warnings.push({ code, path: rootPath });
      return createTraversalFailure(
        state,
        code,
        "Redaction was interrupted before completion.",
      );
    }
    const report = withTraversalTiming(
      state.reportAccumulator.snapshot(),
      state,
    );
    return {
      ok: true,
      value: value.value,
      report,
      warnings: report.warnings,
    };
  } catch {
    state.warnings.push({ code: "unsupported_json_like", path: rootPath });
    return createTraversalFailure(
      state,
      "unsupported_json_like",
      "JSON-like input could not be safely inspected.",
    );
  }
}

type ToolResult =
  | (RedactionResult<unknown> & { omitted?: false })
  | {
      ok: true;
      omitted: true;
      value?: never;
      report: RedactionReport;
      warnings: RedactionWarning[];
    };

export function redactToolArguments<T>(
  input: T,
  options?: ShapePreservingOptions,
): Promise<RedactionResult<Redacted<T>>>;
export function redactToolArguments(
  input: unknown,
  options?: RedactionOperationOptions,
): Promise<ToolResult>;

export async function redactToolArguments(
  input: unknown,
  options: RedactionOperationOptions = {},
): Promise<ToolResult> {
  const result = await redactRoot(input, options, "tool_arguments");
  if (result.ok && result.value === OMITTED) {
    return {
      ok: true,
      omitted: true,
      report: result.report,
      warnings: result.warnings,
    };
  }
  return result;
}

async function visit(
  value: unknown,
  path: string,
  depth: number,
  state: TraversalState,
  rules?: RuleCursor,
  mode: "scan" | "omit" | "mask" | "validate" = "scan",
): Promise<StepResult<unknown>> {
  if (state.options.signal?.aborted) {
    state.warnings.push({ code: "redaction_aborted", path });
    return createTraversalFailure(
      state,
      "redaction_aborted",
      "Redaction was aborted.",
    );
  }
  if (state.budget.expired) {
    state.warnings.push({ code: "max_total_duration_exceeded", path });
    return createTraversalFailure(
      state,
      "max_total_duration_exceeded",
      "Redaction exceeded the configured total operation duration.",
    );
  }

  state.budget.nodes += 1;
  if (state.budget.nodes > state.budget.maxTotalNodes) {
    state.warnings.push({ code: "max_total_nodes_exceeded", path });
    return createTraversalFailure(
      state,
      "max_total_nodes_exceeded",
      "Node count exceeded the configured redaction limit.",
    );
  }

  if (mode === "validate")
    return visitValue(value, path, depth, state, undefined, true);
  const action = mode === "scan" ? terminalAction(rules) : mode;
  if (action) {
    const omit = action === "omit";
    const reason = action === "redact" ? "field" : "omitted";
    if (state.budget.remainingDetections < 1) {
      state.warnings.push({ code: "max_total_detections_exceeded", path });
      return createTraversalFailure(
        state,
        "max_total_detections_exceeded",
        "Structural replacement exceeded the detection limit.",
      );
    }
    state.budget.remainingDetections--;
    const checked = await visitValue(
      value,
      path,
      depth,
      state,
      undefined,
      true,
    );
    if (!checked.ok) return checked;
    if (state.budget.audit) {
      state.budget.audit.edits.add(path + "|" + action);
      if (omit) state.budget.audit.omissions.add(path);
    }
    state.reportAccumulator.addStructural(reason);
    return stepSuccess(
      omit
        ? OMITTED
        : reason === "omitted"
          ? "[REDACTED:omitted]"
          : "[REDACTED:field]",
    );
  }
  return visitValue(value, path, depth, state, rules, false);
}

async function visitValue(
  value: unknown,
  path: string,
  depth: number,
  state: TraversalState,
  rules: RuleCursor | undefined,
  hidden: boolean,
): Promise<StepResult<unknown>> {
  if (typeof value === "string") {
    state.budget.stringLength += value.length;
    if (state.budget.stringLength > state.budget.maxTotalStringLength) {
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

    if (hidden) {
      if (
        value.length >
        (state.options.limits?.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH)
      ) {
        state.warnings.push({ code: "max_string_length_exceeded", path });
        return createTraversalFailure(
          state,
          "max_string_length_exceeded",
          "String exceeded the configured limit.",
        );
      }
      return stepSuccess(null);
    }
    if (state.budget.audit) state.budget.audit.path = path;
    const result = await redactTextWithBudget(
      value,
      state.options,
      state.budget,
      undefined,
      state.scope,
    );
    if (!result.ok) {
      annotateFailurePath(result, path);
      state.reportAccumulator.add(result.report);
      return createTraversalFailure(
        state,
        result.error.code,
        result.error.message,
        result.error.detectorId ? { detectorId: result.error.detectorId } : {},
      );
    }

    state.reportAccumulator.add(result.report);
    return stepSuccess(result.value);
  }

  if (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return stepSuccess(value);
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

  // A clone from another policy path might contain a now-protected field.
  const cacheable = state.projection !== "owned" && !hidden && !rules?.length;
  const completed = cacheable ? state.completed.get(value) : undefined;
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
    return stepSuccess(completed.clone);
  }

  const previousDeepest = state.deepestObject;
  state.deepestObject = depth;
  state.seen.add(value);
  try {
    let result: StepResult<unknown[] | JsonLikeRecord>;
    if (Array.isArray(value)) {
      result = await visitArray(value, path, depth, state, rules, hidden);
    } else if (!isPlainObject(value)) {
      state.warnings.push({ code: "unsupported_json_like", path });
      return createTraversalFailure(
        state,
        "unsupported_json_like",
        "Only plain JSON-like objects can be safely traversed.",
      );
    } else {
      result = await visitObject(
        value as JsonLikeRecord,
        path,
        depth,
        state,
        rules,
        hidden,
      );
    }

    if (result.ok && cacheable) {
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

async function visitArray(
  value: unknown[],
  path: string,
  depth: number,
  state: TraversalState,
  rules?: RuleCursor,
  hidden = false,
): Promise<StepResult<unknown[]>> {
  if (value.length > state.limits.maxArrayLength) {
    state.warnings.push({ code: "max_array_length_exceeded", path });
    return createTraversalFailure(
      state,
      "max_array_length_exceeded",
      "Array length exceeded the configured redaction limit.",
    );
  }

  const next: unknown[] = state.projection === "owned" ? value : [];
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (!descriptor?.enumerable || !("value" in descriptor)) {
      state.warnings.push({
        code: "unsupported_json_like",
        path: `${path}[${index}]`,
      });
      return createTraversalFailure(
        state,
        "unsupported_json_like",
        "Array items must be enumerable own data properties.",
      );
    }
    const item: unknown = descriptor.value;
    const result = await visit(
      item,
      `${path}[${index}]`,
      depth + 1,
      state,
      matchingRules(rules, index),
      hidden ? "validate" : "scan",
    );
    if (!result.ok) {
      return result;
    }

    if (hidden) continue;
    if (next === value) next[index] = result.value;
    else if (state.projection !== "compact" || result.value !== OMITTED)
      next.push(result.value);
  }

  return stepSuccess(next);
}

async function visitObject(
  value: JsonLikeRecord,
  path: string,
  depth: number,
  state: TraversalState,
  rules?: RuleCursor,
  hidden = false,
): Promise<StepResult<JsonLikeRecord>> {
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
    state.projection === "owned"
      ? value
      : Object.getPrototypeOf(value) === null
        ? Object.create(null)
        : {};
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

    state.budget.stringLength += key.length;
    if (state.budget.stringLength > state.budget.maxTotalStringLength) {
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

    if (
      hidden &&
      key.length >
        (state.options.limits?.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH)
    ) {
      state.warnings.push({
        code: "max_string_length_exceeded",
        path: safeChildPath,
      });
      return createTraversalFailure(
        state,
        "max_string_length_exceeded",
        "Key exceeded the configured limit.",
      );
    }
    if (!hidden) {
      const keySafety = await redactTextWithBudget(
        key,
        state.options,
        state.budget,
        undefined,
        state.scope,
        "key",
      );
      if (!keySafety.ok) {
        annotateFailurePath(keySafety, safeChildPath);
        state.reportAccumulator.add(keySafety.report);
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
    }
    const result = await visit(
      descriptor.value,
      safeChildPath,
      depth + 1,
      state,
      matchingRules(rules, key),
      hidden ? "validate" : "scan",
    );
    if (!result.ok) {
      return result;
    }

    if (hidden) continue;
    if (next === value) next[key] = result.value;
    else if (state.projection !== "compact" || result.value !== OMITTED)
      Object.defineProperty(next, key, {
        configurable: true,
        enumerable: true,
        value: result.value,
        writable: true,
      });
  }

  return stepSuccess(next);
}

function annotateFailurePath(
  result: Extract<RedactionResult<string>, { ok: false }>,
  path: string,
) {
  for (const warning of result.report.warnings) {
    if (warning.code === result.error.code) warning.path = path;
  }
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function createTraversalFailure(
  state: TraversalState,
  code: SafeRedactionError["code"],
  message: string,
  fields: Pick<SafeRedactionError, "detectorId"> = {},
): Extract<RedactionResult<never>, { ok: false }> {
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
      detectorRuns: state.budget.detectorRuns - state.initial.detectorRuns,
      nodesVisited: state.budget.nodes - state.initial.nodes,
      stringCodeUnits: state.budget.stringLength - state.initial.stringLength,
    },
  };
}
