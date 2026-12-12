import type { RedactionTimings } from "../../core/src/index.js";
import type { TelemetryStreamPart } from "./types.js";

export class StreamDiagnostics {
  readonly values: NonNullable<RedactionTimings["stream"]> = {
    peakActiveParts: 0,
    peakRetainedLength: 0,
    peakPendingOutputLength: 0,
    completedParts: 0,
    providerWaitMs: 0,
    toolProcessingMs: 0,
  };
  private readonly start = performance.now();
  private readonly active = new Set<TelemetryStreamPart>();
  open(part: TelemetryStreamPart) {
    this.active.add(part);
    this.values.peakActiveParts = Math.max(
      this.values.peakActiveParts,
      this.active.size,
    );
  }
  close = (part: TelemetryStreamPart) => {
    this.active.delete(part);
  };
  retained(length: number) {
    this.values.peakRetainedLength = Math.max(
      this.values.peakRetainedLength,
      length,
    );
  }
  pending(length: number) {
    this.values.peakPendingOutputLength = Math.max(
      this.values.peakPendingOutputLength,
      length,
    );
  }
  ready() {
    this.values.firstOutputReadyMs ??= performance.now() - this.start;
  }
  async measure<T>(
    key: "providerWaitMs" | "toolProcessingMs",
    work: () => Promise<T>,
  ) {
    const start = performance.now();
    try {
      return await work();
    } finally {
      this.values[key] += performance.now() - start;
    }
  }
}
