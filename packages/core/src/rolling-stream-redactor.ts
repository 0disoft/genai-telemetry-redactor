import { DEFAULT_BUILT_INS } from "./built-in-detectors.js";
import { resolveDetectors } from "./detector-policy.js";
import { createFailure } from "./report.js";
import { resolveRedactionOperationOptions } from "./redaction-profile.js";
import { redactTextWithBudget } from "./redact-text.js";
import type {
  RedactionOptions,
  RedactionResult,
  RedactionWarning,
  SafeRedactionError,
} from "./types.js";
import {
  ExecutionBudget,
  DEFAULT_MAX_STREAM_BUFFER_LENGTH,
} from "./execution-budget.js";

const TRAILING_BEARER_CONTEXT = /(^|[^A-Za-z0-9_])(?:Bearer|Token|Basic)$/i;
const WHITESPACE = /\s/u;

export type BuiltInRollingTextStreamOptions = Omit<
  RedactionOptions,
  "builtInDetectors" | "detectors" | "scopes" | "fieldRules"
> & {
  builtInDetectors?: readonly (typeof DEFAULT_BUILT_INS)[number][];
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
    options.scopes !== undefined ||
    options.fieldRules !== undefined ||
    options.builtInDetectors === false ||
    options.builtInDetectors?.length === 0 ||
    options.builtInDetectors?.some(
      (name) => !DEFAULT_BUILT_INS.some((allowed) => allowed === name),
    )
  ) {
    return failedRollingStreamRedactor({
      code: "invalid_redaction_options",
      message:
        "Rolling streams accept only the four reviewed default detectors without structural policies.",
    });
  }

  return createRollingStreamWithBudget(
    options,
    new ExecutionBudget(options, "rolling"),
  );
}

// The SDK uses only profile-verified Chat output. Retain the original base
// detector plan for other parts sharing the same execution budget.
export function createRollingStreamWithBudget(
  options: RedactionOptions,
  budget: ExecutionBudget,
  scope?: "output",
): RollingTextStreamRedactor {
  const detectorsResult = (budget.detectorPlan ??= resolveDetectors(options));
  if (!detectorsResult.ok) {
    return failedRollingStreamRedactor(detectorsResult.error);
  }

  const maxStreamBufferLength = Math.max(
    0,
    options.limits?.maxStreamBufferLength ?? DEFAULT_MAX_STREAM_BUFFER_LENGTH,
  );

  let redactionDurationMs = 0;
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

    const duration = options.limits?.maxTotalDurationMs;
    if (duration !== undefined && redactionDurationMs >= duration) {
      return failTerminal(
        "max_total_duration_exceeded",
        "Rolling stream redaction exceeded the configured total duration.",
      );
    }
    const result = await redactTextWithBudget(
      prefix,
      duration === undefined
        ? options
        : {
            ...options,
            limits: {
              ...options.limits,
              maxTotalDurationMs: duration - redactionDurationMs,
            },
          },
      budget,
      undefined,
      scope,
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

    redactionDurationMs += result.report.timings?.durationMs ?? 0;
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

        budget.stringLength += chunk.length;
        if (budget.stringLength > budget.maxTotalStringLength) {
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
          // Keep the operation in flight until the next microtask even when
          // no prefix can be released. Concurrent misuse invalidates both calls.
          await Promise.resolve();
          return failed ?? retainedChunk(schemeChain.length + buffer.length);
        }
        const candidate = buffer + chunk;
        // Leading whitespace extends the previous separator. If every new
        // complete word is another scheme, the whole chain stays pending.
        const scan = schemeChain ? candidate.trimStart() : candidate;
        const tailStart = lastWordStart(scan);
        const boundary = safeFlushBoundary(scan, tailStart);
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
        const wordStart = candidate.length - scan.length + tailStart;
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
  return safeFlushBoundary(buffer, lastWordStart(buffer));
}

function lastWordStart(buffer: string): number {
  let start = buffer.length;
  while (start > 0 && !WHITESPACE.test(buffer.charAt(start - 1))) start--;
  return start;
}

function safeFlushBoundary(buffer: string, boundary: number): number {
  if (boundary === 0) return 0;
  let end = buffer.slice(0, boundary).trimEnd().length;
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
    report: {
      status: "unchanged",
      totalRedactions: 0,
      countsByReason: {},
      warnings: [],
    },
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
