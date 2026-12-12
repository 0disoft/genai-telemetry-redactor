import { addAbortListener } from "node:events";
import type { RedactionOptions } from "./types.js";

export type DetectorControl = {
  signal: AbortSignal;
  deadlineEpochMs?: number;
  checkDeadline(): void;
  dispose(): void;
  failureCode():
    "detector_timeout" | "max_total_duration_exceeded" | "redaction_aborted";
};

// Node converts delays above the signed 32-bit range to a 1 ms timer.
function scheduleTimeout(expire: () => void, delay: number) {
  const maxDelay = 2_147_483_647;
  const deadline = Date.now() + delay;
  let timer: ReturnType<typeof setTimeout>;
  function schedule(remaining: number) {
    if (remaining <= maxDelay) {
      timer = setTimeout(expire, remaining);
    } else {
      timer = setTimeout(() => schedule(deadline - Date.now()), maxDelay);
    }
  }
  schedule(delay);
  return () => clearTimeout(timer);
}

export function createDetectorControl(
  options: RedactionOptions,
  totalDeadlineEpochMs: number | undefined,
): DetectorControl {
  const timeoutMs = options.limits?.maxDetectorDurationMs;
  const parentSignal = options.signal;
  const controller = new AbortController();
  let detectorTimedOut = false;
  let totalTimedOut = false;

  const abortFromParent = () => {
    controller.abort();
  };
  const subscription =
    parentSignal && !parentSignal.aborted
      ? addAbortListener(parentSignal, abortFromParent)
      : undefined;
  if (parentSignal?.aborted) controller.abort();

  const normalizedTimeoutMs =
    timeoutMs === undefined ? undefined : Math.max(0, timeoutMs);
  const cancelDetectorTimer =
    normalizedTimeoutMs === undefined
      ? undefined
      : scheduleTimeout(() => {
          detectorTimedOut = true;
          controller.abort();
        }, normalizedTimeoutMs);
  const totalRemainingMs =
    totalDeadlineEpochMs === undefined
      ? undefined
      : Math.max(0, totalDeadlineEpochMs - Date.now());
  const cancelTotalTimer =
    totalRemainingMs === undefined
      ? undefined
      : totalRemainingMs === 0
        ? (() => {
            totalTimedOut = true;
            controller.abort();
            return undefined;
          })()
        : scheduleTimeout(() => {
            totalTimedOut = true;
            controller.abort();
          }, totalRemainingMs);

  const control: DetectorControl = {
    signal: controller.signal,
    checkDeadline() {
      // Microtasks can finish before an overdue timer gets a turn.
      if (controller.signal.aborted || effectiveDeadlineEpochMs === undefined)
        return;
      if (Date.now() < effectiveDeadlineEpochMs) return;
      totalTimedOut = effectiveDeadlineEpochMs === totalDeadlineEpochMs;
      detectorTimedOut = !totalTimedOut;
      controller.abort();
    },
    dispose() {
      cancelDetectorTimer?.();
      cancelTotalTimer?.();
      subscription?.[Symbol.dispose]();
    },
    failureCode() {
      if (
        totalTimedOut ||
        (totalDeadlineEpochMs !== undefined &&
          Date.now() >= totalDeadlineEpochMs &&
          !detectorTimedOut)
      ) {
        return "max_total_duration_exceeded";
      }

      return detectorTimedOut ? "detector_timeout" : "redaction_aborted";
    },
  };

  const detectorDeadlineEpochMs =
    normalizedTimeoutMs === undefined
      ? undefined
      : Date.now() + normalizedTimeoutMs;
  const effectiveDeadlineEpochMs = earliestDeadlineEpochMs(
    detectorDeadlineEpochMs,
    totalDeadlineEpochMs,
  );

  if (effectiveDeadlineEpochMs !== undefined) {
    control.deadlineEpochMs = effectiveDeadlineEpochMs;
  }

  return control;
}

function earliestDeadlineEpochMs(
  left: number | undefined,
  right: number | undefined,
): number | undefined {
  if (left === undefined) {
    return right;
  }

  if (right === undefined) {
    return left;
  }

  return Math.min(left, right);
}
