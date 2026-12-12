export type {
  RedactionMetadataSpan,
  OtelAttributeValue,
  OtelGenAIAttributeMap,
  OtelGenAIMetadata,
  OtelGenAIMetadataMapper,
  OtelGenAIMetadataOptions,
  OtelGenAITokenUsage,
} from "./types.js";

export { mapRedactionReportToGenAIMetadata } from "./genai-metadata.js";
export { applyRedactionMetadata } from "./apply-redaction-metadata.js";
