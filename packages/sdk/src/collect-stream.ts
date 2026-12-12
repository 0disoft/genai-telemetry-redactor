import { validLimit } from "./stream-options.js";
import type {
  CompletedTelemetryEvent,
  PartRef,
  TelemetryCollectionOptions,
  TelemetryStreamEvent,
  TelemetryStreamPart,
} from "./types.js";

function key(part: PartRef) {
  return part.kind === "text"
    ? `text:${part.index}`
    : `tool:${part.index}:${part.toolIndex}`;
}

type Entry = { part: TelemetryStreamPart; next: number };

// A closed identity cannot reopen. Only the all-at-once collector keeps
// the completed payloads in a separate list in first-start order.
function assembler(
  parts?: TelemetryStreamPart[],
  limits: TelemetryCollectionOptions = {},
) {
  if (
    !limits ||
    typeof limits !== "object" ||
    Array.isArray(limits) ||
    Reflect.ownKeys(limits).some(
      (key) => key !== "maxCollectedParts" && key !== "maxCollectedLength",
    )
  )
    throw new TypeError("Invalid telemetry collection options.");
  const { maxCollectedParts, maxCollectedLength } = limits;
  if (!validLimit(maxCollectedParts) || !validLimit(maxCollectedLength))
    throw new TypeError("Invalid telemetry collection limits.");
  const entries = new Map<string, Entry | null>();
  let length = 0;
  return (event: TelemetryStreamEvent): CompletedTelemetryEvent | undefined => {
    if (event.type === "error" || event.type === "complete") {
      if (event.type === "complete") {
        for (const entry of entries.values()) {
          if (entry) throw new TypeError("Unfinished telemetry part.");
        }
      }
      entries.clear();
      return event;
    }
    const id = key(event.part);
    if (event.type === "part-start") {
      if (entries.has(id)) throw new TypeError("Duplicate telemetry part.");
      if (maxCollectedParts !== undefined && entries.size >= maxCollectedParts)
        throw new RangeError("maxCollectedParts exceeded.");
      const part = { ...event.part, content: "" };
      entries.set(id, { part, next: 0 });
      parts?.push(part);
      return;
    }
    const entry = entries.get(id);
    if (!entry) throw new TypeError("Unexpected telemetry part.");
    if (event.type === "part-end") {
      entries.set(id, null);
      if (!parts) return { type: "part", part: entry.part };
      return;
    }
    if (event.sequence !== entry.next++)
      throw new TypeError("Invalid telemetry sequence.");
    const content = event.content;
    if (typeof content !== "string")
      throw new TypeError("Invalid telemetry content.");
    if (maxCollectedLength !== undefined) {
      if (content.length > maxCollectedLength - length)
        throw new RangeError("maxCollectedLength exceeded.");
      length += content.length;
    }
    entry.part.content += content;
  };
}

/** Buffer a v1 stream for consumers that require complete, ordered parts. */
export async function collectTelemetryStream(
  events: AsyncIterable<TelemetryStreamEvent>,
  options: TelemetryCollectionOptions = {},
) {
  const parts: TelemetryStreamPart[] = [];
  const accept = assembler(parts, options);
  for await (const event of events) {
    const output = accept(event);
    if (output?.type === "error") return output;
    if (output?.type === "complete") return { ...output, parts };
  }
  throw new TypeError("Missing terminal telemetry event.");
}

/** Yield complete parts in closing order, followed by the original terminal event. */
export async function* completedTelemetryParts(
  events: AsyncIterable<TelemetryStreamEvent>,
): AsyncGenerator<CompletedTelemetryEvent, void> {
  const accept = assembler();
  let terminal: CompletedTelemetryEvent | undefined;
  for await (const event of events) {
    const output = accept(event);
    if (!output) continue;
    if (output.type === "part") yield output;
    else {
      terminal = output;
      break;
    }
  }
  if (!terminal) throw new TypeError("Missing terminal telemetry event.");
  yield terminal;
}
