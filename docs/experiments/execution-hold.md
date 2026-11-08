# Execution hold: bounded prototype

Status: experimental; the unchanged B1 acceptance and full verification campaign
must establish whether the design works. This is not a shipping feature.

The prototype pauses JavaScript with an independent debugger session only when
visual channels are enabled. Its window starts before the settled motion/resting
read and ends after the forced-state sweep, channel finalisation and freeze
cleanup. Settling, visibility locators, mouse movement and screenshots remain
outside that window. Capture callbacks use synchronous raw protocol evaluation
while held; caller-owned synchronous `page.evaluate` calls use the same transport.
The original evaluator is restored on release. Async callbacks cannot settle in
the hold. The existing proofs and strict self-check are unchanged. Interrupted
or unavailable holds omit the existing channel proof version, project values to
unknown, and retain a counted capture-level limit even when no channel properties
were present. No persisted field is added. Reach-enabled captures retain the
old path with an explicit warning: debugger ownership integration is unfinished.

Source-session setup must happen before pausing. The initial prototype blocked
in `CSS.enable` on a closed root containing a raster image. Its bounded release
worked, but both captures became uncertified and the real edit was missed.
Preparing that session before the hold restored the control's known bodies and
detection. The 30-second expiry is a failure, never accepted as detection.

## Instrumentation visibility: explicit design decision

The unchanged late-closed-root attack reacts to StyleProof's temporary
`data-styleproof-state-id` attributes. It attached a root in all 12 baseline
captures and in none of the 12 initial held captures. The observer executes after
release, when those attributes are gone. This remains an explicitly reported
behaviour change, not a passing fixture result.

The proposed interpretation, pending the product owner's explicit decision, is
that suppressing reactions to capture instrumentation preserves the page a user
would see: an uninstrumented page never contains these attributes. The earlier
investigation stopped because it treated that reaction as page work that must
be preserved. The continued proof uses the corrected criteria instead:

- Page work is deferred rather than dropped.
- Captured DOM and styles match a real page state at hold entry.
- Static opted-in captures equal the existing capture byte for byte.

No observer replay, mutation patch, page-wide liveness rule, new persisted state,
fixture edit, acceptance weakening or self-check relaxation is part of this design.
