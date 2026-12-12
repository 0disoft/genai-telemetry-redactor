import type { RedactionWarningCode } from "./warning-codes.js";

export type { RedactionWarningCode } from "./warning-codes.js";

export type BuiltInDetectorName =
  | "email"
  | "bearer_token"
  | "api_key"
  | "url"
  | "jwt"
  | "phone"
  | "payment_card"
  | "ip_address";

export type ContentScope =
  "system" | "input" | "output" | "tool_arguments" | "tool_result";
type StructuralAction = { readonly action: "omit" | "mask" | "redact" };
export type ScopePolicy = StructuralAction & {
  readonly additionalBuiltIns?: readonly BuiltInDetectorName[];
};
export type FieldRule = StructuralAction & {
  readonly path: readonly (string | number)[];
};

export type RedactionReason =
  BuiltInDetectorName | "field" | "omitted" | `custom:${string}`;

export type Detection = {
  reason: RedactionReason;
  start: number;
  end: number;
};

export type DetectionContext = {
  scope?: ContentScope;
  detectorId: string;
  inputLength: number;
  signal: AbortSignal;
  deadlineEpochMs?: number;
};

export type Detector = {
  id: string;
  reasons: readonly RedactionReason[];
  detect(
    input: string,
    context: DetectionContext,
  ): Detection[] | Promise<Detection[]>;
};

export type RegexDetectorOptions = {
  id: string;
  reason: RedactionReason;
  pattern: RegExp;
  toDetection?: (match: RegExpExecArray) => Detection | undefined;
};

export type ReplacementTokenPolicy = (reason: RedactionReason) => string;

export type RedactionLimits = {
  maxStringLength?: number;
  maxTotalStringLength?: number;
  maxObjectDepth?: number;
  maxObjectKeys?: number;
  maxArrayLength?: number;
  maxTotalNodes?: number;
  maxTotalDetections?: number;
  maxDetectors?: number;
  maxDetectorRuns?: number;
  maxDetectorDurationMs?: number;
  maxTotalDurationMs?: number;
  maxStreamBufferLength?: number;
};

// A runtime action that can both delete and retain a property cannot
// guarantee the presence of that property in the projected result.
type DynamicAction<R extends FieldRule> = R extends FieldRule
  ? "omit" extends R["action"]
    ? Exclude<R["action"], "omit">
    : never
  : never;

type ChildRule<R, K> = R extends {
  path: readonly [infer Head, ...infer Tail];
  action: infer A;
}
  ? Head extends "*" | K | (K extends number ? `${K}` : never)
    ? { path: Tail; action: A }
    : never
  : never;

type Projected<T, R> = [R] extends [never]
  ? Redacted<T>
  : T extends readonly (infer E)[]
    ? readonly (Redacted<E> | ProjectedValue<E, ChildRule<R, number>>)[]
    : T extends object
      ? {
          [
            K in keyof T as Extract<
              ChildRule<R, K>,
              { path: []; action: "omit" }
            > extends never
              ? K
              : never
          ]: ProjectedValue<T[K], ChildRule<R, K>>;
        }
      : Redacted<T>;

type ProjectedValue<T, R> =
  Extract<R, { path: []; action: "redact" | "mask" }> extends never
    ? Projected<T, R>
    : Projected<T, R> | string;

export type Redacted<
  T,
  Rules extends readonly FieldRule[] = [],
> = Rules extends readonly []
  ? PlainRedacted<T>
  : number extends
        | Rules["length"]
        | Rules[number]["path"]["length"]
        | Rules[number]["path"][number]
    ? unknown
    : string extends Rules[number]["path"][number]
      ? unknown
      : [DynamicAction<Rules[number]>] extends [never]
        ? Projected<T, Rules[number]>
        : unknown;

type PlainRedacted<T> = T extends string
  ? string
  : T extends number | boolean | null | undefined
    ? T
    : T extends object
      ? { [K in keyof T]: Redacted<T[K]> }
      : unknown;

export type RedactionOptions = {
  policyVersion?: 1;
  fieldRules?: readonly FieldRule[];
  scopes?: Readonly<Partial<Record<ContentScope, ScopePolicy>>>;
  builtInDetectors?: readonly BuiltInDetectorName[] | false;
  detectors?: readonly Detector[];
  limits?: RedactionLimits;
  replacement?: ReplacementTokenPolicy;
  signal?: AbortSignal;
};

export type RedactionWarning = {
  code: RedactionWarningCode;
  detectorId?: string;
  reason?: RedactionReason;
  path?: string;
};

export type RedactionReport = {
  status: "unchanged" | "redacted" | "failed";
  totalRedactions: number;
  countsByReason: Record<string, number>;
  warnings: RedactionWarning[];
  timings?: RedactionTimings;
};

export type RedactionTimings = {
  stream?: {
    peakActiveParts: number;
    peakRetainedLength: number;
    peakPendingOutputLength: number;
    completedParts: number;
    firstOutputReadyMs?: number;
    providerWaitMs: number;
    toolProcessingMs: number;
  };
  durationMs?: number;
  detectorDurationMs?: number;
  detectorRuns?: number;
  nodesVisited?: number;
  stringCodeUnits?: number;
};

export type SafeRedactionErrorCode =
  | "detector_failed"
  | "detector_timeout"
  | "invalid_detection_range"
  | "invalid_redaction_input"
  | "invalid_redaction_options"
  | "invalid_redaction_profile"
  | "invalid_redaction_reason"
  | "replacement_failed"
  | "max_string_length_exceeded"
  | "max_total_string_length_exceeded"
  | "max_object_depth_exceeded"
  | "max_object_keys_exceeded"
  | "max_array_length_exceeded"
  | "max_total_nodes_exceeded"
  | "max_total_detections_exceeded"
  | "max_detectors_exceeded"
  | "max_detector_runs_exceeded"
  | "max_total_duration_exceeded"
  | "max_stream_buffer_length_exceeded"
  | "stream_closed"
  | "stream_already_closed"
  | "stream_operation_in_progress"
  | "overlapping_detection"
  | "redaction_aborted"
  | "circular_reference"
  | "unsafe_object_key"
  | "malformed_tool_arguments"
  | "unsupported_json_like"
  | "unsupported_provider_shape";

export type SafeRedactionError = {
  code: SafeRedactionErrorCode;
  message: string;
  detectorId?: string;
};

export type RedactionResult<T> =
  | {
      ok: true;
      value: T;
      report: RedactionReport;
      warnings: RedactionWarning[];
    }
  | {
      ok: false;
      report: RedactionReport;
      warnings: RedactionWarning[];
      error: SafeRedactionError;
    };
