import type {
  OtelGenAIMetadataOptions,
  OtelGenAITokenUsage,
} from "../../otel/src/index.js";
import type { RedactedTelemetryAdapter } from "./types.js";

// Keep only documented candidates. Never hold an options bag that may
// also carry application payloads in a reusable instance.
export function metadataOptions(
  ...layers: (OtelGenAIMetadataOptions | undefined)[]
) {
  const result: OtelGenAIMetadataOptions = {};
  for (const layer of layers) {
    if (!layer) continue;
    for (const key of [
      "providerName",
      "operationName",
      "requestModel",
      "responseModel",
      "errorClass",
      "conventionLabel",
    ] as const) {
      const value = layer[key];
      if (value !== undefined) result[key] = value;
    }
    if (layer.latencyMs !== undefined) result.latencyMs = layer.latencyMs;
    if (layer.captureContent !== undefined)
      result.captureContent = layer.captureContent;
    const usage = layer.tokenUsage;
    if (usage) {
      for (const key of [
        "inputTokens",
        "outputTokens",
        "totalTokens",
      ] as const) {
        const value = usage[key];
        if (value !== undefined) (result.tokenUsage ??= {})[key] = value;
      }
    }
  }
  return result;
}

function own(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object") return;
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

// Only inspect successful adapter copies. A field rule may already have
// hidden a counter. Do not recover it from the original payload.
export function extractMetadata(
  adapter: RedactedTelemetryAdapter,
  request: unknown,
  response: unknown,
): OtelGenAIMetadataOptions {
  const result: OtelGenAIMetadataOptions = {};
  const requestModel = own(request, "model");
  const responseModel = own(response, "model");
  if (typeof requestModel === "string") result.requestModel = requestModel;
  if (typeof responseModel === "string") result.responseModel = responseModel;
  const usage = readCounters(adapter, own(response, "usage"));
  if (Object.keys(usage).length) result.tokenUsage = usage;
  return result;
}

function readCounters(adapter: RedactedTelemetryAdapter, usage: unknown) {
  const result: OtelGenAITokenUsage = {};
  const chat = adapter === "openai-compatible";
  const counters = {
    inputTokens: chat ? "prompt_tokens" : "input_tokens",
    outputTokens: chat ? "completion_tokens" : "output_tokens",
    totalTokens: "total_tokens",
  };
  for (const key of ["inputTokens", "outputTokens", "totalTokens"] as const) {
    const value = own(usage, counters[key]);
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
      result[key] = value;
  }
  return result;
}

// Metadata-only streams skip content parsing. Inspect data descriptors only,
// and discard incomplete or ambiguous usage without affecting delivery.
export function streamUsage(adapter: RedactedTelemetryAdapter) {
  let counters: OtelGenAITokenUsage = {};
  let started = false,
    finished = false,
    invalid = false;
  function update(value: unknown) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const proto = Object.getPrototypeOf(value);
    if (proto === null || proto === Object.prototype)
      Object.assign(counters, readCounters(adapter, value));
  }
  return {
    push(event: unknown) {
      if (invalid) return;
      try {
        if (finished) {
          invalid = true;
          return;
        }
        if (adapter === "openai-compatible") {
          const choices = own(event, "choices");
          if (Array.isArray(choices) && own(choices, "length") === 0) {
            update(own(event, "usage"));
            finished = true;
          }
          return;
        }
        const type = own(event, "type");
        if (adapter === "openai-responses") {
          if (type === "response.completed") {
            const response = own(event, "response");
            if (
              own(response, "status") === "completed" &&
              own(response, "error") == null &&
              own(response, "incomplete_details") == null
            )
              update(own(response, "usage"));
            finished = true;
          } else if (
            type === "response.failed" ||
            type === "response.incomplete" ||
            type === "error"
          )
            invalid = true;
          return;
        }
        if (type === "message_start") {
          if (started) {
            invalid = true;
            return;
          }
          started = true;
          update(own(own(event, "message"), "usage"));
        } else if (type === "message_delta" && started)
          update(own(event, "usage"));
        else if (type === "message_stop" && started) finished = true;
        else if (type === "error") invalid = true;
      } catch {
        invalid = true;
      }
    },
    finish() {
      return finished && !invalid ? counters : {};
    },
  };
}
