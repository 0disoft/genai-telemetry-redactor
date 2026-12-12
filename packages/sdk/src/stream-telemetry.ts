import { responsesEvents } from "./responses-events.js";
import { normalizeStreamOptions } from "./stream-options.js";
import { mapRedactionReportToGenAIMetadata } from "../../otel/src/index.js";
import {
  createBuiltInRollingTextStreamRedactor,
  describeRedactionProfile,
  type RedactionProfile,
  type RedactionResult,
  type SafeRedactionErrorCode,
} from "../../core/src/index.js";
import {
  ExecutionBudget,
  DEFAULT_MAX_STREAM_BUFFER_LENGTH,
  DEFAULT_MAX_ARRAY_LENGTH,
} from "../../core/src/execution-budget.js";
import { resolveRedactionOperationOptions } from "../../core/src/redaction-profile.js";
import { createRedactionReportAccumulator } from "../../core/src/report.js";
import { createProgressiveParts, redactCompletePart } from "./stream-parts.js";
import { StreamDiagnostics } from "./stream-diagnostics.js";
import { metadataOptions, streamUsage } from "./metadata.js";
import {
  chatEvents,
  anthropicEvents,
  StreamFailure,
} from "./provider-events.js";
import type {
  TelemetryRedactorOptions,
  TelemetryStreamOptions,
  TelemetryStreamEvent,
  TelemetryStreamPart,
} from "./types.js";
import {
  finalizeReport,
  sanitizeReportContext,
} from "./with-redacted-telemetry.js";

