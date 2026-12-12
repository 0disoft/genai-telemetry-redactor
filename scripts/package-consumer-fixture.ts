import { execFile } from "node:child_process";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { promisify } from "node:util";

import { parsePackResult, PACKAGE_NAME } from "./parse-pack-result.js";

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const tscPath = path.join(
  path.dirname(require.resolve("typescript/package.json")),
  "bin",
  "tsc",
);

export { PACKAGE_NAME };

export async function packCurrentPackage(
  repositoryRoot: string,
  destination: string,
) {
  const { stdout } = await runNpm(
    ["pack", "--json", "--ignore-scripts", "--pack-destination", destination],
    repositoryRoot,
  );
  const packResult = parsePackResult(stdout);

  const tarballs = (await readdir(destination))
    .filter((entry) => entry.endsWith(".tgz"))
    .sort((left, right) => left.localeCompare(right));
  const [tarballName] = tarballs;
  if (tarballs.length !== 1 || !tarballName) {
    throw new Error(
      `expected one packed tarball in compatibility workspace, found ${tarballs.length}`,
    );
  }

  const packedFilename = path.basename(packResult.filename);
  if (packedFilename !== tarballName) {
    throw new Error("npm pack filename did not match the emitted tarball");
  }

  return path.join(destination, tarballName);
}

export function filePackageSpecifier(tarballPath: string) {
  return `file:${tarballPath.replaceAll("\\", "/")}`;
}

export async function verifyConsumerPackage(
  consumerRoot: string,
  packageSpecifier: string,
  label: string,
  installAttempts = 1,
  surface: "baseline" | "previous" | "current" = "current",
) {
  await writeConsumerProject(consumerRoot, packageSpecifier, surface);
  await installConsumer(consumerRoot, installAttempts);
  await runNode([tscPath, "--project", "tsconfig.json"], consumerRoot);
  await runNode(["consumer-runtime.mjs"], consumerRoot);
  console.log(`Compatibility consumer passed: ${label}`);
}

function lookupFailure(error: unknown): string {
  if (error instanceof SyntaxError) return "invalid npm JSON";
  if (!(error instanceof Error)) return "npm view failed";

  let code: unknown = "code" in error ? error.code : undefined;
  if ("stdout" in error && typeof error.stdout === "string") {
    try {
      code = JSON.parse(error.stdout)?.error?.code ?? code;
    } catch {
      // Keep the process status when npm did not emit structured output.
    }
  }
  if (typeof code === "string" && /^E[A-Z0-9_]{2,30}$/.test(code)) return code;
  return typeof code === "number" ? `npm exit ${code}` : "npm view failed";
}

export async function waitForPublishedPackage(version: string, attempts = 12) {
  let lastFailure = "no lookup attempted";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const { stdout } = await runNpm(
        ["view", `${PACKAGE_NAME}@${version}`, "version", "--json"],
        process.cwd(),
      );
      const result: unknown = JSON.parse(stdout);
      if (
        result === version ||
        (Array.isArray(result) && result.length === 1 && result[0] === version)
      ) {
        console.log(`Published package is visible: ${PACKAGE_NAME}@${version}`);
        return;
      }
      lastFailure = "unexpected version response";
    } catch (error) {
      lastFailure = lookupFailure(error);
    }
    if (attempt < attempts) {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
  throw new Error(
    `could not verify ${PACKAGE_NAME}@${version} after ${attempts} attempts: ${lastFailure}`,
  );
}

async function installConsumer(consumerRoot: string, attempts: number) {
  let lastError: unknown;
  for (let attempt = 1; attempt <= Math.max(1, attempts); attempt += 1) {
    try {
      await runNpm(
        ["install", "--ignore-scripts", "--no-audit", "--no-fund"],
        consumerRoot,
      );
      return;
    } catch (error) {
      lastError = error;
      await rm(path.join(consumerRoot, "node_modules"), {
        recursive: true,
        force: true,
      });
      await rm(path.join(consumerRoot, "package-lock.json"), { force: true });
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
      }
    }
  }
  throw new Error("consumer dependency installation failed", {
    cause: lastError,
  });
}

