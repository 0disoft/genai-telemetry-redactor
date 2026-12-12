import { ALL_BUILT_INS, plannedBuiltIn } from "./built-in-detectors.js";
import { dataEntries } from "./data-array.js";
import {
  createRedactionProfile,
  describeRedactionProfile,
  resolveRedactionOperationOptions,
  type RedactionProfile,
  type RedactionProfileConfig,
} from "./redaction-profile.js";
import type { BuiltInDetectorName, Detector } from "./types.js";

export type RedactionPolicyDocument = Omit<
  RedactionProfileConfig,
  "detectors" | "replacement" | "policyVersion"
> & {
  readonly policyVersion: 1;
  readonly detectorIds?: readonly string[];
};

function invalid(): never {
  throw new TypeError("Invalid or unsupported redaction policy document.");
}

// Materialize only JSON data. Never invoke toJSON, inherited slots or getters.
function copy(value: unknown, depth = 0, budget = { nodes: 0 }): unknown {
  // The largest supported v1 document fits 256 rules of 64 segments,
  // five scope lists, registered IDs and limits within this bound.
  if (depth > 6 || ++budget.nodes > 20000) invalid();
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  )
    return value;
  if (Array.isArray(value))
    return Array.from(dataEntries(value, 256), ([, entry]) =>
      copy(entry, depth + 1, budget),
    );
  if (!value || typeof value !== "object") invalid();
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) invalid();
  const keys = Reflect.ownKeys(value);
  if (keys.length > 32) invalid();
  const result: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    if (typeof key !== "string") invalid();
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d?.enumerable || !("value" in d)) invalid();
    result[key] = copy(d.value, depth + 1, budget);
  }
  return result;
}

export function profileOptions(profile: RedactionProfile) {
  describeRedactionProfile(profile);
  const resolved = resolveRedactionOperationOptions({ profile });
  if (!resolved.ok) invalid();
  return resolved.value;
}

export function exportRedactionPolicy(
  profile: RedactionProfile,
): RedactionPolicyDocument {
  const { detectors, fieldRules, scopes, limits, replacement } =
    profileOptions(profile);
  if (replacement) invalid();
  const builtInDetectors: BuiltInDetectorName[] = [];
  const detectorIds: string[] = [];
  for (const detector of detectors ?? []) {
    const name = ALL_BUILT_INS.find((n) => plannedBuiltIn(n) === detector);
    if (name) builtInDetectors.push(name);
    else detectorIds.push(detector.id);
  }
  if (detectorIds.length > 256) invalid();
  return structuredClone({
    policyVersion: 1,
    builtInDetectors: builtInDetectors.length ? builtInDetectors : false,
    ...(detectorIds.length ? { detectorIds } : {}),
    ...(fieldRules ? { fieldRules } : {}),
    ...(scopes ? { scopes } : {}),
    ...(limits ? { limits } : {}),
  });
}

export function importRedactionPolicy(
  document: unknown,
  registry: readonly Detector[] = [],
): RedactionProfile {
  try {
    const value = copy(document);
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      !("policyVersion" in value) ||
      value.policyVersion !== 1 ||
      "detectors" in value ||
      "replacement" in value
    )
      invalid();
    const ids: unknown = "detectorIds" in value ? value.detectorIds : [];
    if (!Array.isArray(ids) || !Array.isArray(registry)) invalid();
    const registered = new Map<string, Detector>();
    for (const detector of registry) {
      if (registered.has(detector.id)) invalid();
      registered.set(detector.id, detector);
    }
    const detectors = ids.map((id: unknown) => {
      if (typeof id !== "string") invalid();
      return registered.get(id) ?? invalid();
    });
    Reflect.deleteProperty(value, "detectorIds");
    const result = createRedactionProfile({
      ...value,
      policyVersion: 1,
      detectors,
    });
    if (!result.ok) invalid();
    return result.value;
  } catch {
    return invalid();
  }
}
