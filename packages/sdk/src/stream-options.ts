import type {
  ProgressiveStreamOptions,
  RedactedTelemetryAdapter,
  TelemetryStreamOptions,
} from "./types.js";
import { StreamFailure } from "./provider-events.js";

export function validLimit(value: number | undefined) {
  return value === undefined || (Number.isSafeInteger(value) && value >= 0);
}

function controls(input: TelemetryStreamOptions) {
  const {
    mode = "metadata-only",
    extractUsage = false,
    streamDiagnostics = false,
    progressiveParts = false,
    profileRolling = false,
    maxActiveParts,
    maxPendingOutputLength,
    incrementalToolArguments = false,
  } = input;
  if (
    typeof extractUsage !== "boolean" ||
    typeof streamDiagnostics !== "boolean" ||
    typeof progressiveParts !== "boolean" ||
    typeof profileRolling !== "boolean" ||
    typeof incrementalToolArguments !== "boolean" ||
    (progressiveParts && mode !== "progressive") ||
    (!progressiveParts &&
      (profileRolling ||
        incrementalToolArguments ||
        maxActiveParts !== undefined ||
        maxPendingOutputLength !== undefined)) ||
    !validLimit(maxActiveParts) ||
    !validLimit(maxPendingOutputLength) ||
    !["metadata-only", "atomic", "progressive"].includes(mode)
  )
    return;
  return {
    mode,
    extractUsage,
    streamDiagnostics,
    progressiveParts,
    profileRolling,
    maxActiveParts,
    maxPendingOutputLength,
    incrementalToolArguments,
  };
}

export function normalizeStreamOptions(
  input: TelemetryStreamOptions,
  adapter: RedactedTelemetryAdapter,
  rollingAllowed: boolean,
) {
  const parsed = controls(input);
  if (
    !parsed ||
    (parsed.profileRolling && adapter !== "openai-compatible") ||
    (parsed.mode === "progressive" &&
      !parsed.progressiveParts &&
      (!rollingAllowed || adapter !== "openai-compatible"))
  )
    throw new StreamFailure("invalid_redaction_options");
  return parsed;
}

/** Select independent progressive delivery with incremental tool parsing. */
export function progressiveStreamOptions(input: ProgressiveStreamOptions = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Reflect.ownKeys(input).some(
      (key) =>
        typeof key !== "string" ||
        ![
          "profileRolling",
          "incrementalToolArguments",
          "maxActiveParts",
          "maxPendingOutputLength",
          "extractUsage",
          "streamDiagnostics",
          "signal",
          "telemetry",
          "reportContext",
        ].includes(key),
    )
  )
    throw new TypeError("Invalid progressive stream options.");
  const options = {
    ...input,
    mode: "progressive" as const,
    progressiveParts: true as const,
  };
  if (options.incrementalToolArguments === undefined)
    options.incrementalToolArguments = true;
  if (!controls(options))
    throw new TypeError("Invalid progressive stream options.");
  return Object.freeze(options);
}