async function writeConsumerProject(
  consumerRoot: string,
  packageSpecifier: string,
  surface: "baseline" | "previous" | "current",
) {
  const policyCheck =
    surface === "current"
      ? `
import {analyzeRedactionPolicy,describeRedactionProfile} from "${PACKAGE_NAME}";
import {describeRedactionProfile as describeCore} from "${PACKAGE_NAME}/core";
const prepared=createRedactionProfile({builtInDetectors:["email"],scopes:{tool_arguments:{action:"redact",additionalBuiltIns:["ip_address"]}}});
if(!prepared.ok)throw Error("Scope profile failed");
import {compareRedactionPolicies,exportRedactionPolicy} from "${PACKAGE_NAME}";
import {importRedactionPolicy,evaluateRedactionPolicy} from "${PACKAGE_NAME}/core";
const restored=importRedactionPolicy(JSON.parse(JSON.stringify(exportRedactionPolicy(prepared.value))));
const comparison=await compareRedactionPolicies({baseline:prepared.value,candidate:restored,samples:[{input:"a@example.invalid"}]});
const quality=await evaluateRedactionPolicy({profile:restored,samples:[{input:"a@example.invalid",expectedOutput:"[REDACTED:email]"}]});
if(comparison.failedSamples||comparison.changedSamples||!quality.passed)throw Error("Policy suite failed");
const plan=describeRedactionProfile(prepared.value);
if(describeCore!==describeRedactionProfile||plan.scopeDetectorCounts.tool_arguments!==2||!plan.rollingEligible)throw Error("Plan check failed");
const configured=createTelemetryRedactor({adapter:"openai-compatible",redaction:{profile:prepared.value}});
const rolled=await collectTelemetryStream(configured.stream(providerEvents(),{mode:"progressive",progressiveParts:true,profileRolling:true}));
if(rolled.type!=="complete"||rolled.parts[0]?.content!=="[REDACTED:email]")throw Error("Profile rolling failed");
import {progressiveStreamOptions,completedTelemetryParts} from "${PACKAGE_NAME}/sdk";
import {progressiveStreamOptions as preset,completedTelemetryParts as finished} from "${PACKAGE_NAME}";
if(preset!==progressiveStreamOptions||finished!==completedTelemetryParts)throw Error("Stream helper exports differ");
const options=progressiveStreamOptions({profileRolling:true,maxActiveParts:1,maxPendingOutputLength:16});
const limited=await collectTelemetryStream(configured.stream(providerEvents(),options),{maxCollectedParts:1,maxCollectedLength:16});
if(limited.type!=="complete"||limited.parts[0]?.content!=="[REDACTED:email]")throw Error("Bounded collection failed");
const consumer=completedTelemetryParts(configured.stream(providerEvents(),options));
const item=(await consumer.next()).value;
if(!item||item.type!=="part"||item.part.content!=="[REDACTED:email]")throw Error("Completed part failed");
const terminal=(await consumer.next()).value;
if(!terminal||terminal.type!=="complete"||!(await consumer.next()).done)throw Error("Consumer completion failed");
async function* responseEvents(){
 const response={id:"r",status:"in_progress",output:[]};
 const item={type:"function_call",id:"f",name:"lookup",call_id:"c",arguments:""};
 const args='{"email":"sample@example.invalid"}';
 const done={...item,arguments:args};
 yield {type:"response.created",response};
 yield {type:"response.output_item.added",output_index:0,item};
 yield {type:"response.function_call_arguments.delta",output_index:0,item_id:"f",delta:args};
 yield {type:"response.function_call_arguments.done",output_index:0,item_id:"f",arguments:args};
 yield {type:"response.output_item.done",output_index:0,item:done};
 yield {type:"response.completed",response:{...response,status:"completed",output:[done],usage:{input_tokens:5,output_tokens:2}}};
}
const responseResult=await collectTelemetryStream(instance.stream(responseEvents(),preset({extractUsage:true,streamDiagnostics:true})));
if(responseResult.report.timings?.stream?.completedParts!==1||responseResult.telemetry.attributes["gen_ai.usage.input_tokens"]!==5||!applyRedactionMetadata({setAttributes(){}},responseResult.telemetry))throw Error("Stream measurements failed");
if(responseResult.type!=="complete"||responseResult.parts[0]?.content!=='{"email":"[REDACTED:email]"}')throw Error("Responses stream failed");
import {analyzeRedactionPolicy as analyzeCore} from "${PACKAGE_NAME}/core";
const analysis=analyzeRedactionPolicy({fieldRules:[{path:["items"],action:"mask"},{path:["items",0],action:"redact"}]});
if(analyzeCore!==analyzeRedactionPolicy||!analysis.ok||analysis.value.diagnostics[0]?.code!=="shadowed_rule")throw Error("Policy analysis failed");
`
      : "";
  const structuralCheck =
    surface !== "baseline"
      ? `
import {redactOpenAIResponsesRequest,redactOpenAIResponsesResponse} from "${PACKAGE_NAME}/openai-compatible";
import {collectTelemetryStream,createTelemetryRedactor} from "${PACKAGE_NAME}/sdk";
import {applyRedactionMetadata} from "${PACKAGE_NAME}/otel";
import {migrateV0Policy,redactJsonLike} from "${PACKAGE_NAME}/core";
const converted=migrateV0Policy({scopes:{system:{action:"omit"}}});
if(converted.scopes?.system?.action!=="mask")throw Error("Policy conversion failed");
const removed=await redactJsonLike({x:1,y:2},{policyVersion:1,fieldRules:[{path:["x"],action:"omit"}]});
if(!removed.ok||removed.value.y!==2||"x" in removed.value)throw Error("Omission failed");
const instance=createTelemetryRedactor({adapter:"openai-responses"});
async function* providerEvents(){
 yield {choices:[{index:0,delta:{content:"sample@"}}]};
 yield {choices:[{index:0,delta:{content:"example.invalid"},finish_reason:"stop"}]};
}
const streamed=await collectTelemetryStream(createTelemetryRedactor({adapter:"openai-compatible"}).stream(providerEvents(),{mode:"atomic"}));
if(streamed.type!=="complete"||streamed.parts[0]?.content!=="[REDACTED:email]")throw Error("Streaming consumer failed");
async function* choices(){
 yield {choices:[{index:1,delta:{content:"sample@"}},{index:0,delta:{content:"text "}}]};
 yield {choices:[{index:1,delta:{content:"example.invalid"},finish_reason:"stop"},{index:0,delta:{},finish_reason:"stop"}]};
}
const grouped=await collectTelemetryStream(createTelemetryRedactor({adapter:"openai-compatible"}).stream(choices(),{mode:"progressive",progressiveParts:true}));
if(grouped.type!=="complete"||grouped.parts.length!==2||grouped.parts.find(p=>p.index===1)?.content!=="[REDACTED:email]"||grouped.parts.find(p=>p.index===0)?.content!=="text ")throw Error("Independent parts failed");
async function* toolEvents() {
  for (const fragment of ['{"email":"sample@', 'example.invalid","id":9007199254740993}']) {
    yield {choices:[{index:0,delta:{tool_calls:[{index:0,function:{arguments:fragment}}]}}]};
  }
  yield {choices:[{index:0,delta:{},finish_reason:"tool_calls"}]};
}
const tools = await collectTelemetryStream(createTelemetryRedactor({adapter:"openai-compatible"}).stream(toolEvents(),{
 mode:"progressive", progressiveParts:true, incrementalToolArguments:true,
 maxActiveParts:1, maxPendingOutputLength:128,
}));
if(tools.type!=="complete"||tools.parts[0]?.content!=='{"email":"[REDACTED:email]","id":9007199254740993}')throw Error("Incremental tool validation failed");
const executed=await instance.run({request:{input:"x@example.invalid"},execute:async()=>({output:[],usage:{input_tokens:2}})});
let writes=0;
if(executed.response.usage.input_tokens!==2||!executed.redaction.ok||!applyRedactionMetadata({setAttributes(attrs){if(attrs["gen_ai.usage.input_tokens"]===2)writes++;}},executed.redaction.telemetry)||writes!==1)throw Error("SDK instance check failed");
const projected = await redactOpenAIResponsesRequest({input:"x@example.invalid"});
const reply = await redactOpenAIResponsesResponse({output:[],output_text:"x@example.invalid"});
const wrapped = await withRedactedTelemetry({adapter:"openai-responses",request:{input:"x@example.invalid"}});
if(!projected.ok||projected.value.input!=="[REDACTED:email]"||!reply.ok||reply.value.output_text!=="[REDACTED:email]"||!wrapped.ok||wrapped.report.totalRedactions!==1)throw Error("Responses consumer failed");
const policy = createRedactionProfile({
  policyVersion:1,
  builtInDetectors: ["email","ip_address"],
  fieldRules:[{path:["items","*", "note"],action:"redact"}],
  scopes:{output:{action:"omit"}}
});
if(!policy.ok) throw Error("profile failed");
const scoped = await redactOpenAICompatibleRequest(
  {input:{items:[{note:42}]}},{profile:policy.value}
);
if(!scoped.ok || scoped.report.countsByReason.field!==1)throw Error("field policy failed");
`
      : "";
  const anthropicTypeImport =
    surface !== "baseline"
      ? `import { redactAnthropicMessagesRequest, type AnthropicMessagesRedactionOptions } from "${PACKAGE_NAME}/anthropic-messages";`
      : "";
  const anthropicProfileTypeCheck =
    surface !== "baseline"
      ? `  const anthropicOperation: AnthropicMessagesRedactionOptions = {
    profile: profileResult.value,
  };
  await redactAnthropicMessagesRequest(
    { messages: [{ role: "user", content: "adapter@example.invalid" }] },
    anthropicOperation,
  );`
      : "";
  const anthropicTypeCheck =
    surface !== "baseline"
      ? `const anthropicRequestResult = await redactAnthropicMessagesRequest({
  messages: [{ role: "user", content: "user@example.invalid" }],
});`
      : "";
  const anthropicTypeVoid =
    surface !== "baseline" ? "void anthropicRequestResult;" : "";
  const anthropicRuntimeImport =
    surface !== "baseline"
      ? `import { redactAnthropicMessagesRequest } from "${PACKAGE_NAME}/anthropic-messages";`
      : "";
  const anthropicRuntimeCheck =
    surface !== "baseline"
      ? `const anthropicRequestResult = await redactAnthropicMessagesRequest(
  { messages: [{ role: "user", content: "user@example.invalid" }] },
  { profile: profileResult.value },
);
const anthropicSdkResult = await withRedactedTelemetry({
  adapter: "anthropic-messages",
  request: { messages: [{ role: "user", content: "user@example.invalid" }] },
  redaction: { profile: profileResult.value },
});`
      : "";
  const anthropicRuntimeCondition =
    surface !== "baseline"
      ? " || !anthropicRequestResult.ok || !anthropicSdkResult.ok"
      : "";
  const rollingTypeImport =
    surface !== "baseline"
      ? `import { createBuiltInRollingTextStreamRedactor } from "${PACKAGE_NAME}";`
      : "";
  const rollingTypeCheck =
    surface !== "baseline"
      ? `const rollingStream = createBuiltInRollingTextStreamRedactor({ builtInDetectors: ["email"] });
await rollingStream.push("stream@example.invalid ");
await rollingStream.close();`
      : "";
  const rollingRuntimeImport = rollingTypeImport;
  const rollingRuntimeCheck =
    surface !== "baseline"
      ? `const rollingStream = createBuiltInRollingTextStreamRedactor({ builtInDetectors: ["email"] });
const rollingChunk = await rollingStream.push("stream@example.invalid ");
const rollingFinal = await rollingStream.close();`
      : "";
  const rollingRuntimeCondition =
    surface !== "baseline" ? " || !rollingChunk.ok || !rollingFinal.ok" : "";

  await mkdir(consumerRoot, { recursive: true });
  await writeFile(
    path.join(consumerRoot, "package.json"),
    `${JSON.stringify(
      {
        private: true,
        type: "module",
        dependencies: {
          [PACKAGE_NAME]: packageSpecifier,
        },
      },
      null,
      2,
    )}\n`,
  );
  await writeFile(
    path.join(consumerRoot, "tsconfig.json"),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: "ES2024",
          lib: ["ES2024"],
          module: "NodeNext",
          moduleResolution: "NodeNext",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: ["consumer-types.ts"],
      },
      null,
      2,
    )}\n`,
  );
  await writeFile(
    path.join(consumerRoot, "consumer-types.ts"),
    `import { createRedactionProfile, redactText } from "${PACKAGE_NAME}";
