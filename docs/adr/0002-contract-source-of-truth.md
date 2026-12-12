# Contract Source of Truth

Status: Accepted

## Context

The scaffold originally contained backend-shaped placeholder files because the
repository was initialized with backend scope. See [ADR 0012](0012-remove-hosted-api-and-db-placeholders.md) for their retirement. The actual product boundary is a
library plus SDK middleware for GenAI telemetry redaction.

## Decision

Review implementation, tests and documentation together. Contract priority is

1. `docs/product/02-spec.md` for product scope, non-goals and supported behavior.
2. `docs/library/public-api.md` for library-level public API.
3. `docs/sdk/public-api.md` for SDK middleware and wrapper behavior.
4. `docs/backend/06-logging-and-observability.md` for telemetry safety and
   OpenTelemetry GenAI mapping boundaries.
5. `docs/engineering/04-security-baseline.md` for secret-handling and
   redaction safety requirements.
6. `docs/adr/*.md` for durable architecture decisions.
7. `VALIDATION.md` for stable validation names.

Parked OpenAPI, DBML, migration, and backend API documents are not product
contracts unless a future ADR explicitly expands the repository into a service.

## Drift Rules

- Detector behavior changes require fixture evidence and migration notes when
  defaults change.
- SDK examples must use fake values only and remain aligned with public API
  docs.
- OpenTelemetry GenAI mapping changes must name the convention version or state
  why the version remains undecided.
- [ADR 0023](0023-metadata-only-otel.md) keeps the OTel mapper and writer metadata-only.

## Review Blockers

- A change treats an archived API or database placeholder as a live contract.
- A change makes examples look like live credentials, private URLs, or customer
  content.
- A change adds a new public contract without naming validation evidence.
