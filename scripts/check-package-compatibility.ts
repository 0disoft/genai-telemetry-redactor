import { pathToFileURL } from "node:url";
import {
  currentStreamBaseline,
  previousStreamBaseline,
  streamDigest,
} from "./stream-compatibility.js";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  filePackageSpecifier,
  packCurrentPackage,
  PACKAGE_NAME,
  verifyConsumerPackage,
  waitForPublishedPackage,
} from "./package-consumer-fixture.js";

type Baseline = {
  schemaVersion?: string;
  package?: string;
  version?: string;
};

const BASELINE_SCHEMA = "genai-telemetry-redactor/compatibility-baseline/v1";
const root = process.cwd();
const baseline = JSON.parse(
  await readFile(
    path.join(root, "scripts", "compatibility-baseline.json"),
    "utf8",
  ),
) as Baseline;
validateBaseline(baseline);

const currentArgument = argumentValue("--current");
const previousArgument = argumentValue("--previous-tarball");
const tempRoot = await mkdtemp(
  path.join(tmpdir(), "genai-telemetry-redactor-compatibility-"),
);

try {
  await verifyConsumerPackage(
    path.join(tempRoot, "baseline"),
    baseline.version,
    `baseline ${baseline.version}`,
    2,
    "baseline",
  );

  if (previousArgument) {
    const previousRoot = path.join(tempRoot, "previous");
    await verifyConsumerPackage(
      previousRoot,
      filePackageSpecifier(path.resolve(previousArgument)),
      "previous 1.x tarball",
      1,
      "previous",
    );
    await verifyStreams(previousRoot, [
      previousStreamBaseline.version,
      "1.3.0",
      "1.4.0",
      "1.5.0",
      "1.6.0",
      "1.7.0",
      "1.8.0",
      "1.9.0",
    ]);
  }
  let currentSpecifier = currentArgument;
  if (!currentSpecifier) {
    const tarballPath = await packCurrentPackage(root, tempRoot);
    currentSpecifier = filePackageSpecifier(tarballPath);
  } else {
    await waitForPublishedPackage(currentSpecifier);
  }
  await verifyConsumerPackage(
    path.join(tempRoot, "current"),
    currentSpecifier,
    currentArgument
      ? `published ${PACKAGE_NAME}@${currentArgument}`
      : "current tarball",
    currentArgument ? 2 : 1,
  );
  await verifyStreams(path.join(tempRoot, "current"), [
    currentArgument ??
      JSON.parse(await readFile(path.join(root, "package.json"), "utf8"))
        .version,
  ]);
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}

async function verifyStreams(
  consumer: string,
  expectedVersions: readonly string[],
) {
  const installed = path.join(consumer, "node_modules", PACKAGE_NAME);
  const manifest = JSON.parse(
    await readFile(path.join(installed, "package.json"), "utf8"),
  );
  if (
    manifest.name !== PACKAGE_NAME ||
    !expectedVersions.includes(manifest.version)
  )
    throw Error("Unexpected package identity for stream compatibility");
  const sdk = await import(
    pathToFileURL(path.join(installed, manifest.exports["."].default)).href
  );
  const baseline = expectedVersions.includes(previousStreamBaseline.version)
    ? previousStreamBaseline
    : currentStreamBaseline;
  const result = await streamDigest(sdk.createTelemetryRedactor);
  if (result.cases !== baseline.cases || result.sha256 !== baseline.sha256)
    throw Error("Packed stream contract differs from " + baseline.version);
  console.log(
    "Stream compatibility passed: " +
      manifest.version +
      " (" +
      result.cases +
      " cases)",
  );
}

function validateBaseline(
  value: Baseline,
): asserts value is Required<Baseline> {
  if (
    value.schemaVersion !== BASELINE_SCHEMA ||
    value.package !== PACKAGE_NAME ||
    !value.version ||
    !/^\d+\.\d+\.\d+$/.test(value.version)
  ) {
    throw new Error("compatibility baseline configuration is invalid");
  }
}

function argumentValue(name: string) {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return undefined;
  }
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${name} requires a value`);
  }
  if (name === "--previous-tarball") {
    if (!value.endsWith(".tgz")) throw Error("Expected a local .tgz package");
    return value;
  }
  if (!/^\d+\.\d+\.\d+$/.test(value)) {
    throw new Error(`${name} must be an exact package version`);
  }
  return value;
}