${rollingTypeImport}
import { redactText as redactCore, type RedactionProfileCreationResult, type RedactionResult } from "${PACKAGE_NAME}/core";
${anthropicTypeImport}
import { redactOpenAICompatibleRequest, type OpenAICompatibleRedactionOptions } from "${PACKAGE_NAME}/openai-compatible";
import { mapRedactionReportToGenAIMetadata } from "${PACKAGE_NAME}/otel";
import { withRedactedTelemetry, type WithRedactedTelemetryResult } from "${PACKAGE_NAME}/sdk";

const rootResult: RedactionResult<string> = await redactText("user@example.invalid");
const coreResult: RedactionResult<string> = await redactCore("safe input");
${rollingTypeCheck}
${structuralCheck}
${policyCheck}
const profileResult: RedactionProfileCreationResult = createRedactionProfile({
  builtInDetectors: ["email"],
});
if (profileResult.ok) {
  await redactText("profile@example.invalid", { profile: profileResult.value });
  const profileOperation: OpenAICompatibleRedactionOptions = {
    profile: profileResult.value,
  };
  await redactOpenAICompatibleRequest(
    { prompt: "adapter@example.invalid" },
    profileOperation,
  );
${anthropicProfileTypeCheck}
  await withRedactedTelemetry({
    adapter: "openai-compatible",
    request: { prompt: "sdk@example.invalid" },
    redaction: profileOperation,
  });
}
const requestResult = await redactOpenAICompatibleRequest({
  messages: [{ role: "user", content: "user@example.invalid" }],
});
${anthropicTypeCheck}
if (rootResult.ok) {
  mapRedactionReportToGenAIMetadata(rootResult.report, {
    operationName: "chat",
    providerName: "openai",
  });
}
const sdkResult: WithRedactedTelemetryResult = await withRedactedTelemetry({
  adapter: "openai-compatible",
  request: { messages: [{ role: "user", content: "user@example.invalid" }] },
});

