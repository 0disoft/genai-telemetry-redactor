# Incident Response

Status: Active

## Package Incidents

Treat these as package incidents:

- Raw content is emitted by default.
- Redaction failure does not fail closed.
- A detector false negative affects a documented supported pattern.
- A fixture, example, or release artifact includes live-looking sensitive data.

## First Response

- Do not copy raw sensitive content into issues, logs, or postmortems.
- Reproduce with synthetic equivalent data.
- Identify affected package versions and documented provider shapes.
- Add a regression fixture before or with the fix.

## Validation

- Required validation names: test, docs, check.
- Release blocker status: unresolved raw-content export defects block release.
- Remaining operational risk: consumers own provider, telemetry backend, and
  retention incident handling.

## Containment and rollback

Stop promoting the affected version. Tell consumers which provider shapes,
defaults or outputs changed. Disable affected content delivery, drain or
cancel active streams and pin a known compatible version if one is available.
Revert policy changes together with the consuming code. Verify the older
version still supports the policy and detector set before resuming.

Prefer a forward fix when a downgrade would reintroduce a known detector
miss. Publish synthetic regression coverage, migration notes and a
[verified release](release.md). Applications must separately investigate
and remove any affected telemetry under their own retention policy.
