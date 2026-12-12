# Remove Hosted API and DB Placeholders

Status: Accepted

## Context

Root-level `api/` and `db/` directories made the repository look like a hosted
service even though the product boundary is a library and SDK middleware.

## Decision

The original decision moved backend placeholders into a separate non-goals
folder and excluded them from product contracts.

## Consequences

- Repository shape now matches the library/SDK identity more clearly.
- Future hosted API or database work needs a new ADR.
- `ssealed doctor` will continue to report scaffold drift after intentional
  customization.

## Follow-up after 1.10.0

The parked OpenAPI examples, DBML and empty migration and seed guides were
removed during documentation cleanup. Their history remains in Git. The
[product contract](../product/02-spec.md) records the same exclusions.
Introducing a hosted surface still requires a new decision.
