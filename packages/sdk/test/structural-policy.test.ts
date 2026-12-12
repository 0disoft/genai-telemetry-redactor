import { describe, it, expect } from "vitest";
import { withRedactedTelemetry } from "../src/index.js";
import { createRedactionProfile } from "../../core/src/index.js";
const omitted = "[REDACTED:omitted]";
describe("scoped SDK policies", () => {
  const scopes = {
    system: { action: "mask" },
    input: { action: "redact" },
    output: { action: "mask" },
    tool_arguments: { action: "mask" },
    tool_result: { action: "mask" },
  } as const;
  it("maps OpenAI messages, tool calls, structured content and outputs", async () => {
    const result = await withRedactedTelemetry({
      adapter: "openai-compatible",
      request: {
        messages: [
          { role: "system", content: "hidden" },
          { role: "developer", content: [{ text: "hidden" }] },
          { role: "user", content: "a@example.invalid" },
          { role: "tool", content: "hidden" },
          {
            role: "assistant",
            tool_calls: [{ function: { arguments: ' { "item": "hidden" } ' } }],
          },
        ],
      },
      response: {
        choices: [
          { text: "hidden" },
          { message: { role: "assistant", content: "hidden" } },
        ],
      },
      redaction: { scopes },
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        redactedRequest: {
          messages: [
            { content: omitted },
            { content: [omitted] },
            { content: "[REDACTED:email]" },
            { content: omitted },
            {
              tool_calls: [
                { function: { arguments: ' "[REDACTED:omitted]" ' } },
              ],
            },
          ],
        },
      },
      report: { countsByReason: { omitted: 6, email: 1 } },
    });
    expect(JSON.stringify(result)).not.toContain("hidden");
  });
  it("applies Anthropic profiles to text blocks, tool use, results and responses", async () => {
    const profile = createRedactionProfile({ scopes });
    if (!profile.ok) throw Error("profile");
    const result = await withRedactedTelemetry({
      adapter: "anthropic-messages",
      request: {
        system: [{ type: "text", text: "hidden" }],
        messages: [
          { role: "user", content: "a@example.invalid" },
          {
            role: "assistant",
            content: [
              {
                type: "tool_use",
                id: "event",
                name: "sample",
                input: { note: "hidden" },
              },
            ],
          },
          {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: "event",
                content: [{ type: "text", text: "hidden" }],
              },
            ],
          },
        ],
      },
      response: { content: [{ type: "text", text: "hidden" }] },
      redaction: { profile: profile.value },
    });
    expect(result).toMatchObject({
      ok: true,
      report: { countsByReason: { omitted: 4, email: 1 } },
    });
    expect(JSON.stringify(result)).not.toContain("hidden");
    expect(
      result.telemetry.attributes[
        "genai_redactor.redaction.reason_count.omitted"
      ],
    ).toBe(4);
  });
  it("preserves unrelated numeric lexemes, escapes and whitespace in JSON tool strings", async () => {
    const input = String.raw` { "note": 123, "sub":[true, {"a":1}], "keep":9007199254740993, "text":"\u0061" } `;
    const result = await withRedactedTelemetry({
      adapter: "openai-compatible",
      request: {
        messages: [{ tool_calls: [{ function: { arguments: input } }] }],
      },
      redaction: {
        fieldRules: [
          { path: ["note"], action: "redact" },
          { path: ["sub", 1], action: "mask" },
        ],
      },
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        redactedRequest: {
          messages: [
            {
              tool_calls: [
                {
                  function: {
                    arguments: input
                      .replace("123", '"[REDACTED:field]"')
                      .replace('{"a":1}', '"[REDACTED:omitted]"'),
                  },
                },
              ],
            },
          ],
        },
      },
      report: { totalRedactions: 2 },
    });
    expect(JSON.stringify(result.telemetry)).not.toContain("note");
  });
  it("honors request and response budgets and fails closed on unsupported shapes", async () => {
    const result = await withRedactedTelemetry({
      adapter: "openai-compatible",
      request: { prompt: "first" },
      response: { choices: [{ text: "second" }] },
      redaction: {
        scopes: { input: { action: "mask" }, output: { action: "mask" } },
        limits: { maxTotalDetections: 1 },
      },
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "max_total_detections_exceeded" },
    });
    expect(result).not.toHaveProperty("value");
    const malformed = await withRedactedTelemetry({
      adapter: "openai-compatible",
      request: {
        messages: [{ tool_calls: [{ function: { arguments: "{" } }] }],
      },
      redaction: { scopes },
    });
    expect(malformed).toMatchObject({
      ok: false,
      error: { code: "malformed_tool_arguments" },
    });
  });
});

it.each([false, true])(
  "passes only semantic scopes to custom detectors with control=%s",
  async (control) => {
    const seen: string[] = [];
    const result = await withRedactedTelemetry({
      adapter: "openai-compatible",
      request: {
        messages: [
          { role: "system", content: "a" },
          { role: "user", content: "b" },
          { role: "tool", content: "c" },
          {
            role: "assistant",
            tool_calls: [{ function: { arguments: '{"note":"d"}' } }],
          },
        ],
      },
      response: { choices: [{ text: "e" }] },
      redaction: {
        builtInDetectors: false,
        detectors: [
          {
            id: "sample",
            reasons: ["custom:sample"],
            detect(_input, context) {
              expect(context).not.toHaveProperty("path");
              seen.push(context.scope ?? "key");
              return [];
            },
          },
        ],
        ...(control ? { signal: new AbortController().signal } : {}),
      },
    });
    expect(result.ok).toBe(true);
    expect(seen).toEqual([
      "system",
      "input",
      "tool_result",
      "key",
      "tool_arguments",
      "output",
    ]);
  },
);

