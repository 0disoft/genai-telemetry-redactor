import { resolveDetectors } from "./detector-policy.js";
import { createEmptyReport, createFailure } from "./report.js";
import { resolveRedactionOperationOptions } from "./redaction-profile.js";
import { redactText } from "./redact-text.js";
import type {
  BuiltInDetectorName,
  RedactionOptions,
  RedactionResult,
  RedactionWarning,
  SafeRedactionError,
} from "./types.js";

const DEFAULT_MAX_STREAM_BUFFER_LENGTH = 65_536;
const TRAILING_BEARER_CONTEXT = /(^|[^A-Za-z0-9_])(?:Bearer|Token|Basic)$/i;
const WHITESPACE = /\s/u;

export type BuiltInRollingTextStreamOptions = Omit<
  RedactionOptions,
  "builtInDetectors" | "detectors"
> & {
  builtInDetectors?: readonly BuiltInDetectorName[];
  detectors?: never;
};

export type RollingTextStreamChunk = {
  content: string;
  final: boolean;
  retainedCodeUnits: number;
};

export type RollingTextStreamRedactor = {
  push(chunk: string): Promise<RedactionResult<RollingTextStreamChunk>>;
  close(): Promise<RedactionResult<RollingTextStreamChunk>>;
};

type BudgetState = {
  totalStringCodeUnits: number;
  totalRedactions: number;
  detectorRuns: number;
  redactionDurationMs: number;
};

