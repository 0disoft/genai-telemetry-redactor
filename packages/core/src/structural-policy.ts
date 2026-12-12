import { isBuiltInDetectorName } from "./detector-policy.js";
import type {
  ContentScope,
  FieldRule,
  RedactionOptions,
  ScopePolicy,
} from "./types.js";

export const CONTENT_SCOPES: readonly ContentScope[] = [
  "system",
  "input",
  "output",
  "tool_arguments",
  "tool_result",
];

// Reuse validated additions when the SDK forwards profile options to an adapter.
const augmented = new WeakSet<object>();
function isAugmented(value: unknown): value is ScopePolicy {
  return typeof value === "object" && value !== null && augmented.has(value);
}

function invalid(): never {
  throw new TypeError("Invalid structural redaction policy.");
}

// Read configuration from own enumerable data properties only. Never put
// caller-supplied keys, paths or values in diagnostics.
function record(value: unknown, allowed: readonly string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalid();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) return invalid();
  const result: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !allowed.includes(key)) return invalid();
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) return invalid();
    result[key] = descriptor.value;
  }
  return result;
}

function list(value: unknown, maximum: number) {
  if (
    !Array.isArray(value) ||
    value.length > maximum ||
    Reflect.ownKeys(value).length !== value.length + 1
  )
    return invalid();
  return Array.from({ length: value.length }, (_, index): unknown => {
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (!descriptor?.enumerable || !("value" in descriptor)) return invalid();
    return descriptor.value;
  });
}

function action(value: unknown) {
  if (value !== "redact" && value !== "omit" && value !== "mask")
    return invalid();
  return value;
}

export function snapshotPolicy(config: RedactionOptions) {
  return readPolicy(config, false);
}

export function migrateV0Policy(config: RedactionOptions): RedactionOptions {
  if (Object.hasOwn(config, "policyVersion")) return invalid();
  return { ...config, ...readPolicy(config, true), policyVersion: 1 };
}

function readPolicy(config: RedactionOptions, legacy: boolean) {
  const version = Object.getOwnPropertyDescriptor(config, "policyVersion");
  if (version && version.value !== 1) return invalid();
  function resolve(value: unknown) {
    const selected = action(value);
    if (legacy && selected === "mask") return invalid();
    if (selected !== "omit") return selected;
    if (legacy) return "mask" as const;
    if (!version) return invalid();
    return selected;
  }
  const result: Pick<
    RedactionOptions,
    "fieldRules" | "scopes" | "policyVersion"
  > = version ? { policyVersion: 1 } : {};
  if (Object.hasOwn(config, "fieldRules")) {
    const source = config.fieldRules;
    if (!legacy && source && indexes.has(source)) {
      if (!version && source.some((rule) => rule.action === "omit"))
        return invalid();
      result.fieldRules = source;
    } else {
      const rules = list(source, 256).map((entry): FieldRule => {
        const rule = record(entry, ["action", "path"]);
        const path = list(rule.path, 64).map((segment) => {
          if (
            typeof segment === "string" &&
            segment.length > 0 &&
            segment.length <= 256 &&
            segment !== "**"
          )
            return segment;
          if (
            typeof segment === "number" &&
            Number.isSafeInteger(segment) &&
            segment >= 0
          )
            return segment;
          return invalid();
        });
        if (!path.length) return invalid();
        return Object.freeze({
          path: Object.freeze(path),
          action: resolve(rule.action),
        });
      });
      result.fieldRules = Object.freeze(rules);
      if (!legacy) indexes.set(rules, undefined);
    }
  }
  if (Object.hasOwn(config, "scopes")) {
    const entries = record(config.scopes, CONTENT_SCOPES);
    const policy: Partial<Record<ContentScope, ScopePolicy>> =
      Object.create(null);
    for (const key of CONTENT_SCOPES) {
      if (Object.hasOwn(entries, key)) {
        const raw = entries[key];
        if (!legacy && isAugmented(raw)) {
          policy[key] = raw;
          continue;
        }
        const entry = record(
          raw,
          legacy ? ["action"] : ["action", "additionalBuiltIns"],
        );
        const action = resolve(entry.action);
        if (!Object.hasOwn(entry, "additionalBuiltIns")) {
          policy[key] = Object.freeze({ action });
          continue;
        }
        if (action !== "redact") return invalid();
        const names = list(entry.additionalBuiltIns, 256).map((name) => {
          if (!isBuiltInDetectorName(name)) return invalid();
          return name;
        });
        const snapshot = Object.freeze({
          action,
          additionalBuiltIns: Object.freeze([...new Set(names)]),
        });
        augmented.add(snapshot);
        policy[key] = snapshot;
      }
    }
    result.scopes = Object.freeze(policy);
  }
  return result;
}

type Action = FieldRule["action"];
type RuleNode = {
  children?: Map<string | number, RuleNode>;
  action?: Action;
};
export type RuleCursor = readonly RuleNode[];

// Only snapshots created here can be reused across SDK and adapter boundaries.
// Never key a plan by mutable caller configuration or retain operation state.
const indexes = new WeakMap<readonly FieldRule[], RuleCursor | undefined>();

function stronger(a: Action | undefined, b: Action): Action {
  if (a === "omit" || b === "omit") return "omit";
  if (a === "mask" || b === "mask") return "mask";
  return a ?? b;
}

export function ruleIndex(
  rules: readonly FieldRule[] | undefined,
): RuleCursor | undefined {
  if (!rules?.length) return;
  const cached = indexes.get(rules);
  if (cached) return cached;
  const root: RuleNode = {};
  for (const rule of rules) {
    let node = root;
    for (const segment of rule.path) {
      const children = (node.children ??= new Map<string | number, RuleNode>());
      let child = children.get(segment);
      if (!child) {
        child = {};
        children.set(segment, child);
      }
      node = child;
    }
    node.action = stronger(node.action, rule.action);
  }
  const cursor = [root];
  if (indexes.has(rules)) indexes.set(rules, cursor);
  return cursor;
}

export function matchingRules(
  cursor: RuleCursor | undefined,
  segment: string | number,
): RuleCursor | undefined {
  if (!cursor) return;
  let next: RuleNode[] | undefined;
  for (const node of cursor) {
    const exact = node.children?.get(segment);
    const wildcard = segment === "*" ? undefined : node.children?.get("*");
    if (exact) (next ??= []).push(exact);
    if (wildcard) (next ??= []).push(wildcard);
  }
  return next;
}

export function terminalAction(cursor: RuleCursor | undefined) {
  if (!cursor) return;
  let action: Action | undefined;
  for (const node of cursor)
    if (node.action) action = stronger(action, node.action);
  return action;
}
