# Performance Budget

Status: Active

## Contract

Performance matters because redaction sits in the hot path of LLM requests and
telemetry export. Security still wins over speed: unsafe fast paths are not
acceptable.

## Budget Areas

- Detector latency per prompt, completion, and tool argument payload.
- Payload size after redaction and metadata mapping.
- Memory overhead for nested tool arguments.
- Retained stream buffers, concurrent parts and pending output.
- Package size and dependency footprint for SDK consumers.

## Current Thresholds

`pnpm run performance` uses synthetic data and intentionally broad CI ceilings.
It is a catastrophic-regression gate, not a hardware benchmark:

- 16 KiB text redaction: median at most 30 ms and p95 at most 100 ms.
- 100-item nested tool arguments: median at most 120 ms and p95 at most 350 ms.
- 16 KiB built-in rolling stream redaction in 512-code-unit input chunks:
  median at most 100 ms and p95 at most 300 ms.
- 16 KiB whitespace-free built-in rolling stream redaction in one-code-unit
  input chunks: median at most 250 ms and p95 at most 600 ms.

All eighteen cases run three warmups and forty measured iterations. Additional
median / p95 ceilings in milliseconds cover 100 calls with a shared profile
(8 / 30), 500 object keys (15 / 60), unmatched 16 KiB text (4 / 15),
512 email matches (10 / 40), each provider request and response (2 / 10),
and 50 asynchronous custom detector passes (8 / 30).

The [checked-in baseline](../../scripts/performance-baseline.json) owns iteration counts and thresholds. Tightening a limit
requires repeatable CI evidence; loosening one requires a reviewed reason. Security
and fail-closed behavior still take priority over passing the timing gate.

Rolling-stream thresholds include repeated detector execution and output
assembly across whitespace flushes. They are deliberately broad catastrophic
regression limits, not a promise of time-to-first-token on every payload. A long
whitespace-free URL or token is intentionally retained until a delimiter or the
configured buffer failure boundary. Appending a chunk without whitespace skips
the full retained-buffer whitespace scan because no new safe flush boundary can
exist; the one-code-unit case guards that retained-buffer path.

## Trend Evidence

CI runs the benchmark once more after the repository gate and retains one JSON
artifact per Node.js matrix entry for 30 days. Each artifact contains only timing
results, sampled heap growth, generation time, commit SHA, workflow run identifiers, Node.js version,
platform, and architecture. It never contains benchmark input, prompts,
completions, tool arguments, or redacted output.

Generate the same shape locally when investigating a regression:

```text
pnpm run performance -- --output artifacts/performance-local.json
```

Compare a fresh run to a saved artifact with the same cases, iteration counts,
Node version, platform and architecture on the same machine.

```text
pnpm run performance -- --compare artifacts/performance-local.json
```

The comparison writes median and p95 percentage changes to stderr. Negative
values mean lower latency. The original sample stays intact. The optional
`peakHeapGrowthBytes` field measures the largest nonnegative heap increase
sampled after an iteration relative to the post-warmup heap. GC affects this
number and allocations released inside an iteration may go unseen. It is a
diagnostic, with no pass/fail threshold.

Results from different runner classes are evidence for review, not an automatic
replacement for `scripts/performance-baseline.json`. Baseline changes still
require repeatable evidence from a comparable environment and explicit review.

## Review Blockers

- A performance shortcut exports content before redaction.
- A detector can hang or backtrack badly on untrusted user text.
- A new dependency is added without necessity, license, and bundle/runtime
  impact review.

## Provider stream evidence

The provider_stream_128 case times atomic SDK assembly and collection, validation,
redaction and final reporting over 128 Chat text fragments and a stop.
Every iteration verifies 64 split email replacements and exact output.
The local regression thresholds are 15 ms median and 60 ms p95 over
40 iterations. This excludes network and exporter latency.

## Interleaved tool streams

The four tools cases compare buffered and incremental parsing over two
Chat choices with two tools each. Each tool carries 50 synthetic records
in 63-code-unit fragments. Every iteration checks ordering, exact edited
bytes and 400 redactions. Total time runs through the terminal event.
Seal time runs from yielding the shared finish event through the last
delta. Independent trials for each metric use ceilings of 40 ms median
and 120 ms p95. These broad thresholds guard against severe regressions.

The performance runner enables explicit GC for five separate untimed trials
per parser. `openPartsHeapDeltaBytes` is the median signed change in used
heap after collection from before the stream to just before the finish
event. It can be negative due to unrelated allocations being reclaimed.
Incremental parsing retains decoded values and positions while tools are
open and can reduce work at close. This diagnostic neither measures peak
memory nor gates a release. Compare samples on the same runtime and host.

## Structural policy benchmarks

Both cases reuse a profile and traverse 500 numeric properties.
`policy_256_keys_500` uses 256 exact rules with one match.
`policy_omit_500` omits every property via a wildcard. Each iteration
checks the projected result and structural counts. Profile creation and
assertions are outside the timer. Both cases use 10 ms median and 40 ms
p95 ceilings. To evaluate release improvements, compare medians against
the prior package on the same runtime and hardware.
