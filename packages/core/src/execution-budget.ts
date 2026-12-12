import type { DetectorResolution } from "./detector-policy.js";
import type { RedactionOptions } from "./types.js";

export const DEFAULT_MAX_STREAM_BUFFER_LENGTH = 65_536;
export const DEFAULT_MAX_STRING_LENGTH = 128_000;
export const DEFAULT_MAX_OBJECT_DEPTH = 16;
export const DEFAULT_MAX_OBJECT_KEYS = 1_000;
export const DEFAULT_MAX_ARRAY_LENGTH = 1_000;
export const DEFAULT_MAX_TOTAL_NODES = 10_000;

export function deadlineFromOptions(
  options: RedactionOptions,
  start = Date.now(),
) {
  const duration = options.limits?.maxTotalDurationMs;
  return duration === undefined ? undefined : start + duration;
}

// One instance per operation. Never attach mutable usage to a reusable profile
// or infer detector work from the number of replacements in a public report.
export class ExecutionBudget {
  readonly maxTotalNodes: number;
  readonly maxTotalStringLength: number;
  readonly maxDetectorRuns: number;
  readonly deadline: number | undefined;
  detectorPlan?: DetectorResolution;
  audit?: {
    path: string;
    edits: Set<string>;
    omissions: Set<string>;
    ranges: string[];
  };
  remainingDetections: number;
  nodes = 0;
  stringLength = 0;
  detectorRuns = 0;

  constructor(
    options: RedactionOptions,
    mode: "aggregate" | "rolling" = "aggregate",
  ) {
    const limits = options.limits;
    // Rolling streams count active redaction time separately from idle time
    // and historically only enforce explicitly configured aggregate limits.
    const rolling = mode === "rolling";
    this.deadline = rolling ? undefined : deadlineFromOptions(options);
    this.maxTotalNodes = limits?.maxTotalNodes ?? DEFAULT_MAX_TOTAL_NODES;
    this.maxTotalStringLength =
      limits?.maxTotalStringLength ?? (rolling ? Infinity : 1_000_000);
    this.maxDetectorRuns =
      limits?.maxDetectorRuns ?? (rolling ? Infinity : 50_000);
    this.remainingDetections =
      limits?.maxTotalDetections ?? (rolling ? Infinity : 10_000);
  }

  get remainingNodes() {
    return Math.max(0, this.maxTotalNodes - this.nodes);
  }

  get expired() {
    return this.deadline !== undefined && Date.now() >= this.deadline;
  }
}
