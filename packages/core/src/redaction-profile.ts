import {
  DEFAULT_BUILT_INS,
  builtInMatcher,
  plannedBuiltIn,
} from "./built-in-detectors.js";
import {
  CONTENT_SCOPES,
  ruleIndex,
  snapshotPolicy,
} from "./structural-policy.js";
import {
  resolveDetectors,
  scopedDetectors,
  snapshotDetectors,
} from "./detector-policy.js";
import type {
  ContentScope,
  RedactionLimits,
  RedactionOptions,
  SafeRedactionError,
} from "./types.js";

const PROFILE_STATE = Symbol("genai-telemetry-redactor.profile");
const PROFILE_CONFIG_KEYS = {
  policyVersion: true,
  fieldRules: true,
  scopes: true,
  builtInDetectors: true,
  detectors: true,
  limits: true,
  replacement: true,
} satisfies Record<keyof RedactionProfileConfig, true>;
const PROFILE_EXECUTION_KEYS = {
  profile: true,
  signal: true,
} satisfies Record<keyof RedactionProfileExecutionOptions, true>;
const REDACTION_OPTION_KEYS = {
  ...PROFILE_CONFIG_KEYS,
  signal: true,
} satisfies Record<keyof RedactionOptions, true>;
const LIMIT_KEYS = {
  maxStringLength: true,
  maxTotalStringLength: true,
  maxObjectDepth: true,
  maxObjectKeys: true,
  maxArrayLength: true,
  maxTotalNodes: true,
  maxTotalDetections: true,
  maxDetectors: true,
  maxDetectorRuns: true,
  maxDetectorDurationMs: true,
  maxTotalDurationMs: true,
  maxStreamBufferLength: true,
} satisfies Record<keyof RedactionLimits, true>;

type RedactionProfileState = {
  readonly options: Readonly<RedactionOptions>;
};

export type RollingRestriction =
  | "custom_detector"
  | "unsupported_builtin"
  | "structural_policy"
  | "custom_replacement"
  | "no_output_detectors";

export type RedactionProfileDescription = {
  readonly policyVersion: 1;
  readonly detectorCount: number;
  readonly fieldRuleCount: number;
  readonly scopeDetectorCounts: Readonly<Record<ContentScope, number>>;
  readonly rollingEligible: boolean;
  readonly restrictions: readonly RollingRestriction[];
};

const descriptions = new WeakMap<
  RedactionProfile,
  RedactionProfileDescription
>();
const reviewed = new Set(DEFAULT_BUILT_INS.map(plannedBuiltIn));

export function describeRedactionProfile(
  profile: RedactionProfile,
): RedactionProfileDescription {
  const description = descriptions.get(profile);
  if (!description) throw new TypeError("Invalid redaction profile.");
  return description;
}

export type RedactionProfileConfig = Readonly<Omit<RedactionOptions, "signal">>;

export type RedactionProfile = {
  readonly [PROFILE_STATE]: RedactionProfileState;
};

export type RedactionProfileCreationResult =
  | { ok: true; value: RedactionProfile }
  | { ok: false; error: SafeRedactionError };

export type RedactionProfileExecutionOptions = {
  profile: RedactionProfile;
  signal?: AbortSignal;
};

export type RedactionOperationOptions =
  RedactionOptions | RedactionProfileExecutionOptions;

type OperationOptionsResolution =
  | { ok: true; value: RedactionOptions }
  | { ok: false; error: SafeRedactionError };

// Structural policies may replace a number or a whole object with a string.
// Only preserve the generic payload shape for statically unstructured calls.
type NoStructuralRules = { fieldRules?: never; scopes?: never };
type PlainProfile = RedactionProfile & {
  readonly [PROFILE_STATE]: { readonly options: NoStructuralRules };
};
export type ShapePreservingOptions =
  | (RedactionOptions & NoStructuralRules & { profile?: never })
  | { profile: PlainProfile; signal?: AbortSignal };

export function createRedactionProfile(
  config: RedactionProfileConfig & NoStructuralRules,
):
  | { ok: true; value: PlainProfile }
  | Extract<RedactionProfileCreationResult, { ok: false }>;
export function createRedactionProfile(
  config: RedactionProfileConfig,
): RedactionProfileCreationResult;
export function createRedactionProfile(
  config: RedactionProfileConfig,
): RedactionProfileCreationResult {
  try {
    return createRedactionProfileInternal(config);
  } catch {
    return invalidProfile();
  }
}

export function resolveRedactionOperationOptions(
  input: unknown,
): OperationOptionsResolution {
  try {
    return resolveRedactionOperationOptionsInternal(input);
  } catch {
    return invalidOperationOptions();
  }
}

