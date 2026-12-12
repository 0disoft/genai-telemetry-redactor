import { OMITTED } from "../../core/src/redact-json-like.js";

export type JsonRange = { start: number; end: number };
type Replacement = JsonRange & { value: string };

// Both parsers enumerate direct children in source order. A member starts
// at the key for objects and at the value for arrays.
type Layout<Node> = {
  range(node: Node): JsonRange;
  container(node: Node): "array" | "object" | undefined;
  originalString(node: Node): string | undefined;
  children(
    node: Node,
    emit: (child: Node, key: string | number, member: number) => void,
  ): void;
};

export function editJson<Node>(
  input: string,
  root: Node,
  projected: unknown,
  layout: Layout<Node>,
) {
  const edits: Replacement[] = [];
  function visit(node: Node, value: unknown) {
    const original = layout.originalString(node);
    if (typeof value === "string") {
      if (value !== original) {
        const { start, end } = layout.range(node);
        edits.push({ start, end, value: JSON.stringify(value) });
      }
      return;
    }
    if (original !== undefined)
      throw new TypeError("Redacted JSON string value changed type.");
    const container = layout.container(node);
    if (!container) return;
    if (
      value === null ||
      typeof value !== "object" ||
      Array.isArray(value) !== (container === "array")
    )
      throw new TypeError("Redacted JSON container changed type.");

    // A run of omissions takes the following separator. A trailing run
    // takes the preceding separator unless every child was removed.
    let removed: number | undefined;
    let previous: number | undefined;
    let lastEnd = 0;
    layout.children(node, (child, key, member) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !("value" in descriptor))
        throw new TypeError("Redacted JSON member is missing.");
      lastEnd = layout.range(child).end;
      if (descriptor.value === OMITTED) {
        removed ??= member;
        return;
      }
      if (removed !== undefined) {
        edits.push({ start: removed, end: member, value: "" });
        removed = undefined;
      }
      visit(child, descriptor.value);
      previous = lastEnd;
    });
    if (removed !== undefined)
      edits.push({ start: previous ?? removed, end: lastEnd, value: "" });
  }
  visit(root, projected);
  return applyReplacements(input, edits);
}

function applyReplacements(input: string, replacements: Replacement[]) {
  if (replacements.length === 0) {
    return input;
  }

  const parts: string[] = [];
  let cursor = 0;
  for (const replacement of replacements.sort(
    (left, right) => left.start - right.start,
  )) {
    if (replacement.start < cursor || replacement.end < replacement.start) {
      throw new TypeError("JSON string replacements overlap.");
    }
    parts.push(input.slice(cursor, replacement.start), replacement.value);
    cursor = replacement.end;
  }
  parts.push(input.slice(cursor));
  return parts.join("");
}
