import {
  createRedactionProfile,
  resolveRedactionOperationOptions,
  type RedactionProfileConfig,
} from "./redaction-profile.js";
import type { FieldRule, SafeRedactionError } from "./types.js";

export type FieldRuleDiagnostic = {
  readonly code: "duplicate_rule" | "conflicting_actions" | "shadowed_rule";
  readonly ruleIndex: number;
  readonly relatedRuleIndex: number;
};

export type RedactionPolicyAnalysis =
  | {
      ok: true;
      value: { ruleCount: number; diagnostics: readonly FieldRuleDiagnostic[] };
    }
  | { ok: false; error: SafeRedactionError };

// A shorter path covers every match of a longer path only if each
// segment is identical or the shorter rule uses a wildcard there.
function covers(parent: FieldRule, child: FieldRule) {
  return (
    parent.path.length < child.path.length &&
    parent.path.every(
      (segment, i) => segment === "*" || segment === child.path[i],
    )
  );
}

// Bound the output to one witness per code and rule. Pairwise inspection
// runs only on explicit analysis, never during traversal or SDK setup.
export function analyzeRedactionPolicy(
  config: RedactionProfileConfig,
): RedactionPolicyAnalysis {
  const profile = createRedactionProfile(config);
  if (!profile.ok) return profile;
  const resolved = resolveRedactionOperationOptions({ profile: profile.value });
  if (!resolved.ok) return resolved;
  const rules = resolved.value.fieldRules ?? [];
  const diagnostics: FieldRuleDiagnostic[] = [];
  for (const [ruleIndex, rule] of rules.entries()) {
    const seen = new Set<FieldRuleDiagnostic["code"]>();
    for (const [relatedRuleIndex, other] of rules.entries()) {
      let code: FieldRuleDiagnostic["code"];
      if (covers(other, rule)) code = "shadowed_rule";
      else if (
        relatedRuleIndex < ruleIndex &&
        rule.path.length === other.path.length &&
        other.path.every((segment, i) => segment === rule.path[i])
      ) {
        code =
          other.action === rule.action
            ? "duplicate_rule"
            : "conflicting_actions";
      } else continue;
      if (seen.has(code)) continue;
      seen.add(code);
      diagnostics.push({ code, ruleIndex, relatedRuleIndex });
    }
  }
  return { ok: true, value: { ruleCount: rules.length, diagnostics } };
}
