import { dataEntries } from "../../core/src/data-array.js";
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
      return fields(src, ["type", "url"]) && webUrl(src.url);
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

function direct(block: MutableRecord) {
  return (
    !Object.hasOwn(block, "caller") ||
    (fields(block.caller, ["type"]) && block.caller.type === "direct")
  );
}

function serverTool(block: MutableRecord) {
  if (
    !fields(block, ["type", "id", "name", "input"], ["caller"]) ||
    !direct(block) ||
    !text(block.id)
  )
    return false;
  const input = block.input;
  switch (block.name) {
    case "web_search":
      return fields(input, ["query"]) && text(input.query);
    case "web_fetch":
      return fields(input, ["url"]) && webUrl(input.url);
    case "code_execution":
      return fields(input, ["code"]) && text(input.code);
    default:
      return false;
  }
}

function webUrl(value: unknown) {
  return (
    text(value) &&
    /^https?:\/\/[^\s/]+(?:[/?#]\S*)?$/iu.test(value) &&
    URL.canParse(value)
  );
}

function list(value: unknown, allowed: (entry: unknown) => boolean) {
  if (!Array.isArray(value)) return false;
  for (const [, entry] of dataEntries(value, value.length))
    if (!allowed(entry)) return false;
  return true;
}

function searchHit(hit: unknown) {
  return (
    fields(hit, ["type", "title", "url", "encrypted_content"], ["page_age"]) &&
    hit.type === "web_search_result" &&
    typeof hit.title === "string" &&
    webUrl(hit.url) &&
    text(hit.encrypted_content) &&
    (!Object.hasOwn(hit, "page_age") ||
      hit.page_age === null ||
      typeof hit.page_age === "string")
  );
}

function fetched(value: unknown) {
  if (
    !fields(value, ["type", "url", "content"], ["retrieved_at"]) ||
    value.type !== "web_fetch_result" ||
    !webUrl(value.url)
  )
    return false;
  if (
    Object.hasOwn(value, "retrieved_at") &&
    value.retrieved_at !== null &&
    !text(value.retrieved_at)
  )
    return false;
  const doc = value.content;
  if (
    !fields(doc, ["type", "source"], ["title", "citations"]) ||
    doc.type !== "document"
  )
    return false;
  if (
    Object.hasOwn(doc, "title") &&
    doc.title !== null &&
    typeof doc.title !== "string"
  )
    return false;
  if (
    Object.hasOwn(doc, "citations") &&
    doc.citations !== null &&
    !(
      fields(doc.citations, ["enabled"]) &&
      typeof doc.citations.enabled === "boolean"
    )
  )
    return false;
  return (
    isRecord(doc.source) &&
    (doc.source.type === "text" || doc.source.type === "base64") &&
    media({ type: "document", source: doc.source })
  );
}

function codeOutput(value: unknown) {
  if (!isRecord(value)) return false;
  const encrypted = value.type === "encrypted_code_execution_result";
  const output = encrypted ? "encrypted_stdout" : "stdout";
  return (
    (encrypted || value.type === "code_execution_result") &&
    fields(value, ["type", "return_code", "content", "stderr", output]) &&
    Number.isSafeInteger(value.return_code) &&
    typeof value.stderr === "string" &&
    (encrypted ? text(value[output]) : typeof value[output] === "string") &&
    list(
      value.content,
      (item) =>
        fields(item, ["type", "file_id"]) &&
        item.type === "code_execution_output" &&
        text(item.file_id),
    )
  );
}

const commonErrors = ["invalid_tool_input", "unavailable", "too_many_requests"];
const errors = {
  web_search_tool_result: [
    ...commonErrors,
    "max_uses_exceeded",
    "query_too_long",
    "request_too_large",
  ],
  web_fetch_tool_result: [
    ...commonErrors,
    "max_uses_exceeded",
    "url_too_long",
    "url_not_allowed",
    "url_not_in_prior_context",
    "url_not_accessible",
    "unsupported_content_type",
    "content_too_large",
  ],
  code_execution_tool_result: [...commonErrors, "execution_time_exceeded"],
};

function serverResult(block: MutableRecord, kind: keyof typeof errors) {
  if (
    !fields(
      block,
      ["type", "content", "tool_use_id"],
      kind === "code_execution_tool_result" ? [] : ["caller"],
    ) ||
    !direct(block) ||
    !text(block.tool_use_id)
  )
    return false;
  const content = block.content;
  if (fields(content, ["type", "error_code"]))
    return (
      content.type === kind + "_error" &&
      typeof content.error_code === "string" &&
      errors[kind].includes(content.error_code)
    );
  switch (kind) {
    case "web_search_tool_result":
      return list(content, searchHit);
    case "web_fetch_tool_result":
      return fetched(content);
    case "code_execution_tool_result":
      return codeOutput(content);
  }
}

// Structural budgets are charged by the adapter before this shape check.
export function supportedOmission(
  block: MutableRecord,
  role: "user" | "assistant",
) {
  const kind: unknown = Object.getOwnPropertyDescriptor(block, "type")?.value;
  switch (kind) {
    case "server_tool_use":
      return role === "assistant" && serverTool(block);
    case "web_search_tool_result":
    case "web_fetch_tool_result":
    case "code_execution_tool_result":
      return role === "assistant" && serverResult(block, kind);
    case "search_result":
      return (
        role === "user" &&
        fields(block, ["type", "source", "title", "content"]) &&
        text(block.source) &&
        typeof block.title === "string" &&
        list(
          block.content,
          (item) =>
            fields(item, ["type", "text"]) &&
            item.type === "text" &&
            typeof item.text === "string",
        )
      );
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
