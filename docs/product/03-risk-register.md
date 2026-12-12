# Risk register

Review these risks against the [product contract](02-spec.md) and
[threat model](../engineering/08-threat-model.md) when extending a provider,
detector or export path.

## Product Risks

- False negatives leak sensitive prompt, completion, tool argument, token, URL, or
  customer data into telemetry.
- False positives remove too much content and make operational debugging less useful.
- Streaming chunks split secrets across boundaries that single-message detectors miss.
- Progressive consumers can act on prior output before a late stream error.
- A caller can accidentally replay a projection missing required protocol data.
- Provider payload shapes drift and bypass adapter coverage.
- Redaction summaries reveal too much context about the original value.
- Documentation overstates privacy, compliance, or DLP guarantees.
- Examples or fixtures accidentally include real secrets or private identifiers.

## Review Blockers

- Detector changes lack positive and negative corpus coverage.
- Streaming or nested tool-call handling lacks fixtures.
- Logging, telemetry, examples, or tests include raw sensitive values.
- A release note claims safety beyond the tested detector and adapter surface.
