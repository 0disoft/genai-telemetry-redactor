import { streamTelemetry } from "./stream-telemetry.js";
import { createRedactionProfile } from "../../core/src/index.js";
import { resolveRedactionOperationOptions } from "../../core/src/redaction-profile.js";
import { metadataOptions } from "./metadata.js";
import type {
  TelemetryRedactionCall,
  TelemetryRedactor,
  TelemetryRedactorOptions,
  WithRedactedTelemetryOptions,
} from "./types.js";
import { withRedactedTelemetry } from "./with-redacted-telemetry.js";

function invalid(): never {
  throw new TypeError("Invalid telemetry redactor configuration.");
}

function configure(options: TelemetryRedactorOptions) {
  const {
    adapter,
    openAICompatible,
    anthropicMessages,
    redaction = {},
    onReport,
    extractMetadata = true,
  } = options;
  if (
    Reflect.ownKeys(options).some(
      (key) =>
        typeof key !== "string" ||
        ![
          "adapter",
          "redaction",
          "openAICompatible",
          "anthropicMessages",
          "telemetry",
          "onReport",
          "extractMetadata",
        ].includes(key),
    )
  )
    return invalid();
  const anthropic = adapter === "anthropic-messages";
  if (
    !anthropic &&
    adapter !== "openai-compatible" &&
    adapter !== "openai-responses"
  )
    return invalid();
  if (
    (anthropic ? openAICompatible : anthropicMessages) !== undefined ||
    typeof extractMetadata !== "boolean" ||
    (onReport !== undefined && typeof onReport !== "function")
  )
    return invalid();
  const bag = anthropic ? anthropicMessages : openAICompatible;
  if (
    bag !== undefined &&
    (!bag ||
      typeof bag !== "object" ||
      Array.isArray(bag) ||
      Reflect.ownKeys(bag).some(
        (key) =>
          key !== "redactToolNames" && !(anthropic && key === "extendedBlocks"),
      ))
  )
    return invalid();
  const extendedBlocks = anthropicMessages?.extendedBlocks;
  if (extendedBlocks !== undefined && extendedBlocks !== "omit")
    return invalid();
  const { redactToolNames = false } = bag ?? {};
  if (typeof redactToolNames !== "boolean" || "signal" in redaction)
    return invalid();
  const prepared =
    "profile" in redaction
      ? { ok: true as const, value: redaction.profile }
      : createRedactionProfile(redaction);
  if (!prepared.ok) return invalid();
  const profile = prepared.value;
  if (
    "profile" in redaction &&
    (!Object.hasOwn(redaction, "profile") ||
      Reflect.ownKeys(redaction).length !== 1 ||
      !resolveRedactionOperationOptions({ profile }).ok)
  )
    return invalid();
  return {
    profile,
    rolling: Reflect.ownKeys(redaction).every(
      (key) => key === "limits" || key === "policyVersion",
    ),
    defaults: {
      adapter,
      extractMetadata,
      telemetry: metadataOptions(options.telemetry),
      ...(onReport ? { onReport } : {}),
      ...(anthropic
        ? {
            anthropicMessages: {
              redactToolNames,
              ...(extendedBlocks ? { extendedBlocks } : {}),
            },
          }
        : { openAICompatible: { redactToolNames } }),
    },
  };
}

export function createTelemetryRedactor(
  options: TelemetryRedactorOptions,
): TelemetryRedactor {
  try {
    return instance(configure(options));
  } catch {
    return invalid();
  }
}

function instance({
  rolling,
  profile,
  defaults,
}: ReturnType<typeof configure>): TelemetryRedactor {
  function prepare(call: TelemetryRedactionCall): WithRedactedTelemetryOptions {
    const { request, signal, reportContext, telemetry } = call;
    const context: NonNullable<TelemetryRedactionCall["reportContext"]> = {};
    for (const key of ["operationId", "attemptId", "idempotencyKey"] as const) {
      const value = reportContext?.[key];
      if (value !== undefined) context[key] = value;
    }
    return {
      ...defaults,
      request,
      redaction: { profile, ...(signal === undefined ? {} : { signal }) },
      reportContext: context,
      telemetry: metadataOptions(defaults.telemetry, telemetry),
    };
  }
  const redact: TelemetryRedactor["redact"] = async (call) => {
    const options = prepare(call);
    if ("response" in call) options.response = call.response;
    return withRedactedTelemetry(options);
  };
  const run: TelemetryRedactor["run"] = async (call) => {
    const options = prepare(call);
    const execute = call.execute;
    if (typeof execute !== "function") return invalid();
    const started = performance.now();
    let response;
    try {
      response = await execute();
    } catch (error) {
      options.telemetry = metadataOptions(
        {
          latencyMs: performance.now() - started,
          errorClass: "model_call_failed",
        },
        options.telemetry,
      );
      await withRedactedTelemetry(options);
      throw error;
    }
    options.telemetry = metadataOptions(
      { latencyMs: performance.now() - started },
      options.telemetry,
    );
    const redaction = await withRedactedTelemetry({ ...options, response });
    return { response, redaction };
  };
  const stream: TelemetryRedactor["stream"] = (events, options) =>
    streamTelemetry(events, options, defaults, profile, rolling);
  return Object.freeze({ redact, run, stream });
}
