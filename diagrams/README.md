# Runtime and release diagrams

- [System context](system-context.mmd) shows which components the application owns.
- [Redaction](core-runtime-flow.mmd) separates application data from span attributes.
- [SDK call](request-lifecycle.mmd) shows the success and exception paths of `run`.
- [Release](release-flow.mmd) covers staging, human approval and public verification.
- [Rollback](rollback-flow.mmd) shows how to respond to a regression.

For streaming lifecycles and shared budgets see [Architecture](../ARCHITECTURE.md).
The Mermaid sources describe in-process operations and release steps.
