import { isSafeReason } from "./detector-policy.js";
import { defaultReplacementToken } from "./redact-text.js";
import { createFailure, createRedactionReport } from "./report.js";
import type { RollingTextStreamChunk } from "./rolling-stream-redactor.js";
import { isSafeTelemetryLabel } from "./safe-label.js";
import type {
  RedactionReason,
  RedactionResult,
  SafeRedactionErrorCode,
} from "./types.js";

export type WindowDetector = {
  readonly id: string;
  readonly reason: `custom:${string}`;
  readonly width: number;
  readonly matches: (window: string) => boolean;
};

type Result = RedactionResult<RollingTextStreamChunk>;
export type WindowTextStreamRedactor = {
  push(chunk: string): Result;
  close(): Result;
};

const keys = new Set(["id", "reason", "width", "matches"]);
const MAX_WIDTH = 128;
const MAX_CHUNK = 4096;
const MAX_INPUT = 1_000_000;
const MAX_OUTPUT = 1_000_000;

export function createWindowTextStreamRedactor(
  detector: WindowDetector,
  signal?: AbortSignal,
): WindowTextStreamRedactor {
  const { id, reason, width, matches } = detector;
  if (
    !isSafeTelemetryLabel(id) ||
    !isSafeReason(reason) ||
    !reason.startsWith("custom:") ||
    !Number.isSafeInteger(width) ||
    width < 1 ||
    width > MAX_WIDTH ||
    typeof matches !== "function" ||
    Reflect.ownKeys(detector).some(
      (key) => typeof key !== "string" || !keys.has(key),
    ) ||
    (signal !== undefined && !(signal instanceof AbortSignal))
  )
    throw new TypeError("Invalid window detector configuration.");

  const token = defaultReplacementToken(reason);
  let tail = "";
  let covered = 0;
  let inputLength = 0;
  let outputLength = 0;
  let busy = false;
  let closed = false;
  let failure: SafeRedactionErrorCode | undefined;

  function fail(code: SafeRedactionErrorCode): Result {
    failure ??= code;
    tail = "";
    return createFailure(
      failure,
      "Window redaction stopped.",
      [{ code: failure, detectorId: id }],
      { detectorId: id },
    );
  }

  function process(chunk: string, final: boolean): Result {
    if (failure) return fail(failure);
    if (closed) {
      const code = final ? "stream_already_closed" : "stream_closed";
      return createFailure(code, "Window stream is closed.", [{ code }]);
    }
    if (busy) return fail("stream_operation_in_progress");
    if (signal?.aborted) return fail("redaction_aborted");
    if (typeof chunk !== "string") return fail("invalid_redaction_input");
    if (chunk.length > MAX_CHUNK) return fail("max_string_length_exceeded");
    inputLength += chunk.length;
    if (inputLength > MAX_INPUT)
      return fail("max_total_string_length_exceeded");

    busy = true;
    try {
      const input = tail + chunk;
      const pending =
        !final && /[\uD800-\uDBFF]$/.test(input) ? input.slice(-1) : "";
      const complete = pending ? input.slice(0, -1) : input;
      if (!complete.isWellFormed()) return fail("invalid_redaction_input");
      const points = Array.from(complete);
      const reasons: RedactionReason[] = [];
      let content = "";
      let start = 0;
      // Only a full window can decide the fate of its first code point.
      // Check every start, including those covered by an earlier match.
      while (start + width <= points.length) {
        const hit: unknown = matches(
          points.slice(start, start + width).join(""),
        );
        if (hit instanceof Promise) void hit.catch(() => {});
        if (failure) return fail(failure);
        if (signal?.aborted) return fail("redaction_aborted");
        if (typeof hit !== "boolean") return fail("detector_failed");
        if (hit) {
          covered = width;
          content += token;
          reasons.push(reason);
        }
        if (covered > 0) covered--;
        else content += points[start];
        if (outputLength + content.length > MAX_OUTPUT)
          return fail("max_total_string_length_exceeded");
        start++;
      }
      if (final) {
        content += points.slice(start + covered).join("");
        if (outputLength + content.length > MAX_OUTPUT)
          return fail("max_total_string_length_exceeded");
        tail = "";
        closed = true;
      } else {
        tail = points.slice(start).join("") + pending;
      }
      outputLength += content.length;
      const report = createRedactionReport(reasons, []);
      return {
        ok: true,
        value: { content, final, retainedCodeUnits: tail.length },
        report,
        warnings: report.warnings,
      };
    } catch {
      return fail(signal?.aborted ? "redaction_aborted" : "detector_failed");
    } finally {
      busy = false;
    }
  }

  return {
    push: (chunk) => process(chunk, false),
    close: () => process("", true),
  };
}
