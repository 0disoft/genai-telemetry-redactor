# Security Policy

## Scope

This policy covers the published `genai-telemetry-redactor` package,
its SDK, supported provider projections and OpenTelemetry metadata.
The consuming application controls provider access, telemetry export
and retention. Report the package version, runtime, adapter and affected
operation using only synthetic data.

## Reporting

Do not include raw prompts, completions, tool arguments, provider credentials,
API keys, bearer tokens, private URLs, customer identifiers, or production
telemetry exports in public issues or pull requests.

Until a private security contact is published, open a minimal public issue that
describes the affected behavior using synthetic examples only and asks for a
private reporting channel.

## Fixture Policy

Security reproductions must use synthetic data. Public fixtures, examples,
snapshots, and documentation must not contain live-looking secrets or copied
customer content.

## Non-Guarantee

This project can reduce telemetry leakage risk, but it cannot guarantee complete
PII discovery, DLP coverage, or legal compliance.
