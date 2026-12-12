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

const DEFAULT_BUILT_INS: readonly BuiltInDetectorName[] = [
  "email",
  "bearer_token",
  "api_key",
  "url",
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

export function createBuiltInDetectors(
  names: readonly BuiltInDetectorName[] = DEFAULT_BUILT_INS,
): Detector[] {
  return names.map((name) => {
    switch (name) {
      case "email":
        return makeEmailDetector();
      case "bearer_token":
        return createRegexDetector({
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
        return createRegexDetector({
          id: "builtin:api_key",
          reason: "api_key",
          pattern: API_KEY_PATTERN,
        });
      case "url":
        return createRegexDetector({
          id: "builtin:url",
          reason: "url",
          pattern: URL_PATTERN,
        });
      default:
        throw new TypeError("Unknown built-in detector name.");
    }
  });
}

export function createRegexDetector(options: RegexDetectorOptions): Detector {
  return {
    id: options.id,
    reasons: [options.reason],
    detect(input) {
      const matches: Detection[] = [];
      const pattern = toGlobalPattern(options.pattern);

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
