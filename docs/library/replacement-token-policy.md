# Replacement Token Policy

Status: Product-shaping

## Contract

Replacement tokens preserve category and debugging value without preserving the
original sensitive value.

## Default Shape

Use category-only tokens such as:

- `[REDACTED:email]`
- `[REDACTED:api_key]`
- `[REDACTED:bearer_token]`
- `[REDACTED:url]`
- `[REDACTED:custom:<reason>]`

Custom reason labels are normalized to safe category labels before replacement.
If a caller bypasses type checks and passes an unsafe custom reason directly to
the default replacement policy, the default token falls back to `[REDACTED:custom]`
instead of echoing the unsafe reason.

Optional detector tokens use the same category format for `jwt`, `phone`,
`payment_card` and `ip_address`. Structural decisions use fixed
`[REDACTED:field]` and `[REDACTED:omitted]` markers independent of the
text replacement callback. Neither includes keys or paths.

## Forbidden Defaults

- Original value length.
- Prefix or suffix.
- Hashes or stable fingerprints.
- Provider credential fragments.
- Customer identifiers or business-domain paths.
- Detector reason strings derived from matched text.

## Review Blockers

- Replacement output can be used to reconstruct or correlate the original value.
- Token format changes lack migration notes.
- Examples use realistic secrets to demonstrate replacement.
