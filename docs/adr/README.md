# Architecture decisions

Read the original decisions in context. Later decisions refine earlier ones.
For current behavior start with the [product contract](../product/02-spec.md),
[library API](../library/public-api.md) and [SDK API](../sdk/public-api.md).

- [0001 · Initial Architecture Boundaries](0001-initial-architecture-boundaries.md)
- [0002 · Contract Source of Truth](0002-contract-source-of-truth.md)
- [0003 · Single Repository Package Boundaries](0003-single-repository-package-boundaries.md)
- [0004 · Runtime and Module Format](0004-runtime-and-module-format.md)
- [0005 · Fail-Closed Content Export](0005-fail-closed-content-export.md)
- [0006 · Detector Contract and Index Semantics](0006-detector-contract-and-index-semantics.md)
- [0007 · Replacement Token Policy](0007-replacement-token-policy.md)
- [0008 · Streaming Content Policy](0008-streaming-content-policy.md)
- [0009 · OpenTelemetry GenAI Mapping Version Policy](0009-opentelemetry-genai-mapping-version-policy.md)
- [0010 · License and Dependency Policy](0010-license-and-dependency-policy.md)
- [0011 · Public Release and npm Provenance](0011-public-release-and-npm-provenance.md)
- [0012 · Remove Hosted API and DB Placeholders](0012-remove-hosted-api-and-db-placeholders.md)
- [0013 · Detector Timing Breakdown Policy](0013-detector-timing-breakdown-policy.md)
- [0014 · Buffered Stream Redaction Policy](0014-buffered-stream-redaction-policy.md)
- [0015 · Redaction Profile Composition Policy](0015-redaction-profile-composition-policy.md)
- [0016 · Anthropic Messages Adapter Boundary](0016-anthropic-messages-adapter-boundary.md)
- [0017 · Built-in Whitespace-Boundary Streaming Policy](0017-built-in-whitespace-boundary-streaming-policy.md)
- [0018 · Provider event streams](0018-provider-streams.md)
- [0019 · Versioned projections and part delivery](0019-versioned-projections.md)
- [0020 · Independent provider parts](0020-independent-provider-parts.md)
- [0021 · Incremental tool arguments](0021-incremental-tool-arguments.md)
- [0022 · Responses streams](0022-responses-streams.md)
- [0023 · Keep OpenTelemetry metadata-only](0023-metadata-only-otel.md)
- [0024 · A single fixed-width predicate per incremental stream](0024-window-detectors.md)

Use the [decision template](0000-template.md) to record a new boundary,
the affected contracts, compatibility impact and validation evidence.
Keep historical context and link superseding decisions.
