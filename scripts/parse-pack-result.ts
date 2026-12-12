export const PACKAGE_NAME = "genai-telemetry-redactor";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// npm 11 emits an array. npm 12 keys the result by package name.
export function parsePackResult(stdout: string) {
  const parsed: unknown = JSON.parse(stdout);
  const artifacts = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) &&
        Object.keys(parsed).length === 1 &&
        Object.hasOwn(parsed, PACKAGE_NAME)
      ? [parsed[PACKAGE_NAME]]
      : [];
  const artifact: unknown = artifacts[0];
  if (
    artifacts.length !== 1 ||
    !isRecord(artifact) ||
    artifact.name !== PACKAGE_NAME ||
    typeof artifact.filename !== "string" ||
    !artifact.filename.endsWith(".tgz") ||
    !Array.isArray(artifact.files) ||
    artifact.files.length === 0
  ) {
    throw new Error("Expected one valid npm pack artifact for " + PACKAGE_NAME);
  }
  const files = artifact.files.map((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.path !== "string" || !entry.path) {
      throw new Error("Invalid npm pack file entry");
    }
    return { path: entry.path };
  });
  return { filename: artifact.filename, files };
}