it("exports only allowlisted counts for structural and optional categories", async () => {
  const result = await withRedactedTelemetry({
    adapter: "openai-compatible",
    request: { input: { privateField: "hidden", address: "192.0.2.1" } },
    redaction: {
      builtInDetectors: ["ip_address"],
      fieldRules: [{ path: ["privateField"], action: "redact" }],
    },
  });
  expect(result.ok).toBe(true);
  expect(result.telemetry.attributes).toMatchObject({
    "genai_redactor.redaction.reason_count.field": 1,
    "genai_redactor.redaction.reason_count.ip_address": 1,
    "genai_redactor.content_capture.enabled": false,
  });
  expect(JSON.stringify(result.telemetry)).not.toContain("privateField");
  expect(JSON.stringify(result.report)).not.toContain("privateField");
});

it("omits whole provider content units instead of leaving empty required fields", async () => {
  const redaction = {
    policyVersion: 1,
    scopes: {
      system: { action: "omit" },
      tool_arguments: { action: "omit" },
      tool_result: { action: "omit" },
    },
  } as const;
  const cases = [
    [
      "openai-compatible",
      {
        messages: [
          {
            role: "assistant",
            tool_calls: [{ function: { arguments: "{}" } }],
          },
        ],
      },
      { messages: [{ role: "assistant", tool_calls: [] }] },
    ],
    [
      "openai-responses",
      {
        instructions: "hidden",
        input: [
          {
            type: "function_call",
            name: "sample",
            call_id: "one",
            arguments: "{}",
          },
          { type: "function_call_output", call_id: "one", output: "hidden" },
        ],
      },
      { input: [] },
    ],
    [
      "anthropic-messages",
      {
        system: "hidden",
        messages: [
          {
            role: "assistant",
            content: [
              { type: "tool_use", id: "one", name: "sample", input: {} },
              { type: "text", text: "keep" },
            ],
          },
        ],
      },
      {
        messages: [
          { role: "assistant", content: [{ type: "text", text: "keep" }] },
        ],
      },
    ],
  ] as const;
  for (const [adapter, request, expected] of cases) {
    const result = await withRedactedTelemetry({ adapter, request, redaction });
    if (!result.ok) throw Error(result.error.code);
    expect(result.value.redactedRequest).toStrictEqual(expected);
    expect(JSON.stringify(result)).not.toContain("hidden");
  }
});

it("drops choices whose only content was omitted without hiding malformed siblings", async () => {
  const config = {
    adapter: "openai-compatible",
    request: { prompt: "sample" },
    redaction: { policyVersion: 1, scopes: { output: { action: "omit" } } },
  } as const;
  const result = await withRedactedTelemetry({
    ...config,
    response: { choices: [{ index: 0, text: "hidden" }] },
  });
  expect(result).toMatchObject({
    ok: true,
    value: { redactedResponse: { choices: [] } },
  });
  const invalid = await withRedactedTelemetry({
    ...config,
    response: { choices: [{ index: 0, text: "hidden", message: 42 }] },
  });
  expect(invalid).toMatchObject({
    ok: false,
    error: { code: "unsupported_provider_shape" },
  });
});

it("selects distinct system, input, result, argument and output plans within one operation", async () => {
  const ip = "192.0.2.1";
  const extra = {
    action: "redact",
    additionalBuiltIns: ["ip_address"],
  } as const;
  const result = await withRedactedTelemetry({
    adapter: "openai-compatible",
    request: {
      messages: [
        { role: "system", content: ip },
        { role: "user", content: ip },
        { role: "tool", content: ip },
        {
          role: "assistant",
          tool_calls: [{ function: { arguments: JSON.stringify(ip) } }],
        },
      ],
    },
    response: { choices: [{ text: ip }] },
    redaction: {
      builtInDetectors: ["email"],
      scopes: { system: extra, tool_result: extra, output: extra },
    },
  });
  const masked = "[REDACTED:ip_address]";
  expect(result).toMatchObject({
    ok: true,
    value: {
      redactedRequest: {
        messages: [
          { content: masked },
          { content: ip },
          { content: masked },
          { tool_calls: [{ function: { arguments: JSON.stringify(ip) } }] },
        ],
      },
      redactedResponse: { choices: [{ text: masked }] },
    },
    report: { countsByReason: { ip_address: 3 } },
  });
});
it("applies additions through Anthropic and Responses profile adapters", async () => {
  const ip = "192.0.2.1";
  const profile = createRedactionProfile({
    builtInDetectors: ["email"],
    scopes: { input: { action: "redact", additionalBuiltIns: ["ip_address"] } },
  });
  if (!profile.ok) throw Error(profile.error.code);
  for (const call of [
    {
      adapter: "anthropic-messages",
      request: { messages: [{ role: "user", content: ip }] },
      response: { content: [{ type: "text", text: ip }] },
    },
    {
      adapter: "openai-responses",
      request: { input: ip },
      response: { output: [], output_text: ip },
    },
  ] as const) {
    const result = await withRedactedTelemetry({
      ...call,
      redaction: { profile: profile.value },
    });
    if (!result.ok) throw Error(result.error.code);
    expect(JSON.stringify(result.value.redactedRequest)).toContain(
      "[REDACTED:ip_address]",
    );
    expect(JSON.stringify(result.value.redactedResponse)).toContain(ip);
    expect(result.report.totalRedactions).toBe(1);
  }
});
