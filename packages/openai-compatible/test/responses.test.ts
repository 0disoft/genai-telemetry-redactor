import { describe, it, expect, vi, expectTypeOf } from "vitest";
import {
  redactOpenAIResponsesRequest as request,
  redactOpenAIResponsesResponse as response,
  redactOpenAICompatibleRequest,
} from "../src/index.js";
import { withRedactedTelemetry } from "../../sdk/src/index.js";

const email = "x@example.invalid";
const masked = "[REDACTED:email]";
const omit = "[REDACTED:omitted]";
const call = {
  type: "function_call",
  call_id: "c1",
  name: "lookup",
  arguments: ' { "note": 42, "large": 9007199254740993 } ',
};
const output = {
  type: "message",
  role: "assistant",
  content: [
    { type: "output_text", text: email, annotations: [] },
    { type: "refusal", refusal: email },
  ],
};

describe("Responses projections", () => {
  it("maps request roles, input parts, tool arguments and tool results independently", async () => {
    const input = {
      instructions: "private",
      input: [
        { role: "developer", content: "private" },
        { role: "user", content: [{ type: "input_text", text: email }] },
        call,
        { type: "function_call_output", call_id: "c1", output: "private" },
      ],
    };
    const copy = structuredClone(input);
    const result = await request(input, {
      scopes: { system: { action: "mask" }, tool_result: { action: "mask" } },
      fieldRules: [{ path: ["note"], action: "redact" }],
    });
    expect(input).toEqual(copy);
    if (result.ok) expectTypeOf(result.value).toBeUnknown();
    expect(result).toMatchObject({
      ok: true,
      value: {
        instructions: omit,
        input: [
          { content: omit },
          { content: [{ text: masked }] },
          {
            arguments:
              ' { "note": "[REDACTED:field]", "large": 9007199254740993 } ',
          },
          { output: omit },
        ],
      },
      report: { countsByReason: { omitted: 3, field: 1, email: 1 } },
    });
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it("handles output text, refusals, duplicate convenience text and usage", async () => {
    const data = {
      object: "response",
      status: "completed",
      model: "sample",
      output: [output, call],
      output_text: email,
      usage: { total_tokens: 4 },
    };
    const result = await response(data);
    if (result.ok) expectTypeOf(result.value).toEqualTypeOf<typeof data>();
    expect(result).toMatchObject({
      ok: true,
      value: {
        output: [
          { content: [{ text: masked, annotations: [] }, { refusal: masked }] },
          call,
        ],
        output_text: masked,
        usage: data.usage,
      },
      report: { totalRedactions: 3 },
    });
    expect(JSON.stringify(result)).not.toContain(email);
  });
  it("keeps generic input behavior separate", async () => {
    const data = { input: [{ role: "system", content: "private" }] };
    const scopes = { system: { action: "mask" } } as const;
    expect(await redactOpenAICompatibleRequest(data, { scopes })).toMatchObject(
      { value: data },
    );
    expect(await request(data, { scopes })).toMatchObject({
      value: { input: [{ content: omit }] },
    });
  });
  it("rejects malformed arguments without echoing content", async () => {
    const result = await response({
      output: [{ ...call, arguments: "private" }],
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "malformed_tool_arguments" },
    });
    expect(JSON.stringify(result)).not.toContain("private");
  });
  it.each([
    { output: [{ type: "reasoning", summary: "private" }] },
    { output: [{ ...output, private: "private" }] },
    {
      output: [
        {
          ...output,
          content: [
            {
              type: "output_text",
              text: email,
              annotations: [{ url: "private" }],
            },
          ],
        },
      ],
    },
    {
      output: [
        { ...output, content: [{ type: "input_image", image_url: "private" }] },
      ],
    },
    { output: [{ ...call, output: "private" }] },
    { output: [{ ...call, call_id: { private: true } }] },
    {
      output: [
        { type: "function_call_output", call_id: "c1", output: "private" },
      ],
    },
    { output: [], metadata: { private: true } },
    { output: [], output_text: { private: true } },
    { output: [], status: "private" },
    { choices: [] },
    { output: Array(2) },
  ])(
    "rejects unsupported response shapes without partial results %#",
    async (data) => {
      const result = await response(data);
      expect(result).toMatchObject({
        ok: false,
        error: { code: "unsupported_provider_shape" },
      });
      expect(result).not.toHaveProperty("value");
      expect(JSON.stringify(result)).not.toContain("private");
    },
  );
  it("never executes accessors", async () => {
    const get = vi.fn(() => email);
    expect(
      (
        await request({
          input: Object.defineProperty([], 0, { get, enumerable: true }),
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await response({
          output: [Object.defineProperty({ ...output }, "content", { get })],
        })
      ).ok,
    ).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });
  it("checks array limits and cancellation even on empty output", async () => {
    expect(
      await response({ output: [output] }, { limits: { maxArrayLength: 1 } }),
    ).toMatchObject({
      ok: false,
      error: { code: "max_array_length_exceeded" },
    });
    expect(
      await response({ output: [] }, { signal: AbortSignal.abort() }),
    ).toMatchObject({ ok: false, error: { code: "redaction_aborted" } });
  });
  it("shares SDK limits and drops the request on response failure", async () => {
    const result = await withRedactedTelemetry({
      adapter: "openai-responses",
      request: { input: email },
      response: { output: [output] },
      redaction: { limits: { maxTotalDetections: 1 } },
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "max_total_detections_exceeded" },
    });
    expect(result).not.toHaveProperty("value");
    expect(JSON.stringify(result)).not.toContain(email);
  });
  it("redacts tool names on demand and keeps callbacks content-free", async () => {
    const onReport = vi.fn();
    const result = await withRedactedTelemetry({
      adapter: "openai-responses",
      request: { input: "private" },
      response: { output: [{ ...call, name: email }] },
      openAICompatible: { redactToolNames: true },
      onReport,
    });
    expect(result).toMatchObject({
      ok: true,
      value: { redactedResponse: { output: [{ name: masked }] } },
    });
    expect(onReport).toHaveBeenCalledOnce();
    expect(JSON.stringify(onReport.mock.calls)).not.toMatch(
      /private|example.invalid|9007199254740993/,
    );
  });
});

it("drops incomplete Responses parts when their required content is removed", async () => {
  const result = await response(
    { output: [output] },
    {
      policyVersion: 1,
      fieldRules: [{ path: ["text"], action: "omit" }],
    },
  );
  expect(result).toMatchObject({
    ok: true,
    value: { output: [{ content: [{ type: "refusal", refusal: masked }] }] },
  });
});
