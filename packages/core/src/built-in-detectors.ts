import type {
  BuiltInDetectorName,
  Detection,
  Detector,
  RedactionReason,
  RegexDetectorOptions,
} from "./types.js";

// Start at the separator so ordinary words never produce candidate matches.
const EMAIL_CANDIDATE =
  /@(?=([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b))(?<=\b([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+)@)/g;
const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>]+/g;
const API_KEY_PATTERN =
  /\b(?:(?:sk|pk|api|key|token)_(?:test_)?[A-Za-z0-9][A-Za-z0-9_-]{5,}|sk-(?:proj-)?[A-Za-z0-9][A-Za-z0-9_-]{11,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36}|AIza[0-9A-Za-z_-]{35}|xox[aboprst]-[A-Za-z0-9-]{10,})\b/g;
const BEARER_PATTERN =
  /\b(?:Bearer|Token|Basic)\s+([A-Za-z0-9._~+/=-]{6,})\b/gi;

export const DEFAULT_BUILT_INS = [
  "email",
  "bearer_token",
  "api_key",
  "url",
] as const;

export const ALL_BUILT_INS: readonly BuiltInDetectorName[] = [
  ...DEFAULT_BUILT_INS,
  "jwt",
  "phone",
  "payment_card",
  "ip_address",
];

function makeEmailDetector() {
  return {
    id: "builtin:email",
    reasons: ["email"] as const,
    detect(input: string) {
      const matches: Detection[] = [];
      if (!input.includes("@")) return matches;
      const pattern = new RegExp(EMAIL_CANDIDATE);
      let previousEnd = 0;
      for (
        let match = pattern.exec(input);
        match;
        match = pattern.exec(input)
      ) {
        const domain = match[1];
        const local = match[2];
        if (!domain || !local || match.index === previousEnd) {
          // A previous domain cannot double as the next local part.
          continue;
        }
        // A prior match ends at a word boundary, also a valid new start.
        const start = Math.max(previousEnd, match.index - local.length);
        previousEnd = pattern.lastIndex + domain.length;
        pattern.lastIndex = previousEnd;
        matches.push({ reason: "email", start, end: previousEnd });
      }
      return matches;
    },
  };
}

function validCard(value: string) {
  const digits = value.replace(/[ -]/g, "");
  if (/^(.)\1+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

function validatedDetector(
  name: BuiltInDetectorName,
  pattern: RegExp,
  valid: (value: string) => boolean,
) {
  return makeRegexDetector({
    id: "builtin:" + name,
    reason: name,
    pattern,
    toDetection(match) {
      if (!valid(match[0])) return undefined;
      return {
        reason: name,
        start: match.index,
        end: match.index + match[0].length,
      };
    },
  });
}

export function createBuiltInDetectors(
  names: readonly BuiltInDetectorName[] = DEFAULT_BUILT_INS,
): Detector[] {
  return names.map(makeBuiltIn);
}

function makeBuiltIn(name: BuiltInDetectorName) {
  switch (name) {
    case "jwt":
      return makeRegexDetector({
        id: "builtin:jwt",
        reason: name,
        pattern:
          /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?![A-Za-z0-9_-])/g,
      });
    case "phone":
      return makeRegexDetector({
        id: "builtin:phone",
        reason: name,
        pattern: /(?<![\w+])\+[1-9][0-9]{7,14}(?!\w)/g,
      });
    case "payment_card":
      return validatedDetector(
        name,
        /(?<![\w+]|[0-9][ -])[0-9](?:[ -]?[0-9]){12,18}(?!\w|[ -][0-9])/g,
        validCard,
      );
    case "ip_address":
      return validatedDetector(
        name,
        /(?<![\w.])[0-9]{1,3}(?:\.[0-9]{1,3}){3}(?!\w|\.\d)/g,
        (value) =>
          value
            .split(".")
            .every(
              (part) => Number(part) <= 255 && String(Number(part)) === part,
            ),
      );
    case "email":
      return makeEmailDetector();
    case "bearer_token":
      return makeRegexDetector({
        id: "builtin:bearer_token",
        reason: "bearer_token",
        pattern: BEARER_PATTERN,
        toDetection(match) {
          const token = match[1];
          if (!token) {
            return undefined;
          }

          const tokenStart = match.index + match[0].lastIndexOf(token);
          return {
            reason: "bearer_token",
            start: tokenStart,
            end: tokenStart + token.length,
          };
        },
      });
    case "api_key":
      return makeRegexDetector({
        id: "builtin:api_key",
        reason: "api_key",
        pattern: API_KEY_PATTERN,
      });
    case "url":
      return makeRegexDetector({
        id: "builtin:url",
        reason: "url",
        pattern: URL_PATTERN,
      });
    default:
      throw new TypeError("Unknown built-in detector name.");
  }
}

// Only these private instances can use the synchronous path. Caller-supplied
// detectors (even ones with identical ids) always use the full control path.
const builtIns = new Map(
  ALL_BUILT_INS.map((name) => {
    const detector = makeBuiltIn(name);
    Object.freeze(detector.reasons);
    return [name, Object.freeze(detector)] as const;
  }),
);
const syncMatchers = new Map<Detector, (input: string) => Detection[]>();
for (const detector of builtIns.values())
  syncMatchers.set(detector, detector.detect);

export function builtInMatcher(detector: Detector) {
  return syncMatchers.get(detector);
}

export function plannedBuiltIn(name: BuiltInDetectorName): Detector {
  const detector = builtIns.get(name);
  if (!detector) throw new TypeError("Unknown built-in detector name.");
  return detector;
}

export function createRegexDetector(options: RegexDetectorOptions): Detector {
  return makeRegexDetector(options);
}

function makeRegexDetector(options: RegexDetectorOptions) {
  return {
    id: options.id,
    reasons: [options.reason],
    detect(input: string) {
      const matches: Detection[] = [];
      // A fresh cursor also isolates reentrant custom toDetection calls.
      const pattern =
        options.pattern.global && !options.pattern.sticky
          ? new RegExp(options.pattern)
          : toGlobalPattern(options.pattern);

      for (
        let match = pattern.exec(input);
        match;
        match = pattern.exec(input)
      ) {
        if (match[0].length === 0) {
          // A Unicode scan resumes at the start of a surrogate pair if
          // lastIndex points between its two code units.
          const point = input.codePointAt(pattern.lastIndex);
          pattern.lastIndex +=
            (pattern.unicode || pattern.unicodeSets) &&
            point !== undefined &&
            point > 0xffff
              ? 2
              : 1;
          continue;
        }

        const detection = options.toDetection
          ? options.toDetection(match)
          : {
              reason: options.reason,
              start: match.index,
              end: match.index + match[0].length,
            };

        if (detection) {
          matches.push(detection);
        }
      }

      return matches;
    },
  };
}

function toGlobalPattern(pattern: RegExp): RegExp {
  const flags = new Set(pattern.flags);
  flags.delete("y");
  flags.add("g");
  return new RegExp(pattern.source, [...flags].join(""));
}
