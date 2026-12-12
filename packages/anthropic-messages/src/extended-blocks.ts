import {
  invalidRecordPath,
  isRecord,
  type MutableRecord,
} from "../../core/src/adapter-record.js";

function fields(
  value: unknown,
  required: string[],
  optional: string[] = [],
): value is MutableRecord {
  return (
    isRecord(value) &&
    invalidRecordPath(value, new Set([...required, ...optional]), "$") ===
      undefined &&
    required.every((key) => Object.hasOwn(value, key))
  );
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function media(block: MutableRecord) {
  const document = block.type === "document";
  if (!fields(block, ["type", "source"], document ? ["title", "context"] : []))
    return false;
  for (const key of ["title", "context"]) {
    if (Object.hasOwn(block, key) && typeof block[key] !== "string")
      return false;
  }
  const src = block.source;
  if (!fields(src, ["type"], ["media_type", "data", "file_id", "url"]))
    return false;
  switch (src.type) {
    case "file":
      return fields(src, ["type", "file_id"]) && text(src.file_id);
    case "url":
      return (
        fields(src, ["type", "url"]) &&
        text(src.url) &&
        /^https?:\/\/[^\s/]+(?:[/?#]\S*)?$/iu.test(src.url) &&
        URL.canParse(src.url)
      );
    case "text":
      return (
        document &&
        fields(src, ["type", "media_type", "data"]) &&
        src.media_type === "text/plain" &&
        text(src.data)
      );
    case "base64":
      return (
        fields(src, ["type", "media_type", "data"]) &&
        (document
          ? src.media_type === "application/pdf"
          : typeof src.media_type === "string" &&
            ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(
              src.media_type,
            )) &&
        text(src.data) &&
        src.data.length % 4 === 0 &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(src.data)
      );
    default:
      return false;
  }
}

// Structural budgets are charged by the adapter before this shape check.
export function supportedOmission(
  block: MutableRecord,
  role: "user" | "assistant",
) {
  switch (Object.getOwnPropertyDescriptor(block, "type")?.value) {
    case "thinking":
      return (
        role === "assistant" &&
        fields(block, ["type", "thinking", "signature"]) &&
        typeof block.thinking === "string" &&
        text(block.signature)
      );
    case "redacted_thinking":
      return (
        role === "assistant" &&
        fields(block, ["type", "data"]) &&
        text(block.data)
      );
    case "image":
    case "document":
      return role === "user" && media(block);
    default:
      return false;
  }
}