function createRedactionProfileInternal(
  config: RedactionProfileConfig,
): RedactionProfileCreationResult {
  if (!isPlainRecord(config) || hasUnknownKeys(config, PROFILE_CONFIG_KEYS)) {
    return invalidProfile();
  }

  if (
    config.replacement !== undefined &&
    typeof config.replacement !== "function"
  ) {
    return invalidProfile();
  }

  if (!isValidLimits(config.limits)) {
    return invalidProfile();
  }

  const policy = snapshotPolicy(config);
  const detectorResult = resolveDetectors(config);
  if (!detectorResult.ok) {
    return invalidProfile();
  }

  const detectors = detectorResult.value;
  if (
    (detectors.length === 0 &&
      !policy.fieldRules?.length &&
      !Object.values(policy.scopes ?? {}).some(
        (policy) =>
          policy.action !== "redact" || policy.additionalBuiltIns?.length,
      )) ||
    detectors.some(
      (detector) => detector.id.length === 0 || detector.reasons.length === 0,
    ) ||
    new Set(detectors.map((detector) => detector.id)).size !== detectors.length
  ) {
    return invalidProfile();
  }

  const maxDetectors = config.limits?.maxDetectors;
  if (maxDetectors !== undefined && maxDetectors < detectors.length) {
    return invalidProfile();
  }

  const options = snapshotOptions({
    ...policy,
    ...(config.limits ? { limits: config.limits } : {}),
    ...(config.replacement ? { replacement: config.replacement } : {}),
    builtInDetectors: false,
    detectors,
  });
  ruleIndex(options.fieldRules);
  const restrictions = new Set<RollingRestriction>();
  if (options.fieldRules?.length) restrictions.add("structural_policy");
  if (options.replacement) restrictions.add("custom_replacement");
  const counts: Record<ContentScope, number> = {
    system: 0,
    input: 0,
    output: 0,
    tool_arguments: 0,
    tool_result: 0,
  };
  for (const scope of CONTENT_SCOPES) {
    const policy = options.scopes?.[scope];
    if (policy && policy.action !== "redact") {
      if (scope === "output") restrictions.add("structural_policy");
      continue;
    }
    const plan = scopedDetectors(detectorResult, policy);
    if (
      !plan.ok ||
      (maxDetectors !== undefined && plan.value.length > maxDetectors)
    )
      return invalidProfile();
    counts[scope] = plan.value.length;
    if (scope !== "output") continue;
    if (!plan.value.length) restrictions.add("no_output_detectors");
    for (const detector of plan.value) {
      if (!builtInMatcher(detector)) restrictions.add("custom_detector");
      else if (!reviewed.has(detector)) restrictions.add("unsupported_builtin");
    }
  }
  const state = Object.freeze({ options });
  const profile = Object.freeze({ [PROFILE_STATE]: state });
  descriptions.set(
    profile,
    Object.freeze({
      policyVersion: 1,
      detectorCount: detectors.length,
      fieldRuleCount: options.fieldRules?.length ?? 0,
      scopeDetectorCounts: Object.freeze(counts),
      rollingEligible: restrictions.size === 0,
      restrictions: Object.freeze([...restrictions]),
    }),
  );
  return { ok: true, value: profile };
}

function resolveRedactionOperationOptionsInternal(
  input: unknown,
): OperationOptionsResolution {
  if (!isPlainRecord(input)) {
    return invalidOperationOptions();
  }

  if (!Object.hasOwn(input, "profile")) {
    if (
      hasUnknownKeys(input, REDACTION_OPTION_KEYS) ||
      !isValidLimits(input.limits) ||
      (input.replacement !== undefined &&
        typeof input.replacement !== "function") ||
      !isAbortSignalOrUndefined(input.signal)
    ) {
      return invalidOperationOptions();
    }

    return {
      ok: true,
      value: snapshotOptions(input as RedactionOptions),
    };
  }

  if (
    hasUnknownKeys(input, PROFILE_EXECUTION_KEYS) ||
    !isRedactionProfile(input.profile) ||
    !isAbortSignalOrUndefined(input.signal)
  ) {
    return invalidOperationOptions();
  }

  return {
    ok: true,
    value: {
      ...input.profile[PROFILE_STATE].options,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    },
  };
}

function snapshotOptions(config: RedactionOptions): RedactionOptions {
  const builtInDetectors =
    config.builtInDetectors === false
      ? false
      : config.builtInDetectors === undefined
        ? undefined
        : Object.freeze([...config.builtInDetectors]);
  const detectors =
    config.detectors === undefined
      ? undefined
      : snapshotDetectors(config.detectors);
  const limits =
    config.limits === undefined
      ? undefined
      : Object.freeze({ ...config.limits });

  return Object.freeze({
    ...snapshotPolicy(config),
    ...(builtInDetectors === undefined ? {} : { builtInDetectors }),
    ...(detectors === undefined ? {} : { detectors }),
    ...(limits === undefined ? {} : { limits }),
    ...(config.replacement === undefined
      ? {}
      : { replacement: config.replacement }),
    ...(config.signal === undefined ? {} : { signal: config.signal }),
  });
}

function isValidLimits(value: unknown): value is RedactionLimits | undefined {
  if (value === undefined) {
    return true;
  }

  if (!isPlainRecord(value) || hasUnknownKeys(value, LIMIT_KEYS)) {
    return false;
  }

  return Object.values(value).every(
    (limit) =>
      typeof limit === "number" && Number.isFinite(limit) && limit >= 0,
  );
}

function isRedactionProfile(value: unknown): value is RedactionProfile {
  return (
    isRecord(value) &&
    Object.hasOwn(value, PROFILE_STATE) &&
    isRecord(value[PROFILE_STATE])
  );
}

function isAbortSignalOrUndefined(
  value: unknown,
): value is AbortSignal | undefined {
  if (value === undefined) {
    return true;
  }

  return (
    isRecord(value) &&
    typeof value.aborted === "boolean" &&
    typeof value.addEventListener === "function" &&
    typeof value.removeEventListener === "function"
  );
}

function hasUnknownKeys(
  value: Record<PropertyKey, unknown>,
  allowedKeys: object,
): boolean {
  return Reflect.ownKeys(value).some((key) => !Object.hasOwn(allowedKeys, key));
}

function isRecord(value: unknown): value is Record<PropertyKey, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPlainRecord(value: unknown): value is Record<PropertyKey, unknown> {
  if (!isRecord(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function invalidProfile(): RedactionProfileCreationResult {
  return {
    ok: false,
    error: {
      code: "invalid_redaction_profile",
      message: "Redaction profile configuration is invalid.",
    },
  };
}

function invalidOperationOptions(): OperationOptionsResolution {
  return {
    ok: false,
    error: {
      code: "invalid_redaction_options",
      message: "Redaction options must be a valid options or profile object.",
    },
  };
}
