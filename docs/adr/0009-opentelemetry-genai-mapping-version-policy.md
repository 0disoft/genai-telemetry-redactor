# OpenTelemetry GenAI Mapping Version Policy

Status: Accepted

## Context

OpenTelemetry GenAI semantic conventions can change. Mapping drift can silently
break dashboards or leak fields if raw and safe metadata boundaries are not
explicit.

## Decision

The mapper records the upstream OpenTelemetry GenAI semantic-convention source
as Development, not stable. The default mapper label is
`opentelemetry-semconv-genai-203e363943bd`, the status is `development`, and the
source URL pins commit `203e363943bd35b0f1d32cc9ba8bc17bb64b181d` in
`open-telemetry/semantic-conventions-genai`.

This label is a mapping provenance marker, not a compatibility promise that the
upstream convention is stable. Callers may pass a safe local display-label
override through the mapper options; the emitted source still identifies the
upstream snapshot implemented by this package.

Library-specific redaction, warning, content-capture, and mapper metadata stay
under `genai_redactor.*`. Official `gen_ai.*` attributes are used only for safe
metadata fields covered by the upstream GenAI convention.

The pinned snapshot defines input and output token counts as integers and does
not define `gen_ai.usage.total_tokens`. Invalid token counts are dropped, while a
valid caller-provided total remains available under
`genai_redactor.usage.total_tokens`.

A weekly GitHub Actions check compares the pin with upstream `main`. Drift is an
advisory review signal: the workflow creates, refreshes, or reopens a single
issue and closes it after the pin catches up. It also records the status and
compared commits in the job summary. It does not update source, create a pull
request, or claim that every upstream commit requires a mapper release.

The `150760c6252a` review covered the three upstream commits after
`c26a2c21d1ee`. The range changed only dependency manifests and lockfiles under
reference scenarios. Semantic-convention definitions and the mapper's six
official attribute names and value types did not change, so this adoption
updates provenance without adding or removing mapper output.

The [203e363943bd review](https://github.com/open-telemetry/semantic-conventions-genai/compare/150760c6252a4bb63c49c9915bad11997d316a15...203e363943bd35b0f1d32cc9ba8bc17bb64b181d)
retains all six keys, their types and Development status. The provider and
operation vocabularies changed, the request model example changed form,
and token descriptions now clarify aggregation across modalities. The
response model definition is unchanged. Keep caller labels verbatim and
do not infer totals from potentially overlapping breakdowns.

## Consequences

- Mapping output remains inspectable when upstream GenAI semantic conventions
  change.
- Changes to the default convention label, exported official attributes, or
  `genai_redactor.*` metadata are release-noted compatibility changes.
- The mapper must continue rejecting raw provider payloads, span writer objects,
  prompts, completions, tool arguments, credentials, and private identifiers.

## Review Blockers

- Mapper APIs accept raw provider payloads.
- Mapping docs omit version assumptions.
- A mapping change lacks migration notes.
