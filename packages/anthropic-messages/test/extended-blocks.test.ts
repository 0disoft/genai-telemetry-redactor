import { expect, it, vi } from "vitest";
import { redactAnthropicMessagesRequest as redact } from "../src/index.js";
import { createTelemetryRedactor } from "../../sdk/src/index.js";

const opts = { extendedBlocks: "omit" } as const;
const user = (...content: unknown[]) => ({
  messages: [{ role: "user", content }],
});
const image = {
  type: "image",
  source: { type: "base64", media_type: "image/png", data: "YWJjZA==" },
};
const document = {
  type: "document",
  source: {
    type: "text",
    media_type: "text/plain",
    data: "sample@example.invalid",
  },
};

it("omits bounded user sources without copying any source fields into the SDK", async () => {
  const request = user(
    image,
    document,
    {
      type: "image",
      source: { type: "url", url: "https://example.invalid/image" },
    },
    { type: "document", source: { type: "file", file_id: "fixture-file" } },
    {
      type: "document",
      source: {
        type: "base64",
        media_type: "application/pdf",
        data: "YWJjZA==",
      },
    },
    { type: "text", text: "ok" },
  );
  const onReport = vi.fn();
  const sdk = createTelemetryRedactor({
    adapter: "anthropic-messages",
    anthropicMessages: opts,
    onReport,
  });
  const result = await sdk.redact({ request });
  expect(result).toMatchObject({
    ok: true,
    report: { countsByReason: { omitted: 5 } },
    value: { redactedRequest: user({ type: "text", text: "ok" }) },
  });
  expect(onReport).toHaveBeenCalledOnce();
  for (const marker of ["YWJjZA==", "example.invalid", "fixture-file"])
    expect(JSON.stringify([result, onReport.mock.calls])).not.toContain(marker);
  expect(await redact(request)).toMatchObject({
    ok: false,
    error: { code: "unsupported_provider_shape" },
  });
});
it.each([
  { type: "image", source: document.source },
  { type: "document", source: { type: "unknown" } },
  { type: "image", source: { ...image.source, data: "!" } },
  { type: "image", source: { type: "url", url: "invalid" } },
  { ...image, unknown: true },
])("rejects malformed media atomically %#", async (block) => {
  const result = await redact(user(image, block), opts);
  expect(result).toMatchObject({
    ok: false,
    error: { code: "unsupported_provider_shape" },
  });
  expect(result).not.toHaveProperty("value");
});
it.each([
  [{ maxTotalNodes: 6 }, "max_total_nodes_exceeded"],
  [{ maxObjectDepth: 1 }, "max_object_depth_exceeded"],
  [{ maxTotalStringLength: 60 }, "max_total_string_length_exceeded"],
  [{ maxTotalDetections: 1 }, "max_total_detections_exceeded"],
] as const)(
  "charges omitted blocks to the shared budget %#",
  async (limits, code) => {
    const result = await redact(user(image, image), { ...opts, limits });
    expect(result).toMatchObject({ ok: false, error: { code } });
    expect(result).not.toHaveProperty("value");
  },
);
