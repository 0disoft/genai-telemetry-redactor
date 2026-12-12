import { expect, it } from "vitest";
import {
  redactAnthropicMessagesRequest as request,
  redactAnthropicMessagesResponse as response,
} from "../src/index.js";
const opts = { extendedBlocks: "omit" } as const;
const marker = "fixture@example.invalid";
const url = "https://example.invalid/result";
const hit = {
  type: "web_search_result",
  title: marker,
  url,
  encrypted_content: marker,
  page_age: null,
};
const tool = {
  type: "server_tool_use",
  id: "fixture",
  name: "web_search",
  input: { query: marker },
  caller: { type: "direct" },
};
const search = {
  type: "web_search_tool_result",
  tool_use_id: "fixture",
  content: [hit],
};
const fetchResult = {
  type: "web_fetch_tool_result",
  tool_use_id: "fixture",
  content: {
    type: "web_fetch_result",
    url,
    retrieved_at: null,
    content: {
      type: "document",
      title: null,
      citations: null,
      source: { type: "text", media_type: "text/plain", data: marker },
    },
  },
};
const execution = {
  type: "code_execution_tool_result",
  tool_use_id: "fixture",
  content: {
    type: "code_execution_result",
    return_code: 0,
    stderr: marker,
    stdout: marker,
    content: [{ type: "code_execution_output", file_id: marker }],
  },
};
const encrypted = {
  ...execution,
  content: {
    type: "encrypted_code_execution_result",
    return_code: 0,
    stderr: marker,
    encrypted_stdout: marker,
    content: [],
  },
};
const error = {
  ...search,
  content: { type: "web_search_tool_result_error", error_code: "unavailable" },
};
it("suppresses every server field and retains adjacent redacted text", async () => {
  const content = [
    tool,
    search,
    error,
    { ...tool, name: "web_fetch", input: { url } },
    fetchResult,
    { ...tool, name: "code_execution", input: { code: marker } },
    execution,
    encrypted,
    { type: "text", text: marker },
  ];
  const result = await response({ content }, opts);
  expect(result).toMatchObject({
    ok: true,
    value: { content: [{ type: "text", text: "[REDACTED:email]" }] },
    report: { countsByReason: { omitted: 8, email: 1 } },
  });
  expect(JSON.stringify(result)).not.toContain("fixture");
  expect(JSON.stringify(result)).not.toContain("example.invalid");
  expect(await response({ content })).toMatchObject({ ok: false });
});
it("omits nested search snippets from a user message", async () => {
  const content = [
    {
      type: "search_result",
      source: url,
      title: marker,
      content: [{ type: "text", text: marker }],
    },
  ];
  const result = await request({ messages: [{ role: "user", content }] }, opts);
  expect(result).toMatchObject({
    ok: true,
    value: { messages: [{ role: "user", content: [] }] },
    report: { totalRedactions: 1 },
  });
  expect(JSON.stringify(result)).not.toContain(marker);
});
it.each([
  { ...tool, name: "unknown" },
  { ...tool, input: { query: marker, extra: true } },
  { ...search, content: [hit, { ...hit, type: "unknown" }] },
  { ...error, content: { ...error.content, error_code: marker } },
  { ...error, content: { ...error.content, message: marker } },
  { ...execution, content: { ...execution.content, return_code: 0.5 } },
  {
    ...fetchResult,
    content: { ...fetchResult.content, content: { type: "unknown" } },
  },
])(
  "rejects unknown server variants without partial output %#",
  async (block) => {
    const result = await response({ content: [search, block] }, opts);
    expect(result).toMatchObject({
      ok: false,
      error: { code: "unsupported_provider_shape" },
    });
    expect(result).not.toHaveProperty("value");
    expect(JSON.stringify(result)).not.toContain(marker);
  },
);
it("bounds nested result arrays before accepting a projection", async () => {
  const result = await response(
    { content: [{ ...search, content: [hit, hit] }] },
    { ...opts, limits: { maxArrayLength: 1 } },
  );
  expect(result).toMatchObject({
    ok: false,
    error: { code: "max_array_length_exceeded" },
  });
  expect(result).not.toHaveProperty("value");
});
