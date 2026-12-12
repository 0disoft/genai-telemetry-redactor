import type {
  RedactionOptions,
  RedactionResult,
  SafeRedactionErrorCode,
} from "../../core/src/types.js";
import {
  DEFAULT_MAX_ARRAY_LENGTH,
  DEFAULT_MAX_OBJECT_DEPTH,
  DEFAULT_MAX_OBJECT_KEYS,
  DEFAULT_MAX_STRING_LENGTH,
  type ExecutionBudget,
} from "../../core/src/execution-budget.js";
import {
  OMITTED,
  redactJsonLikeWithBudget,
} from "../../core/src/redact-json-like.js";
import { LosslessJsonToolArgumentsError } from "./lossless-json-tool-arguments.js";

import { editJson, type JsonRange } from "./json-edits.js";

type Span = JsonRange & {
  member: number;
  after: number;
  key: string | number;
  original: string | undefined;
};
type Frame = {
  span: Span;
  value: Record<string, unknown> | unknown[];
  phase: "first" | "member" | "colon" | "value" | "separator";
  count: number;
  name: string;
  member: number;
};
const delimiter = /[\x20\t\r\n{}[\],:"]/;
const numeric = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;

function malformed(): never {
  throw new SyntaxError("Malformed JSON tool arguments.");
}
function limit(code: SafeRedactionErrorCode): never {
  throw new LosslessJsonToolArgumentsError(
    code,
    "Tool argument JSON exceeded a configured limit.",
  );
}
function decode(raw: string): string {
  if (raw[0] !== '"') return malformed();
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value === "string") return value;
  } catch {
    /* Do not propagate input-bearing parser diagnostics. */
  }
  return malformed();
}

// Each part owns one resumable grammar. Keep the source for untouched
// lexemes and a flat preorder index, without a second tree of JSON nodes.
export class IncrementalToolArguments {
  private source = "";
  private carry = "";
  private quoted = false;
  private escaped = false;
  private readonly spans: Span[] = [];
  private readonly stack: Frame[] = [];
  private root: unknown;

  constructor(
    private readonly options: RedactionOptions,
    private readonly budget: ExecutionBudget,
    private readonly reserveNode: () => void,
  ) {}

  get length() {
    return this.source.length;
  }
  get nodes() {
    return this.spans.length;
  }

  push(fragment: string) {
    const offset = this.source.length;
    if (
      offset + fragment.length >
      (this.options.limits?.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH)
    )
      limit("max_string_length_exceeded");
    this.source += fragment;
    let start = 0;
    for (let i = 0; i < fragment.length; i++) {
      const ch = fragment.charAt(i);
      if (this.quoted) {
        if (this.escaped) this.escaped = false;
        else if (ch === "\\") this.escaped = true;
        else if (ch === '"') {
          this.quoted = false;
          this.emit(this.carry + fragment.slice(start, i + 1), offset + i + 1);
          this.carry = "";
          start = i + 1;
        }
        continue;
      }
      if (!delimiter.test(ch)) continue;
      if (start < i || this.carry) {
        this.emit(this.carry + fragment.slice(start, i), offset + i);
        this.carry = "";
      }
      if (ch === '"') {
        this.quoted = true;
        start = i;
      } else {
        if (ch !== " " && ch !== "\t" && ch !== "\n" && ch !== "\r")
          this.emit(ch, offset + i + 1);
        start = i + 1;
      }
    }
    this.carry += fragment.slice(start);
  }

  private emit(raw: string, end: number) {
    const parent = this.stack.at(-1);
    const limits = this.options.limits;
    const start = end - raw.length;
    if (parent) {
      const array = Array.isArray(parent.value);
      if (
        (parent.phase === "separator" || parent.phase === "first") &&
        raw === (array ? "]" : "}")
      ) {
        this.stack.pop();
        parent.span.end = end;
        parent.span.after = this.nodes;
        return;
      }
      if (parent.phase === "separator") {
        if (raw !== ",") malformed();
        parent.phase = "member";
        return;
      }
      if (parent.phase === "colon") {
        if (raw !== ":") malformed();
        parent.phase = "value";
        return;
      }
      if (!array && parent.phase !== "value") {
        parent.name = decode(raw);
        if (Object.hasOwn(parent.value, parent.name))
          limit("unsupported_json_like");
        if (parent.count >= (limits?.maxObjectKeys ?? DEFAULT_MAX_OBJECT_KEYS))
          limit("max_object_keys_exceeded");
        parent.member = start;
        parent.phase = "colon";
        return;
      }
      if (
        array &&
        parent.count >= (limits?.maxArrayLength ?? DEFAULT_MAX_ARRAY_LENGTH)
      )
        limit("max_array_length_exceeded");
    } else if (this.nodes) malformed();

    if (
      this.stack.length > (limits?.maxObjectDepth ?? DEFAULT_MAX_OBJECT_DEPTH)
    )
      limit("max_object_depth_exceeded");
    this.reserveNode();
    const value = this.readValue(raw);
    const member = parent?.phase === "value" ? parent.member : start;
    const key = parent?.phase === "value" ? parent.name : (parent?.count ?? 0);
    const span = {
      member,
      key,
      start,
      end,
      after: this.nodes + 1,
      original: typeof value === "string" ? value : undefined,
    };
    this.spans.push(span);
    if (parent) {
      if (Array.isArray(parent.value)) parent.value.push(value);
      else parent.value[parent.name] = value;
      parent.count++;
      parent.phase = "separator";
    } else this.root = value;
    if (value !== null && typeof value === "object")
      this.stack.push({
        span,
        value,
        phase: "first",
        count: 0,
        name: "",
        member: 0,
      });
  }

  private readValue(
    raw: string,
  ): string | number | boolean | null | unknown[] | Record<string, unknown> {
    if (raw === "{") return Object.create(null);
    if (raw === "[") return [];
    if (raw[0] === '"') return decode(raw);
    if (raw === "true" || raw === "false") return raw === "true";
    if (raw === "null") return null;
    if (numeric.test(raw)) return 0; // Numbers stay in the source, never round-tripped.
    return malformed();
  }

  async finish(): Promise<RedactionResult<string | typeof OMITTED>> {
    if (this.quoted) malformed();
    if (this.carry) this.emit(this.carry, this.length);
    if (!this.nodes || this.stack.length) malformed();
    if (this.nodes > this.budget.remainingNodes)
      limit("max_total_nodes_exceeded");
    // No detectors or callbacks run until the provider seals valid JSON.
    const result = await redactJsonLikeWithBudget(
      this.root,
      this.options,
      this.budget,
      "$",
      "tool_arguments",
      "owned",
    );
    if (!result.ok) return result;
    if (result.value === OMITTED) return { ...result, value: OMITTED };
    const spanAt = (index: number) => this.spans[index] ?? malformed();
    const value = editJson<number>(this.source, 0, result.value, {
      range: spanAt,
      container: (index) => {
        const ch = this.source[spanAt(index).start];
        return ch === "[" ? "array" : ch === "{" ? "object" : undefined;
      },
      originalString: (index) => spanAt(index).original,
      children(index, emit) {
        const end = spanAt(index).after;
        for (let i = index + 1; i < end;) {
          const child = spanAt(i);
          emit(i, child.key, child.member);
          i = child.after;
        }
      },
    });
    return { ...result, value };
  }
}
