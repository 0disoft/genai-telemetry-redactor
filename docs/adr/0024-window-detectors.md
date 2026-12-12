# 0024. A single fixed-width predicate per incremental stream

Status: Accepted for 1.10

## Decision

Use a separate synchronous interface for trusted custom detectors whose
entire decision depends on exactly W Unicode code points. No batch detector,
profile, regex introspection, arbitrary replacement, provider parser or
built-in detector is implicitly composed. A boolean result masks exactly
that window. A validated custom reason identifies each match. The detector
ID identifies failures. There is no implicit priority between detectors.

Before emitting a code point, test its full forward window. All windows
starting earlier have already been tested. Track how many leading points
remain covered and suppress them even at close. Overlaps produce a token
per hit, with the union of their input ranges suppressed. Incomplete suffixes
cannot start a new match at EOF. A dangling surrogate at EOF is invalid.

## Lifecycle and bounds

A new factory call resets state. Independent streams may interleave. A
stream accepts synchronous pushes followed by one close. An aborted signal
is checked at operation entry and after each predicate. Reentry, cancellation,
malformed input, overflow and predicate failure permanently invalidate the
stream and discard the current batch. Earlier released prefixes cannot
be revoked. A completed stream rejects later pushes and repeated closes.

W is 1 through 128. Retain at most W minus one complete code points plus
one pending high surrogate (255 UTF-16 units). Each push accepts at most
4096 units and evaluates at most 4096 windows. Both total input and total
output are capped separately at one million units. Close does no predicate
work and flushes at most 254 units. The predicate must be pure, synchronous,
bounded and non-retaining. Library limits cannot preempt arbitrary user
code or constrain its private allocations.

Use buffered final flush for unbounded context, multiple detectors,
variable widths, async hooks, profiles or atomic delivery. A window-only
stream cannot substitute for the default detector set. Existing rolling,
SDK and buffered contracts are unchanged.
