import { scoreRanges } from "../packages/core/src/range-score.js";
export { scoreRanges };
import { pathToFileURL } from "node:url";
import {
  createBuiltInDetectors,
  redactText,
  type BuiltInDetectorName,
} from "../packages/core/src/index.js";

type Sample = { input: string; expected: readonly string[] };
const samples: Record<BuiltInDetectorName, Sample[]> = {
  ip_address: [
    { input: "address 192.0.2.1", expected: ["192.0.2.1"] },
    { input: "203.0.113.42.", expected: ["203.0.113.42"] },
    { input: "256.0.0.1 01.2.3.4 1.2.3.4.5", expected: [] },
    { input: "v1.2.3.4", expected: [] },
  ],
  phone: [
    { input: "+12025550123", expected: ["+12025550123"] },
    { input: "call +12025550124", expected: ["+12025550124"] },
    { input: "+012345678 +123", expected: [] },
    { input: "+1234567890123456", expected: [] },
  ],
  jwt: [
    {
      input: "eyJexample.example.fake",
      expected: ["eyJexample.example.fake"],
    },
    {
      input: "(eyJsample.example.fake)",
      expected: ["eyJsample.example.fake"],
    },
    { input: "eyJexample.example", expected: [] },
    { input: "a.b.c", expected: [] },
  ],
  payment_card: [
    { input: "0000 0000 0000 0018", expected: ["0000 0000 0000 0018"] },
    { input: "0000000000000018", expected: ["0000000000000018"] },
    { input: "0000000000000017", expected: [] },
    { input: "0000000000000000", expected: [] },
  ],
  email: [
    {
      input: "two a@example.invalid b@example.invalid",
      expected: ["a@example.invalid", "b@example.invalid"],
    },
    {
      input: "✉️ person+tag@example.invalid",
      expected: ["person+tag@example.invalid"],
    },
    { input: "address@local and @example.invalid", expected: [] },
    { input: "word ".repeat(1024), expected: [] },
  ],
  url: [
    {
      input: "link https://example.invalid/help",
      expected: ["https://example.invalid/help"],
    },
    {
      input: "http://example.invalid/한글",
      expected: ["http://example.invalid/한글"],
    },
    { input: "example.invalid or https://", expected: [] },
    { input: "a path with no scheme", expected: [] },
  ],
  bearer_token: [
    ...["Bearer", "Basic", "Token"].map((scheme) => ({
      input: [scheme, "token_example"].join(" "),
      expected: ["token_example"],
    })),
    { input: "Bearer", expected: [] },
    { input: "Basic abc", expected: [] },
    { input: "Token:", expected: [] },
  ],
  api_key: [
    { input: "use key_example", expected: ["key_example"] },
    {
      input: "token_example and key_example",
      expected: ["token_example", "key_example"],
    },
    { input: "key_ and token_", expected: [] },
    { input: "key words", expected: [] },
  ],
};

export async function evaluateDetectorQuality() {
  let outputMismatches = 0;
  const categories = Object.create(null) as Record<
    BuiltInDetectorName,
    ReturnType<typeof scoreRanges>
  >;
  for (const name of Object.keys(samples) as BuiltInDetectorName[]) {
    const [detector] = createBuiltInDetectors([name]);
    if (!detector) throw Error("Missing built-in detector");
    const expected: string[] = [];
    const actual: string[] = [];
    for (const [index, sample] of samples[name].entries()) {
      const input = sample.input;
      let cursor = 0;
      let output = "";
      for (const literal of sample.expected) {
        const start = input.indexOf(literal, cursor);
        if (start < 0) throw Error("Invalid synthetic fixture");
        expected.push([index, start, start + literal.length].join("/"));
        output += input.slice(cursor, start) + "[REDACTED:" + name + "]";
        cursor = start + literal.length;
      }
      const matches = await detector.detect(input, {
        inputLength: input.length,
        detectorId: detector.id,
        signal: new AbortController().signal,
      });
      for (const match of matches)
        actual.push([index, match.start, match.end].join("/"));
      const result = await redactText(input, { builtInDetectors: [name] });
      if (
        !result.ok ||
        result.value !== output + input.slice(cursor) ||
        result.report.totalRedactions !== sample.expected.length
      ) {
        outputMismatches++;
      }
    }
    categories[name] = scoreRanges(expected, actual);
  }
  const overlapInputs = [
    ["Bearer", "token_example"].join(" "),
    "https://example.invalid/a@example.invalid",
  ];
  let blocked = 0;
  for (const [index, input] of overlapInputs.entries()) {
    const result = await redactText(input);
    const failedClosed =
      !result.ok && result.error.code === "overlapping_detection";
    if (failedClosed) blocked++;
    if (index === 0) {
      if (
        !result.ok ||
        result.value !== "Bearer [REDACTED:bearer_token]" ||
        result.report.totalRedactions !== 1 ||
        !result.warnings.some((w) => w.code === "overlapping_detection")
      )
        outputMismatches++;
    } else if (!failedClosed) outputMismatches++;
  }
  return {
    outputMismatches,
    categories,
    overlaps: {
      samples: overlapInputs.length,
      blocked,
      blockRate: blocked / overlapInputs.length,
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = await evaluateDetectorQuality();
  console.log(JSON.stringify(result, null, 2));
  if (
    result.outputMismatches !== 0 ||
    result.overlaps.blocked !== 1 ||
    Object.values(result.categories).some((score) => score.f1 !== 1)
  )
    process.exitCode = 1;
}
