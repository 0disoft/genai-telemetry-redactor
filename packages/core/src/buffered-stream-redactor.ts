import { createEmptyReport, createFailure } from "./report.js";
import {
  resolveRedactionOperationOptions,
  type RedactionOperationOptions,
} from "./redaction-profile.js";
import { redactText } from "./redact-text.js";
import type {
  RedactionResult,
  RedactionWarning,
  SafeRedactionError,
} from "./types.js";
import { DEFAULT_MAX_STREAM_BUFFER_LENGTH } from "./execution-budget.js";

export type BufferedTextStreamChunk = {
  content: "";
  contentOmitted: true;
  warningCode: "streaming_content_omitted";
};

export type BufferedTextStreamRedactor = {
  push(chunk: string): RedactionResult<BufferedTextStreamChunk>;
  close(): Promise<RedactionResult<string>>;
};

export function createBufferedTextStreamRedactor(
  operationOptions: RedactionOperationOptions = {},
): BufferedTextStreamRedactor {
  const optionsResult = resolveRedactionOperationOptions(operationOptions);
  if (!optionsResult.ok) {
    return failedStreamRedactor(optionsResult.error);
  }

  const options = optionsResult.value;
  const maxStreamBufferLength =
    options.limits?.maxStreamBufferLength ?? DEFAULT_MAX_STREAM_BUFFER_LENGTH;
  const normalizedMaxStreamBufferLength = Math.max(0, maxStreamBufferLength);
  let buffer = "";
  let failed: RedactionResult<never> | undefined;
  let closed = false;

  return {
    push(chunk) {
      if (failed) {
        return failed;
      }

      if (closed) {
        return streamFailure(
          "stream_closed",
          "Streaming redaction cannot accept chunks after close.",
          [{ code: "stream_closed" }],
        );
      }

      if (options.signal?.aborted) {
        buffer = "";
        failed = streamFailure(
          "redaction_aborted",
          "Buffered stream redaction was aborted.",
          [{ code: "redaction_aborted" }],
        );
        return failed;
      }

      if (typeof chunk !== "string") {
        failed = streamFailure(
          "unsupported_provider_shape",
          "Streaming redaction chunks must be strings.",
          [{ code: "unsupported_provider_shape" }],
        );
        return failed;
      }

      if (buffer.length + chunk.length > normalizedMaxStreamBufferLength) {
        buffer = "";
        failed = streamFailure(
          "max_stream_buffer_length_exceeded",
          "Streaming redaction exceeded the configured buffer length.",
          [{ code: "max_stream_buffer_length_exceeded" }],
        );
        return failed;
      }

      buffer += chunk;
      return omittedChunk();
    },
    async close() {
      if (failed) {
        return failed;
      }

      if (closed) {
        return streamFailure(
          "stream_already_closed",
          "Streaming redaction has already been closed.",
          [{ code: "stream_already_closed" }],
        );
      }

      closed = true;
      const input = buffer;
      buffer = "";
      return redactText(input, options);
    },
  };
}

function failedStreamRedactor(
  error: SafeRedactionError,
): BufferedTextStreamRedactor {
  const warnings: RedactionWarning[] = [{ code: error.code }];
  const failure = createFailure<never>(error.code, error.message, warnings);
  return {
    push() {
      return failure;
    },
    async close() {
      return failure;
    },
  };
}

function omittedChunk(): RedactionResult<BufferedTextStreamChunk> {
  const warnings: RedactionWarning[] = [{ code: "streaming_content_omitted" }];
  return {
    ok: true,
    value: {
      content: "",
      contentOmitted: true,
      warningCode: "streaming_content_omitted",
    },
    report: createEmptyReport(warnings),
    warnings,
  };
}

function streamFailure<T>(
  code: SafeRedactionError["code"],
  message: string,
  warnings: RedactionWarning[],
): RedactionResult<T> {
  return createFailure(code, message, warnings);
}
