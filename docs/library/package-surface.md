# Published package

The root manifest declares compiled ESM entry points and corresponding
type declarations. Use the [public export inventory](public-api.md) to
choose an import path. Files outside those entry points are internal.
See [module ownership](package-boundaries.md) and [compatibility](compatibility.md).

## Implemented Surface Guard

- `scripts/check-package-surface.ts` verifies that each internal workspace package
  has a matching root `package.json` subpath export.
- The guard verifies root barrel exports in `src/index.ts` for each internal
  package.
- The guard verifies internal workspace packages stay private, ESM-only, and named
  with the `@genai-telemetry-redactor/<package>-internal` convention.
- `scripts/check-package-artifact.ts` runs `npm pack --dry-run --json` and verifies
  required entrypoint files are present while scaffold, test, script, and generated
  non-goal paths stay out of the package artifact.
- `scripts/check-package-consumer.ts` packs the package, installs the tarball into a
  temporary ESM consumer project, then verifies public root and subpath exports with
  runtime imports and TypeScript declaration resolution.
- `scripts/check-package-compatibility.ts` applies that same fixture to the
  pinned npm baseline and current tarball. Release publishing reruns it against
  the exact newly published registry version.
- `scripts/check-public-api-docs.ts` compares the documented public export
  inventory with actual package `index.ts` named exports.
- `tsconfig.build.json` emits package JavaScript and declarations under ignored
  `dist/`.
- The root `package.json` `files` allowlist is the artifact boundary. It includes
  compiled `dist` entrypoints, internal package manifests, license/security/readme
  files, executable examples and selected consumer documentation.
- The `contract` runner executes the live-looking secret guard, package surface
  guard, public API documentation guard, dry-run artifact guard, and packed
  consumer import guard. The separate `compatibility` runner owns registry-backed
  baseline verification. The contract also runs the TypeScript examples.

## Review Blockers

- Public exports change without semver and migration notes.
- Compatibility claims lack runtime or consumer evidence.
- Package artifacts drift from documented public API.
- Package files include fixtures with real-looking secrets that could be mistaken for
  live credentials.
