import {
  ALL_BUILT_INS,
  DEFAULT_BUILT_INS,
  plannedBuiltIn,
} from "./built-in-detectors.js";
import { isSafeTelemetryLabel } from "./safe-label.js";
import type {
  BuiltInDetectorName,
  Detector,
  RedactionOptions,
  RedactionReason,
  RedactionWarning,
  SafeRedactionError,
  ScopePolicy,
} from "./types.js";

const BUILT_IN_REASONS = new Set<RedactionReason>([
  ...ALL_BUILT_INS,
  "field",
  "omitted",
]);
const SAFE_CUSTOM_REASON_PATTERN = /^custom:[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export type DetectorResolution =
  | { ok: true; value: readonly Detector[] }
  | {
      ok: false;
      error: Pick<SafeRedactionError, "code" | "message" | "detectorId">;
    };

// Only frozen, validated plans are reused. Never cache by mutable caller options.
const plans = new WeakSet<readonly Detector[]>();
const defaultPlan = Object.freeze(DEFAULT_BUILT_INS.map(plannedBuiltIn));
plans.add(defaultPlan);

export function snapshotDetectors(detectors: readonly Detector[]) {
  return plans.has(detectors) ? detectors : Object.freeze([...detectors]);
}

export function resolveDetectors(
  options: RedactionOptions,
): DetectorResolution {
  try {
    return resolveDetectorsInternal(options);
  } catch {
    return invalidOptions("Redaction options included an invalid detector.");
  }
}

function resolveDetectorsInternal(
  options: RedactionOptions,
): DetectorResolution {
  const builtInSelection = options.builtInDetectors;
  if (
    builtInSelection !== undefined &&
    builtInSelection !== false &&
    !Array.isArray(builtInSelection)
  ) {
    return invalidOptions("Built-in detectors must be an array or false.");
  }

  const builtInNames: readonly BuiltInDetectorName[] =
    builtInSelection === false ? [] : (builtInSelection ?? DEFAULT_BUILT_INS);

  for (const name of builtInNames) {
    if (!isBuiltInDetectorName(name)) {
      return invalidOptions(
        "Redaction options included an unknown built-in detector.",
      );
    }
  }

  const customDetectors = options.detectors ?? [];
  if (!Array.isArray(customDetectors)) {
    return invalidOptions("Custom detectors must be provided as an array.");
  }

  if (builtInSelection === undefined && customDetectors.length === 0) {
    return { ok: true, value: defaultPlan };
  }

  if (builtInSelection === false && plans.has(customDetectors)) {
    return { ok: true, value: customDetectors };
  }

  const normalizedCustomDetectors: Detector[] = [];
  for (const detector of customDetectors) {
    if (!isDetector(detector)) {
      return invalidOptions("Redaction options included an invalid detector.");
    }

    const id = detector.id;
    if (!isSafeTelemetryLabel(id)) {
      return invalidOptions(
        "Redaction options included an unsafe detector id.",
      );
    }
    const reasons = Object.freeze([...detector.reasons]);
    const detect = detector.detect;
    for (const reason of reasons) {
      if (!isSafeReason(reason)) {
        return {
          ok: false,
          error: {
            code: "invalid_redaction_reason",
            message: "A detector declared an unsafe redaction reason.",
            detectorId: id,
          },
        };
      }
    }

    normalizedCustomDetectors.push(
      Object.freeze({
        id,
        reasons,
        detect(input, context) {
          return detect.call(detector, input, context);
        },
      }),
    );
  }

  const plan = Object.freeze([
    ...builtInNames.map(plannedBuiltIn),
    ...normalizedCustomDetectors,
  ]);
  plans.add(plan);
  return { ok: true, value: plan };
}

// The base plan remains on the operation budget. Each frozen scope owns a
// separate extension, so switching scopes never replaces the base selection.
const extensions = new WeakMap<
  ScopePolicy,
  { base: readonly Detector[]; result: DetectorResolution }
>();

export function scopedDetectors(
  base: DetectorResolution,
  policy?: ScopePolicy,
): DetectorResolution {
  if (!base.ok || !policy?.additionalBuiltIns?.length) return base;
  const cached = extensions.get(policy);
  if (cached?.base === base.value) return cached.result;
  const combined = [...base.value];
  for (const name of policy.additionalBuiltIns) {
    const detector = plannedBuiltIn(name);
    if (combined.includes(detector)) continue;
    if (combined.some((existing) => existing.id === detector.id))
      return invalidOptions(
        "A scoped detector conflicts with a configured detector.",
      );
    combined.push(detector);
  }
  const result: DetectorResolution = {
    ok: true,
    value: Object.freeze(combined),
  };
  if (Object.isFrozen(policy) && Object.isFrozen(policy.additionalBuiltIns))
    extensions.set(policy, { base: base.value, result });
  return result;
}

export function isSafeReason(value: unknown): value is RedactionReason {
  return (
    typeof value === "string" &&
    (BUILT_IN_REASONS.has(value as RedactionReason) ||
      (SAFE_CUSTOM_REASON_PATTERN.test(value) &&
        isSafeTelemetryLabel(value.slice("custom:".length))))
  );
}

export function safeReplacementReason(reason: RedactionReason): string {
  return isSafeReason(reason) ? reason : "custom";
}

export function safeWarningReasonFields(
  reason: RedactionReason,
): Pick<RedactionWarning, "reason"> | Record<string, never> {
  return isSafeReason(reason) ? { reason } : {};
}

function invalidOptions(message: string): DetectorResolution {
  return {
    ok: false,
    error: {
      code: "invalid_redaction_options",
      message,
    },
  };
}

export function isBuiltInDetectorName(
  value: unknown,
): value is BuiltInDetectorName {
  return (
    typeof value === "string" &&
    ALL_BUILT_INS.includes(value as BuiltInDetectorName)
  );
}

function isDetector(value: unknown): value is Detector {
  if (value === null || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<Detector>;
  return (
    typeof candidate.id === "string" &&
    Array.isArray(candidate.reasons) &&
    typeof candidate.detect === "function"
  );
}
