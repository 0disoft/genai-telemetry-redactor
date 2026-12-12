# Independent provider parts

Status: Accepted for 1.1.0. Extends ADR 0019.

> Since 1.5, eligible profiles can opt into Chat prefix delivery.
> See [profile rolling](../sdk/public-api.md#profile-rolling-in-15) for
> the eligibility checks and fallback behavior.

## Decision

Keep the 1.0 defaults. Independent delivery requires explicit progressive
mode and progressiveParts. A provider event is the smallest validation
boundary. The parser associates fragments with stable numeric part
references and signals explicit completion. The SDK processes all pending
changes before publishing deltas from that event.

Only default Chat text may release prefixes. Each choice has its own
whitespace boundary state. Tool JSON, policy-dependent text and Anthropic
blocks wait for their provider completion boundary. Closed parts cannot
be reopened. Their content is released independently of the final report.

## Consequences

A later failure can follow earlier deliveries. Use atomic mode for
all-or-nothing validation. The collector holds output until completion.
Never reset the operation deadline or cumulative limits at a part boundary.
Switch back to atomic delivery for new operations when rolling back.