void coreResult;
void requestResult;
${anthropicTypeVoid}
void sdkResult;
`,
  );
  await writeFile(
    path.join(consumerRoot, "consumer-runtime.mjs"),
    `import { createRedactionProfile, redactText } from "${PACKAGE_NAME}";
${rollingRuntimeImport}
import { redactText as redactCore } from "${PACKAGE_NAME}/core";
${anthropicRuntimeImport}
import { redactOpenAICompatibleRequest } from "${PACKAGE_NAME}/openai-compatible";
import { mapRedactionReportToGenAIMetadata } from "${PACKAGE_NAME}/otel";
import { withRedactedTelemetry } from "${PACKAGE_NAME}/sdk";

const rootResult = await redactText("user@example.invalid");
const coreResult = await redactCore("safe input");
${rollingRuntimeCheck}
${structuralCheck}
${policyCheck}
const profileResult = createRedactionProfile({ builtInDetectors: ["email"] });
if (!profileResult.ok) {
  throw new Error("consumer profile creation failed");
}
const profileRedaction = await redactText("profile@example.invalid", {
  profile: profileResult.value,
});
const requestResult = await redactOpenAICompatibleRequest(
  { messages: [{ role: "user", content: "user@example.invalid" }] },
  { profile: profileResult.value },
);
${anthropicRuntimeCheck}
const sdkResult = await withRedactedTelemetry({
  adapter: "openai-compatible",
  request: { messages: [{ role: "user", content: "user@example.invalid" }] },
  redaction: { profile: profileResult.value },
});
if (!rootResult.ok || !coreResult.ok${rollingRuntimeCondition} || !profileRedaction.ok || !requestResult.ok${anthropicRuntimeCondition} || !sdkResult.ok) {
  throw new Error("consumer import smoke failed");
}
const metadata = mapRedactionReportToGenAIMetadata(rootResult.report);
if (metadata.attributes["genai_redactor.redaction.status"] !== "redacted") {
  throw new Error("consumer metadata smoke failed");
}
`,
  );
}

async function runNpm(args: readonly string[], cwd: string) {
  return runExecutable(
    process.platform === "win32" ? "npm.cmd" : "npm",
    args,
    cwd,
  );
}

async function runNode(args: readonly string[], cwd: string) {
  return runExecutable(
    process.platform === "win32" ? "node.exe" : "node",
    args,
    cwd,
  );
}

async function runExecutable(
  executable: string,
  args: readonly string[],
  cwd: string,
) {
  const env = { ...process.env };
  delete env.npm_config_manage_package_manager_versions;
  delete env.NPM_CONFIG_MANAGE_PACKAGE_MANAGER_VERSIONS;
  return execFileAsync(executable, [...args], {
    cwd,
    env,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 1024 * 1024 * 10,
  });
}
