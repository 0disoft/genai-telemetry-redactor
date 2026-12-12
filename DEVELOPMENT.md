# Development

Status: Active

## Development Contract

Development follows the documented TypeScript library and SDK contracts. Node.js
`>=22.14.0` is the consumer runtime, pnpm `12.29.0` owns the workspace, and Bun is
used only by bounded cross-platform validation scripts where documented. The OTel
mapper remains SDK-free and pins its upstream semantic-convention provenance.

## Development toolchain migration

Install pnpm 12.29.0 and Bun 1.4.5, then run `pnpm install --frozen-lockfile`.
Use the platform packages for TypeScript 7 and pnpm 12. Keep optional dependencies
enabled. The API inventory uses the TypeScript 7 snapshot and AST interfaces.
Run `pnpm run check` after compiler updates to verify the inventory and Vitest 5
suite. Node 26 typings are development-only. CI still exercises Node 22.14.0.
To roll back, revert the toolchain commit as a unit, restore pnpm 11.28.6 and
Bun 1.4.3, then reinstall from the restored lockfile.

## Before Changing Code

- Confirm the relevant product, library, SDK, security, and ADR source of truth.
- Keep public behavior aligned with docs.
- Add or update fixture coverage for detector, policy, mapping, and failure
  behavior.
- Use only synthetic examples that cannot be mistaken for real secrets or
  customer data.

## Validation

Stable validation names are defined in VALIDATION.md. `check` covers formatting,
types, tests, package contracts, migration alignment, coarse performance budgets,
and docs safety. Networked compatibility and OTel drift checks remain explicit
separate validations.

## Review Blockers

- Raw content is logged before redaction.
- Redaction failure exports content-bearing fields.
- The mapper or span writer accepts raw or redacted content.
- Provider shape support is added without tests.
- Placeholder API or DB files become de facto product contracts.
