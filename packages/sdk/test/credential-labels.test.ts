import { expect, it, vi } from "vitest";
import { redactText } from "../../core/src/index.js";
import { withRedactedTelemetry } from "../src/index.js";

it("drops credential-shaped labels at both SDK report boundaries", async () => {
  const values = [
    ["AI", "za", "A".repeat(35)].join(""),
    ...["o", "t"].map((suffix) =>
      ["xox", suffix, "-", "example".repeat(2)].join(""),
    ),
    ...["sk", "pk"].map((prefix) => [prefix, "test", "example"].join("_")),
  ];
  for (const value of values) {
    expect((await redactText(value)).report.countsByReason.api_key).toBe(1);
    const onReport = vi.fn();
    const result = await withRedactedTelemetry({
      adapter: "openai-compatible",
      request: { prompt: "sample" },
      reportContext: { attemptId: value, operationId: "example-operation" },
      telemetry: { requestModel: value, operationName: "chat" },
      onReport,
    });
    expect(result.ok).toBe(true);
    expect(result.reportContext).toEqual({
      operationId: "example-operation",
      droppedContextKeys: ["attemptId"],
    });
    expect(result.telemetry.droppedMetadataKeys).toContain("requestModel");
    expect(result.telemetry.attributes["gen_ai.operation.name"]).toBe("chat");
    expect(onReport).toHaveBeenCalledOnce();
    expect(JSON.stringify(onReport.mock.calls)).not.toContain(value);
    expect(JSON.stringify(result)).not.toContain(value);
  }
});
