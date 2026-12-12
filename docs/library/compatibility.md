# Library and SDK compatibility

The supported consumer runtime is Node.js `>=22.14.0` using ESM.
The package includes TypeScript declarations. Browser and edge runtimes
have no compatibility guarantee. Provider support covers documented
payloads and events. Adapter tests must cover unsupported shapes and
failure paths as well as successful calls.

## Automated consumer matrix

| Check | Installed artifact | Evidence |
| --- | --- | --- |
| `pnpm run contract` | Current packed source | Root and subpath imports, declarations and runtime behavior |
| `pnpm run compatibility` | Pinned npm baseline and current tarball | TypeScript and ESM consumer checks plus current stream digest |
| `pnpm run compatibility --previous-tarball <trusted.tgz>` | Also a local 1.2.0 through 1.9.0 release | Previous 1.x consumer and corresponding stream digest |
| Release rerun after npm approval | Baseline and exact published version | Public installation and current stream digest before GitHub release |

`scripts/compatibility-baseline.json` pins **0.5.2**. The job label
`n-1 consumer` refers to this fixed compatibility anchor. Testing the
immediately preceding 1.x tarball requires the separate option above.
Change the anchor only after reviewing the consumer fixture and migration
baseline. Never resolve it from a moving registry tag.

The compatibility workflow exercises Node.js 22.14.0 and the latest 22.x
patch. The release workflow uses Node.js 24.x. Bun runs the validation
scripts and Node.js runs the consumer. Review the [migration guide](migration-guide.md)
for changed defaults, output types and supported provider shapes.