export function createBuiltInRollingTextStreamRedactor(
  inputOptions: BuiltInRollingTextStreamOptions = {},
): RollingTextStreamRedactor {
  const optionsResult = resolveRedactionOperationOptions(inputOptions);
  if (!optionsResult.ok) {
    return failedRollingStreamRedactor(optionsResult.error);
  }

  const options = optionsResult.value;
  if (
    options.detectors !== undefined ||
    options.builtInDetectors === false ||
    options.builtInDetectors?.length === 0
  ) {
    return failedRollingStreamRedactor({
      code: "invalid_redaction_options",
      message:
        "Rolling stream redaction requires at least one built-in detector and does not accept custom detectors or profiles.",
    });
  }

  const detectorsResult = resolveDetectors(options);
  if (!detectorsResult.ok) {
    return failedRollingStreamRedactor(detectorsResult.error);
  }
  const detectorCount = detectorsResult.value.length;
  const maxStreamBufferLength = Math.max(
    0,
    options.limits?.maxStreamBufferLength ?? DEFAULT_MAX_STREAM_BUFFER_LENGTH,
  );
  const budgets: BudgetState = {
    totalStringCodeUnits: 0,
    totalRedactions: 0,
    detectorRuns: 0,
    redactionDurationMs: 0,
  };
  // Keep the already scanned scheme chain (including its trailing whitespace)
  // separate from the unfinished word that the next chunk can still change.
  let schemeChain = "";
  let buffer = "";
  let failed: RedactionResult<never> | undefined;
  let closed = false;
  let operationInProgress = false;
  let generation = 0;

  const failTerminal = (
    code: SafeRedactionError["code"],
    message: string,
  ): RedactionResult<never> => {
    schemeChain = "";
    buffer = "";
    failed = streamFailure(code, message, [{ code }]);
    return failed;
  };

  const rejectConcurrentOperation = (): RedactionResult<never> => {
    generation += 1;
    return failTerminal(
      "stream_operation_in_progress",
      "Rolling stream redaction accepts only one awaited operation at a time.",
    );
  };

  const redactPrefix = async (
    prefix: string,
    final: boolean,
    operationGeneration: number,
  ): Promise<RedactionResult<RollingTextStreamChunk>> => {
    if (prefix.length === 0 && !final) {
      return retainedChunk(schemeChain.length + buffer.length);
    }

    const budgetFailure = checkBudgetBeforeDetectorRun(
      options,
      budgets,
      detectorCount,
    );
    if (budgetFailure) {
      return failTerminal(budgetFailure.code, budgetFailure.message);
    }

    const result = await redactText(
      prefix,
      optionsForRemainingBudgets(options, budgets),
    );
    if (generation !== operationGeneration || failed) {
      return failed ?? rejectConcurrentOperation();
    }
    if (!result.ok) {
      schemeChain = "";
      buffer = "";
      failed = result;
      return result;
    }

    budgets.totalRedactions += result.report.totalRedactions;
    budgets.detectorRuns += result.report.timings?.detectorRuns ?? 0;
    budgets.redactionDurationMs += result.report.timings?.durationMs ?? 0;
    return {
      ...result,
      value: {
        content: result.value,
        final,
        retainedCodeUnits: schemeChain.length + buffer.length,
      },
    };
  };

  return {
    async push(chunk) {
      if (failed) {
        return failed;
      }
      if (closed) {
        return streamFailure(
          "stream_closed",
          "Rolling stream redaction cannot accept chunks after close.",
          [{ code: "stream_closed" }],
        );
      }
      if (operationInProgress) {
        return rejectConcurrentOperation();
      }

      operationInProgress = true;
      const operationGeneration = generation;
      try {
        if (options.signal?.aborted) {
          return failTerminal(
            "redaction_aborted",
            "Rolling stream redaction was aborted.",
          );
        }
        if (typeof chunk !== "string") {
          return failTerminal(
            "unsupported_provider_shape",
            "Rolling stream redaction chunks must be strings.",
          );
        }

        budgets.totalStringCodeUnits += chunk.length;
        const maxTotalStringLength = options.limits?.maxTotalStringLength;
        if (
          maxTotalStringLength !== undefined &&
          budgets.totalStringCodeUnits > maxTotalStringLength
        ) {
          return failTerminal(
            "max_total_string_length_exceeded",
            "Rolling stream redaction exceeded the configured total string length.",
          );
        }

        const chunkHasWhitespace = WHITESPACE.test(chunk);
        const candidateLength =
          schemeChain.length + buffer.length + chunk.length;
        if (!chunkHasWhitespace && candidateLength > maxStreamBufferLength) {
          return failTerminal(
            "max_stream_buffer_length_exceeded",
            "Rolling stream redaction exceeded the configured retained buffer length.",
          );
        }

        if (!chunkHasWhitespace) {
          buffer += chunk;
          return await redactPrefix("", false, operationGeneration);
        }
        const candidate = buffer + chunk;
        // Leading whitespace extends the previous separator. If every new
        // complete word is another scheme, the whole chain stays pending.
        const scan = schemeChain ? candidate.trimStart() : candidate;
        const boundary = findBuiltInSafeFlushIndex(scan);
        const split =
          boundary === 0 ? 0 : candidate.length - scan.length + boundary;
        const flushed = split === 0 ? 0 : schemeChain.length + split;
        if (candidateLength - flushed > maxStreamBufferLength) {
          return failTerminal(
            "max_stream_buffer_length_exceeded",
            "Rolling stream redaction exceeded the configured retained buffer length.",
          );
        }
        const prefix =
          split === 0 ? "" : schemeChain + candidate.slice(0, split);
        let wordStart = candidate.length;
        while (
          wordStart > split &&
          !WHITESPACE.test(candidate.charAt(wordStart - 1))
        )
          wordStart--;
        schemeChain =
          (split === 0 ? schemeChain : "") + candidate.slice(split, wordStart);
        buffer = candidate.slice(wordStart);
        return await redactPrefix(prefix, false, operationGeneration);
      } finally {
        if (generation === operationGeneration) {
          operationInProgress = false;
        }
      }
    },
    async close() {
      if (failed) {
        return failed;
      }
      if (closed) {
        return streamFailure(
          "stream_already_closed",
          "Rolling stream redaction has already been closed.",
          [{ code: "stream_already_closed" }],
        );
      }
      if (operationInProgress) {
        return rejectConcurrentOperation();
      }

      operationInProgress = true;
      const operationGeneration = generation;
      try {
        const prefix = schemeChain + buffer;
        schemeChain = "";
        buffer = "";
        return await redactPrefix(prefix, true, operationGeneration);
      } finally {
        closed = true;
        if (generation === operationGeneration) {
          operationInProgress = false;
        }
      }
    },
  };
}

