# Package operations

| Responsibility | Owner and evidence |
| --- | --- |
| Review and validation | Maintainers run [CI](ci.md) and review [performance evidence](../engineering/03-performance-budget.md). |
| Distribution | Maintainers [stage, approve and verify](release.md) a versioned npm package. |
| Regressions | Maintainers document affected versions and provide [incident and recovery guidance](incident-response.md). |
| Runtime | Applications own authentication, tenant authorization, transport, cancellation, sampling, export and storage. |

Pass explicit options to the redactor. No provider credentials or exporter
configuration are required. Keep synthetic fixtures and migration records
in version control. See [fixture safety](../security/fixture-safety-policy.md)
and [security reporting](../../SECURITY.md).

Use [aggregate metadata](../backend/06-logging-and-observability.md) to
monitor redaction failures, reason counts and latency. Detector misses and
provider shape changes still require review. Consumers own service targets,
retention, backups, recovery and removal of previously exported telemetry.
A package rollback cannot undo an export.