// A provider may stop producing events altogether. Release our wait without
// waiting on a provider that ignores return() while next() is pending.
async function read(
  iterator: AsyncIterator<unknown>,
  budget: ExecutionBudget,
  signal?: AbortSignal,
) {
  if (!signal && budget.deadline === undefined) return iterator.next();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: () => void = () => {};
  try {
    const interrupted = new Promise<never>((_, reject) => {
      abort = () => reject(new StreamFailure("redaction_aborted"));
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      if (budget.deadline !== undefined) {
        const delay = budget.deadline - Date.now();
        if (delay <= 2147483647)
          timer = setTimeout(
            () => reject(new StreamFailure("max_total_duration_exceeded")),
            Math.max(0, delay),
          );
      }
    });
    return await Promise.race([iterator.next(), interrupted]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

const textPart = Object.freeze({ kind: "text", index: 0 } as const);

export async function* streamTelemetry(
  events: AsyncIterable<unknown>,
  input: TelemetryStreamOptions = {},
  defaults: TelemetryRedactorOptions,
  profile: RedactionProfile,
  rollingAllowed: boolean,
): AsyncGenerator<TelemetryStreamEvent> {
  const reports = createRedactionReportAccumulator();
  const parts: TelemetryStreamPart[] = [];
  let iterator: AsyncIterator<unknown> | undefined;
  let code: SafeRedactionErrorCode | undefined;
  let context = sanitizeReportContext(undefined);
  let telemetry = metadataOptions(defaults.telemetry);
  let signal: AbortSignal | undefined;
  let diagnostics: StreamDiagnostics | undefined;
  let sequence = 0;
  let started = false;
  let singleChoice = false;
  let delivered = false;
  function take<T>(result: RedactionResult<T>) {
    reports.add(result.report);
    if (!result.ok) throw new StreamFailure(result.error.code);
    return result.value;
  }
  try {
    signal = input.signal;
    context = sanitizeReportContext(input.reportContext);
    telemetry = metadataOptions(telemetry, input.telemetry);
    const resolved = resolveRedactionOperationOptions({ profile, signal });
    if (!resolved.ok) throw new StreamFailure("invalid_redaction_options");
    const {
      mode,
      extractUsage,
      streamDiagnostics,
      progressiveParts,
      profileRolling,
      maxActiveParts,
      maxPendingOutputLength,
      incrementalToolArguments,
    } = normalizeStreamOptions(input, defaults.adapter, rollingAllowed);
    const usage = extractUsage ? streamUsage(defaults.adapter) : undefined;
    if (streamDiagnostics) diagnostics = new StreamDiagnostics();
    const options = resolved.value;
    const budget = new ExecutionBudget(options);
    const limit = options.limits?.maxArrayLength ?? DEFAULT_MAX_ARRAY_LENGTH;
    const capacity =
      options.limits?.maxStreamBufferLength ?? DEFAULT_MAX_STREAM_BUFFER_LENGTH;
    const check = () => {
      if (signal?.aborted) throw new StreamFailure("redaction_aborted");
      if (budget.expired)
        throw new StreamFailure("max_total_duration_exceeded");
    };
    const independent = progressiveParts
      ? createProgressiveParts({
          options,
          budget,
          capacity,
          diagnostics,
          maxActiveParts,
          maxPendingOutputLength,
          incrementalToolArguments,
          take,
          check,
          chat: defaults.adapter === "openai-compatible",
          rollText:
            defaults.adapter === "openai-compatible" &&
            (profileRolling || rollingAllowed) &&
            describeRedactionProfile(profile).rollingEligible,
        })
      : undefined;
    singleChoice = mode === "progressive" && !independent;
    const rolling = singleChoice
      ? createBuiltInRollingTextStreamRedactor({
          limits: {
            ...options.limits,
            maxDetectorRuns: budget.maxDetectorRuns,
            maxTotalStringLength: budget.maxTotalStringLength,
            maxTotalDetections: budget.remainingDetections,
          },
          ...(signal ? { signal } : {}),
        })
      : undefined;
    let retained = 0;
    let fragment = "";
    const append = (part: TelemetryStreamPart, text: string) => {
      if (rolling) {
        fragment = text;
        return;
      }
      retained += text.length;
      if (retained > capacity)
        throw new StreamFailure("max_stream_buffer_length_exceeded");
      if (retained > budget.maxTotalStringLength)
        throw new StreamFailure("max_total_string_length_exceeded");
      diagnostics?.retained(retained);
      part.content += text;
    };
    const charge = () => {
      if (++budget.nodes > budget.maxTotalNodes)
        throw new StreamFailure("max_total_nodes_exceeded");
    };
    const consume = independent?.append ?? append;
    const receive = diagnostics
      ? (part: TelemetryStreamPart, text: string) => {
          consume(part, text);
          diagnostics?.open(part);
        }
      : consume;
    const parser =
      defaults.adapter === "openai-responses"
        ? responsesEvents(
            limit,
            receive,
            charge,
            independent?.seal,
            diagnostics?.close,
          )
        : defaults.adapter === "anthropic-messages"
          ? anthropicEvents(
              limit,
              receive,
              independent?.seal,
              diagnostics?.close,
            )
          : chatEvents(
              limit,
              !!rolling,
              receive,
              charge,
              independent?.seal,
              diagnostics?.close,
            );
    check();
    const source = events[Symbol.asyncIterator]();
    iterator = source;
    while (true) {
      check();
      const next = diagnostics
        ? await diagnostics.measure("providerWaitMs", () =>
            read(source, budget, signal),
          )
        : await read(source, budget, signal);
      check();
      if (next.done) {
        iterator = undefined;
        break;
      }
      charge();
      if (mode === "metadata-only" && !usage) continue;
      const value = next.value;
      usage?.push(value);
      if (mode === "metadata-only") continue;
      fragment = "";
      parser.push(value);
      // Finish validating the whole provider event before releasing any part.
      if (independent) {
        // Pop in delivery order so consumed payloads are not held across yields.
        const ready = (await independent.drain()).reverse();
        if (diagnostics && ready.some((e) => e.type === "part-delta"))
          diagnostics.ready();
        for (let event = ready.pop(); event; event = ready.pop()) {
          check();
          if (event.type === "part-delta") delivered = true;
          if (diagnostics && event.type === "part-end")
            diagnostics.values.completedParts++;
          yield event;
        }
      } else if (rolling && fragment) {
        const chunk = take(await rolling.push(fragment));
        check();
        diagnostics?.retained(chunk.retainedCodeUnits);
        if (chunk.content) {
          diagnostics?.pending(chunk.content.length);
          diagnostics?.ready();
          if (!started) {
            started = true;
            yield { type: "part-start", part: textPart };
            check();
          }
          delivered = true;
          yield {
            type: "part-delta",
            part: textPart,
            sequence: sequence++,
            content: chunk.content,
          };
        }
      }
    }
    if (mode === "metadata-only") {
      reports.addWarnings([{ code: "streaming_content_omitted" }]);
    } else {
      const pending = parser.finish();
      if (rolling) {
        const tail = take(await rolling.close());
        if (tail.content)
          parts.push({ kind: "text", index: 0, content: tail.content });
      } else if (!independent) {
        for (const part of pending) {
          check();
          const redacted = await redactCompletePart(
            part,
            options,
            budget,
            take,
            diagnostics,
          );
          if (redacted) parts.push(redacted);
        }
      }
    }
    check();
    if (usage)
      telemetry = metadataOptions({ tokenUsage: usage.finish() }, telemetry);
    if (diagnostics && !independent) {
      diagnostics.pending(parts.reduce((n, p) => n + p.content.length, 0));
      if (parts.length) diagnostics.ready();
      diagnostics.values.completedParts = rolling
        ? Number(started || parts.length > 0)
        : parts.length;
    }
  } catch (error) {
    code =
      error instanceof StreamFailure
        ? error.code
        : "unsupported_provider_shape";
    parts.length = 0;
    reports.markFailed();
    if (!reports.snapshot().warnings.some((w) => w.code === code))
      reports.addWarnings([{ code }]);
  } finally {
    if (iterator) {
      try {
        const closing = iterator.return?.();
        if (closing) {
          if (
            code === "redaction_aborted" ||
            code === "max_total_duration_exceeded"
          )
            void Promise.resolve(closing).catch(() => {});
          else await closing;
        }
      } catch {
        /* Provider cleanup errors never escape to telemetry. */
      }
    }
  }
  const snapshot = reports.snapshot();
  if (diagnostics)
    snapshot.timings = { ...snapshot.timings, stream: diagnostics.values };
  const { finalReport: report, telemetry: mapped } = await finalizeReport(
    { ...defaults, telemetry },
    snapshot,
    context,
  );
  if (code) {
    yield {
      type: "error",
      delivery: delivered ? "partial" : "none",
      report,
      telemetry: mapped,
      error: { code, message: "Provider stream redaction failed." },
    };
    return;
  }

  // All validation and callback work must finish before atomic delivery.
  // Each yield is a new cancellation boundary, even after provider EOF.
  for (const event of finalParts(parts, singleChoice, started, sequence)) {
    if (signal?.aborted) break;
    if (event.type === "part-delta") delivered = true;
    yield event;
  }
  if (signal?.aborted) {
    const aborted = "redaction_aborted" as const;
    const failure = {
      ...report,
      status: "failed" as const,
      warnings: [...report.warnings, { code: aborted }],
    };
    yield {
      type: "error",
      delivery: delivered ? "partial" : "none",
      report: failure,
      telemetry: mapRedactionReportToGenAIMetadata(failure, telemetry),
      error: {
        code: aborted,
        message: "Provider stream redaction was aborted.",
      },
    };
    return;
  }
  yield { type: "complete", report, telemetry: mapped };
}

function* finalParts(
  parts: TelemetryStreamPart[],
  singleChoice: boolean,
  started: boolean,
  sequence: number,
): Generator<TelemetryStreamEvent> {
  if (singleChoice) {
    const tail = parts[0];
    if (tail) {
      if (!started) yield { type: "part-start", part: textPart };
      yield {
        type: "part-delta",
        part: textPart,
        sequence,
        content: tail.content,
      };
    }
    if (started || tail) yield { type: "part-end", part: textPart };
    return;
  }
  for (const { content, ...ref } of parts) {
    const part = Object.freeze(ref);
    yield { type: "part-start", part };
    yield { type: "part-delta", part, sequence: 0, content };
    yield { type: "part-end", part };
  }
}
