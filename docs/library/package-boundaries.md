# Package boundaries

One pnpm workspace produces one npm package, `genai-telemetry-redactor`.
The root re-exports the named exports of five private workspace packages.
Use their documented subpaths for narrower imports.

| Subpath | Responsibility |
| --- | --- |
| `/core` | Detector selection, traversal, profiles, policy evaluation, replacement tokens, budgets, reports and raw text streams |
| `/openai-compatible` | Chat and Responses projection checks and lossless tool argument edits |
| `/anthropic-messages` | Messages shape checks, ordinary tool blocks and opt-in extended-block omission |
| `/otel` | Pure report mapping and validated writes to a caller-provided span |
| `/sdk` | Adapter selection, shared call budgets, callbacks, provider event parsing and stream consumers |

Keep detector logic in core. The SDK composes core, provider adapters and the
mapper. Raw provider payloads never enter the mapper. No package should
import provider clients, exporters or persistence code to perform redaction.
Callers own provider credentials, retries, routing and cancellation.

Review [artifact checks](package-surface.md) before changing an entry point.
Independent publishing needs a new architecture decision.
