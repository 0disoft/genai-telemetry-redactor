# Responses streams

Accepted for 1.7.0. Extends ADR 0018, 0020 and 0021.

## Decision

Allow opt-in Responses content under the [projected event contract](../adapters/openai-compatible-shape.md#responses-event-streams).
The normalized part reference has one text slot per index. Restrict messages
to one text block and use the output index as the existing part identity.
Release independent parts at item closure. Require matching terminal output
and source exhaustion for whole-operation success.

## Consequences

Maintain a private SHA-256 digest over UTF-16LE deltas and verify repeated
snapshots against it. This adds linear work for repeated content and
bounded state per item. Closed progressive items release buffered content.
Digests stay local and have no authentication role. Only validated parts
enter detector processing. The default remains metadata-only.
