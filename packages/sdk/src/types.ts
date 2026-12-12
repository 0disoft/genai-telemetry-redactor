import type {
  RedactionOperationOptions,
  RedactionProfileConfig,
  RedactionProfile,
  RedactionReport,
  RedactionResult,
  RedactionWarning,
  SafeRedactionError,
} from "../../core/src/index.js";
import type { AnthropicMessagesOptions } from "../../anthropic-messages/src/index.js";
import type { OpenAICompatibleOptions } from "../../openai-compatible/src/index.js";
import type {
  OtelGenAIMetadata,
  OtelGenAIMetadataOptions,
} from "../../otel/src/index.js";

export type RedactedTelemetryAdapter =
  "anthropic-messages" | "openai-compatible" | "openai-responses";

export type RedactedTelemetryReportContext = {
  operationId?: string;
  attemptId?: string;
  idempotencyKey?: string;
  droppedContextKeys: string[];
};

export type RedactedTelemetryReportCallback = (
  report: RedactionReport,
  telemetry: OtelGenAIMetadata,
  context: RedactedTelemetryReportContext,
) => void | Promise<void>;

export type WithRedactedTelemetryOptions = {
  adapter: RedactedTelemetryAdapter;
  request: unknown;
  response?: unknown;
  redaction?: RedactionOperationOptions;
  anthropicMessages?: Pick<
    AnthropicMessagesOptions,
    "redactToolNames" | "extendedBlocks"
  >;
  openAICompatible?: Pick<OpenAICompatibleOptions, "redactToolNames">;
  telemetry?: OtelGenAIMetadataOptions;
  extractMetadata?: boolean;
  reportContext?: {
    operationId?: string;
    attemptId?: string;
    idempotencyKey?: string;
  };
  onReport?: RedactedTelemetryReportCallback;
};

export type WithRedactedTelemetryValue = {
  redactedRequest: unknown;
  redactedResponse?: unknown;
  telemetry: OtelGenAIMetadata;
  report: RedactionReport;
  reportContext: RedactedTelemetryReportContext;
  warnings: RedactionWarning[];
};

export type WithRedactedTelemetryFailure = {
  ok: false;
  telemetry: OtelGenAIMetadata;
  report: RedactionReport;
  reportContext: RedactedTelemetryReportContext;
  warnings: RedactionWarning[];
  error: SafeRedactionError;
};

export type WithRedactedTelemetrySuccess =
  RedactionResult<WithRedactedTelemetryValue> & {
    ok: true;
    telemetry: OtelGenAIMetadata;
    reportContext: RedactedTelemetryReportContext;
  };

export type WithRedactedTelemetryResult =
  WithRedactedTelemetrySuccess | WithRedactedTelemetryFailure;

export type TelemetryRedactorOptions = Omit<
  WithRedactedTelemetryOptions,
  "request" | "response" | "reportContext" | "redaction"
> & {
  redaction?: RedactionProfileConfig | { profile: RedactionProfile };
};

export type TelemetryRedactionCall = Pick<
  WithRedactedTelemetryOptions,
  "request" | "response" | "reportContext" | "telemetry"
> & { signal?: AbortSignal };

export type TelemetryRedactor = {
  readonly stream: (
    events: AsyncIterable<unknown>,
    options?: TelemetryStreamOptions,
  ) => AsyncIterableIterator<TelemetryStreamEvent>;
  readonly redact: (
    call: TelemetryRedactionCall,
  ) => Promise<WithRedactedTelemetryResult>;
  readonly run: <T>(
    call: Omit<TelemetryRedactionCall, "response"> & {
      execute: () => Promise<T>;
    },
  ) => Promise<{ response: T; redaction: WithRedactedTelemetryResult }>;
};

export type TelemetryStreamOptions = Pick<
  TelemetryRedactionCall,
  "signal" | "reportContext" | "telemetry"
> & {
  /** Read documented token counters from provider events on success. */
  extractUsage?: boolean;
  /** Include aggregate stream measurements in report.timings and telemetry. */
  streamDiagnostics?: boolean;
  mode?: "metadata-only" | "atomic" | "progressive";
  /** In progressive mode, deliver each Chat choice, Responses item or Anthropic block independently. */
  progressiveParts?: boolean;
  /** Opt in to rolling eligible Chat output with independent progressive parts. */
  profileRolling?: boolean;
  /** Maximum simultaneous text and tool parts in independent progressive delivery. */
  maxActiveParts?: number;
  /** Maximum UTF-16 units in the redacted batch awaiting delivery. */
  maxPendingOutputLength?: number;
  /** Parse tool JSON across fragments instead of at the part boundary. */
  incrementalToolArguments?: boolean;
};

export type PartRef =
  | { readonly kind: "text"; readonly index: number }
  | {
      readonly kind: "tool_arguments";
      readonly index: number;
      readonly toolIndex: number;
    };

export type TelemetryStreamPart = PartRef & { content: string };

export type TelemetryStreamEvent =
  | { type: "part-start"; part: PartRef }
  | { type: "part-delta"; part: PartRef; sequence: number; content: string }
  | { type: "part-end"; part: PartRef }
  | ({ report: RedactionReport; telemetry: OtelGenAIMetadata } & (
      | { type: "complete" }
      | {
          type: "error";
          delivery: "none" | "partial";
          error: SafeRedactionError;
        }
    ));

export type ProgressiveStreamOptions = Omit<
  TelemetryStreamOptions,
  "mode" | "progressiveParts"
>;

export type TelemetryCollectionOptions = {
  /** Maximum number of parts across the operation, including empty parts. */
  maxCollectedParts?: number;
  /** Maximum cumulative UTF-16 length of redacted deltas. */
  maxCollectedLength?: number;
};

export type CompletedTelemetryEvent =
  | { type: "part"; part: TelemetryStreamPart }
  | Extract<TelemetryStreamEvent, { type: "complete" | "error" }>;
