# Documentation

Start with the [product contract](product/02-spec.md) for what the package
handles and the [quick start](../README.md#quick-start) for a runnable example.

## Integrate

| Goal | Read |
| --- | --- |
| Choose a function or import path | [Library API](library/public-api.md) · [Package boundaries](library/package-boundaries.md) |
| Wrap a call or process provider events | [SDK API](sdk/public-api.md) · [Executable examples](sdk/examples-and-samples.md) |
| Project provider objects | [Chat and Responses](adapters/openai-compatible-shape.md) · [Anthropic Messages](adapters/anthropic-messages-shape.md) |
| Attach metadata to a span | [Logging boundary](backend/06-logging-and-observability.md) · [OpenTelemetry attributes](otel/genai-mapping-policy.md) |
| Handle failure or cancellation | [Failure policy](security/redaction-failure-policy.md) · [Streaming risks](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/testing/streaming-risk.md) |
| Upgrade an existing integration | [Migration guide](library/migration-guide.md) · [Compatibility](library/compatibility.md) |

## Configure and evaluate a policy

- [Detectors](library/detector-contract.md), [regex safety](security/custom-regex-redos-guidance.md)
  and [replacement tokens](library/replacement-token-policy.md)
- [Field rules and scopes](library/public-api.md#structural-policies-in-100),
  [limits](library/traversal-and-limits.md) and [policy schema](library/redaction-policy.schema.json)
- [Policy evaluation](library/public-api.md#policy-tools-in-19),
  [detector corpus](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/testing/detector-corpus.md) and [fixture safety](security/fixture-safety-policy.md)

## Maintain the package

Repository-only guides open on GitHub. The library and SDK contracts above
are also included in the npm package.

- [Architecture](https://github.com/0disoft/genai-telemetry-redactor/blob/main/ARCHITECTURE.md) · [Diagrams](https://github.com/0disoft/genai-telemetry-redactor/blob/main/diagrams/README.md) · [Decisions](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/adr/README.md)
- [Engineering invariants](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/engineering/00-project-invariants.md) · [Testing](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/engineering/05-testing-standard.md) · [Data integrity](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/engineering/09-data-integrity.md)
- [Dependencies](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/engineering/06-dependency-and-change-policy.md) · [Failure handling](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/engineering/07-operability-and-failure-standard.md)
- [Risks](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/product/03-risk-register.md) · [Security baseline](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/engineering/04-security-baseline.md) · [Report a security issue](../SECURITY.md)
- [Contributing](https://github.com/0disoft/genai-telemetry-redactor/blob/main/CONTRIBUTING.md) · [Validation](https://github.com/0disoft/genai-telemetry-redactor/blob/main/VALIDATION.md) · [Performance budgets](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/engineering/03-performance-budget.md)
- [Package contents](library/package-surface.md) · [Versioning](library/semver.md) · [Operations](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/ops/00-operational-contract.md) · [Release](https://github.com/0disoft/genai-telemetry-redactor/blob/main/docs/ops/release.md)
