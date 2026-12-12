export function scoreRanges(
  expected: readonly string[],
  actual: readonly string[],
) {
  const missing = new Set(expected);
  let truePositives = 0;
  for (const range of actual) if (missing.delete(range)) truePositives++;
  const falsePositives = actual.length - truePositives;
  const falseNegatives = missing.size;
  const precision = actual.length ? truePositives / actual.length : 0;
  const recall = expected.length ? truePositives / expected.length : 0;
  return {
    truePositives,
    falsePositives,
    falseNegatives,
    precision,
    recall,
    f1:
      precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
  };
}