export function findBuiltInSafeFlushIndex(buffer: string): number {
  let lastWhitespace: RegExpExecArray | undefined;
  const whitespace = /\s+/g;
  for (
    let match = whitespace.exec(buffer);
    match;
    match = whitespace.exec(buffer)
  ) {
    lastWhitespace = match;
  }
  if (!lastWhitespace) {
    return 0;
  }

  let end = lastWhitespace.index;
  let boundary = end + lastWhitespace[0].length;
  // A scheme can be part of a URL or itself the previous scheme's token.
  // Keep the complete segment and any preceding scheme chain together.
  while (end > 0) {
    let start = end;
    while (start > 0 && !WHITESPACE.test(buffer.charAt(start - 1))) start--;
    const segment = buffer.slice(start, end);
    if (!TRAILING_BEARER_CONTEXT.test(segment)) break;
    if (/^\((?:Bearer|Token|Basic)$/i.test(segment)) return start + 1;
    boundary = start;
    end = start;
    while (end > 0 && WHITESPACE.test(buffer.charAt(end - 1))) end--;
  }
  return boundary;
}

function checkBudgetBeforeDetectorRun(
  options: RedactionOptions,
  budgets: BudgetState,
  detectorCount: number,
): SafeRedactionError | undefined {
  const maxDetectorRuns = options.limits?.maxDetectorRuns;
  if (
    maxDetectorRuns !== undefined &&
    budgets.detectorRuns + detectorCount > maxDetectorRuns
  ) {
    return {
      code: "max_detector_runs_exceeded",
      message:
        "Rolling stream redaction exceeded the configured detector execution limit.",
    };
  }

  const maxTotalDurationMs = options.limits?.maxTotalDurationMs;
  if (
    maxTotalDurationMs !== undefined &&
    budgets.redactionDurationMs >= maxTotalDurationMs
  ) {
    return {
      code: "max_total_duration_exceeded",
      message:
        "Rolling stream redaction exceeded the configured total duration.",
    };
  }
  return undefined;
}

function optionsForRemainingBudgets(
  options: RedactionOptions,
  budgets: BudgetState,
): RedactionOptions {
  const limits = { ...options.limits };
  if (limits.maxTotalDetections !== undefined) {
    limits.maxTotalDetections = Math.max(
      0,
      limits.maxTotalDetections - budgets.totalRedactions,
    );
  }
  if (limits.maxTotalDurationMs !== undefined) {
    limits.maxTotalDurationMs = Math.max(
      0,
      limits.maxTotalDurationMs - budgets.redactionDurationMs,
    );
  }
  return { ...options, limits };
}

function failedRollingStreamRedactor(
  error: SafeRedactionError,
): RollingTextStreamRedactor {
  const warnings: RedactionWarning[] = [{ code: error.code }];
  const failure = createFailure<never>(error.code, error.message, warnings);
  return {
    async push() {
      return failure;
    },
    async close() {
      return failure;
    },
  };
}

function retainedChunk(
  retainedCodeUnits: number,
): RedactionResult<RollingTextStreamChunk> {
  return {
    ok: true,
    value: {
      content: "",
      final: false,
      retainedCodeUnits,
    },
    report: createEmptyReport(),
    warnings: [],
  };
}

function streamFailure<T>(
  code: SafeRedactionError["code"],
  message: string,
  warnings: RedactionWarning[],
): RedactionResult<T> {
  return createFailure(code, message, warnings);
}
