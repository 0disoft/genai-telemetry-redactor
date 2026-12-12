# Incremental tool arguments

Accepted for 1.2.0. Extends ADR 0020.

## Decision

Offer incremental parsing on independent progressive streams. The parser
keeps source offsets and one private decoded tree per open tool. It
reserves nodes against the shared budget while parsing. Core traversal
charges the nodes once at completion and can update this private tree
in place. Caller-owned trees continue to use the cloning path.

Hold callbacks and edits until validation of the complete tool. Use
source ranges to remove adjacent fields and preserve untouched lexemes.
Keep the buffered parser as the default and as a comparison for parity.

## Consequences

Work can move off the final provider event. Parsing state can increase
memory while multiple tools are open. Bound active parts and queued
redacted code units separately from retained input. Release closed
payloads while retaining numeric IDs to reject reopening. The collector
continues to buffer all delivered parts. No mode guarantees a heap limit.
