export const PINNED_OTEL_GENAI_SEMCONV = {
  repository: "https://github.com/open-telemetry/semantic-conventions-genai",
  commit: "203e363943bd35b0f1d32cc9ba8bc17bb64b181d",
  status: "development",
  mappedAttributes: {
    "gen_ai.operation.name": "string",
    "gen_ai.provider.name": "string",
    "gen_ai.request.model": "string",
    "gen_ai.response.model": "string",
    "gen_ai.usage.input_tokens": "int",
    "gen_ai.usage.output_tokens": "int",
  },
} as const;
