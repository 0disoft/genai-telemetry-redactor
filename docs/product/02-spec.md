# Product contract

GenAI Telemetry Redactor runs inside a Node.js application. It inspects
LLM exchanges before the application records telemetry. A caller can
use the redaction core without a provider, or choose an adapter and
receive both a redacted copy and metadata for a trace.

## Inputs and outputs

| Input | Contract | Result |
| --- | --- | --- |
| Text, JSON-like data or tool arguments | [Core](../library/public-api.md#implemented-core-surface) | A redaction result with counts and warnings. An omitted tool root has no value. |
| Chat Completions or projected Responses | [OpenAI shapes](../adapters/openai-compatible-shape.md) | A validated projection with policy applied to content and serialized tool arguments |
| Anthropic Messages | [Messages shapes](../adapters/anthropic-messages-shape.md) | A projection of supported blocks. Explicit extended-block omission can remove entire blocks. |
| Decoded provider events | [SDK streams](../sdk/public-api.md#provider-streams) | Metadata only by default. Atomic or progressive modes can deliver redacted parts to application code. |
| Redaction report and explicit metadata | [OpenTelemetry mapping](../otel/genai-mapping-policy.md) | Validated attributes with content capture disabled |

## Data ownership

The caller controls requests, credentials, retries, timeouts, authorization,
storage and export. The SDK keeps the original response from `run` separate
from the redaction result. Never log that pair. Redacted projections can
lose protocol fields and are unsuitable for replay.

The default detectors cover email, HTTP authorization tokens, API-key-like
strings and URLs. [Profiles](../library/detector-contract.md) let applications
choose detectors, add trusted functions and apply structural rules. A match
produces a category marker by default. Review custom replacements and
metadata labels for private data. No detector set guarantees complete
PII discovery, DLP coverage or compliance.

## Failure and export

On redaction failure, withhold the failed payload and inspect the
[error code](../security/redaction-failure-policy.md). Progressive consumers
must handle late errors because earlier parts cannot be recalled. Choose
atomic mode when the entire input must validate before delivery.

Only metadata belongs on spans. SDK content delivery never enables content
capture in the mapper or span writer. The library has no hosted API,
database, prompt store, model gateway, provider account or exporter.

## Compatibility

Provider support covers only the documented shapes. Changes to detector
defaults, projections, replacement tokens and mapped attributes require
fixture evidence and [migration guidance](../library/migration-guide.md).
