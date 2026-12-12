import { validated } from "./attributes.js";
import type { RedactionMetadataSpan, OtelGenAIMetadata } from "./types.js";

// Validate the complete snapshot before touching the span. Metadata can be
// modified after mapping, including in caller-owned report callbacks.
export function applyRedactionMetadata(
  span: RedactionMetadataSpan,
  metadata: OtelGenAIMetadata,
): boolean {
  try {
    const input = Object.getOwnPropertyDescriptor(
      metadata,
      "attributes",
    )?.value;
    if (!input || typeof input !== "object" || Array.isArray(input))
      return false;
    const attributes: Record<string, string | number | boolean | string[]> = {};
    for (const key of Reflect.ownKeys(input)) {
      if (typeof key !== "string") return false;
      const value = validated(
        key,
        Object.getOwnPropertyDescriptor(input, key)?.value,
      );
      if (value === undefined) return false;
      attributes[key] = value;
    }
    if (attributes["genai_redactor.content_capture.enabled"] !== false)
      return false;
    span.setAttributes(attributes);
    return true;
  } catch {
    return false;
  }
}
