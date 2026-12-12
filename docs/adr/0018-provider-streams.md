# Provider event streams

Status: Accepted for the opt-in SDK subset in 0.11.0

## Decision

ADR 0008 remains the default. Extend ADR 0017 only for Chat choice zero
with assistant text, no tools and the four default detectors. The SDK
validates a whole event before passing text to the core rolling helper.
Each released prefix must end at its reviewed whitespace boundary. Later
errors cannot revoke it. Callers needing atomic delivery use buffered mode.

Buffered mode owns one bounded operation across Chat choices or Anthropic
blocks. Route fragments by numeric indexes. Require explicit provider
completion and input exhaustion before applying the output policy and
lossless tool JSON parser. Return only normalized parts, without provider
envelopes, names, IDs or usage. Reject incomplete or unknown content.
Responses streams stay metadata-only. Never treat individual provider
deltas as standalone detector inputs.

## Consequences

The pull-based SDK does not prefetch while a consumer handles a delta.
It closes the source on early return or failure and interrupts pending
reads on abort or deadline. A non-cooperative source can still hold
resources. The caller owns network cancellation. Only a completed pull
to the terminal event guarantees a final report. Tests in
`packages/sdk/test/stream.test.ts` and the provider_stream_128 performance
case cover the supported contract. See [stream risks](../testing/streaming-risk.md).
