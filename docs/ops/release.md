# Release checklist

Use the [publishing policy](../release/npm-publishing.md) and
[tag workflow](../../.github/workflows/release.yml) together.

1. Review [versioning](../library/semver.md), migration notes, synthetic
   detector fixtures, package contents, license and security guidance.
   Confirm the mapper still emits metadata only.
2. Run `pnpm run check`, `pnpm run smoke`, `pnpm run release-readiness`
   and `pnpm run compatibility`. Record any skipped checks and risks.
   Resolve release blockers before staging.
3. Push the matching `v<version>` tag on a commit reachable from `main`.
   For an unpublished version, the workflow stages the package with provenance.
   A green staging run alone does not establish publication.
4. Review the stage and approve with npm 2FA. Confirm the exact version is
   visible with `npm view genai-telemetry-redactor@<version> version` before
   rerunning the tag workflow. Never rerun while approval is pending.
5. Confirm public consumer verification and the GitHub release for the same
   tag. If verification fails, inspect registry visibility and installation
   errors before retrying. Follow the [incident guide](incident-response.md)
   for unsafe behavior.

## Release evidence

For an example, see [v1.10.0](https://github.com/0disoft/genai-telemetry-redactor/releases/tag/v1.10.0)
and its [two workflow attempts](https://github.com/0disoft/genai-telemetry-redactor/actions/runs/48997753590).
Retrieve version-specific integrity with `npm view genai-telemetry-redactor@<version> dist.integrity`.
The [archived 0.2.x records](https://github.com/0disoft/genai-telemetry-redactor/blob/e432fcf3b50546665ae44b3dd5f9d2eccc6c0dcc/docs/ops/release.md#published-release-evidence)
retain the original checksums and workflow IDs.
