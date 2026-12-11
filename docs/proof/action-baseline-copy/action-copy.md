# Action PARTIAL / DEGRADED_BASELINE copy (#657)

Fixture receipts from `docs/proof/honest-baseline-attribution/baseline-failures.json`.
`base-capture-failed=false`. Baseline surface `pricing@1280` at
`1e0a210cd0d46de0ff9378e818d6f793fadc921c`.

## PARTIAL_BASELINE — comments vary by mode

### PARTIAL review-gate comment

```
_Reviewer approval cannot clear the missing baseline surfaces named above; repair them and rerun._
```

### PARTIAL certify / advisory comment

```
_The check fails until the missing baseline surfaces named above are captured._
```

### Status and fail echo retain key+SHA

```
pricing@1280 at 1e0a210cd0d46de0ff9378e818d6f793fadc921c — not a base recapture failure
```

```
StyleProof: `pricing@1280` at `1e0a210cd0d46de0ff9378e818d6f793fadc921c` failed on the listed base SHA — this is not a base recapture failure. Repair those surfaces on that SHA (approval cannot clear this).
```

## DEGRADED_BASELINE / head-only when `base-capture-failed=false`

Does **not** say the base capture failed:

### DEGRADED false review-gate comment

```
_This is a head-only receipt rather than a comparison — not a base recapture failure. Repair the missing baseline evidence and rerun; reviewer approval cannot clear this failure._
```

## DEGRADED_BASELINE when `base-capture-failed=true`

The comment says the base could not be captured, because that flag is actually set. Since #1615 its summary is that statement, not a listing of every head page or story as new, and its footer says what to do:

### DEGRADED true review-gate comment

```
_Next: fix what that log shows. If the base commit does not build, fix it on the base branch. If the build needs a step your own CI runs first (building a local package or generated files, say), add that step to the start of `webServer.command` in `playwright.styleproof.config.ts` and merge it: the base is built from its own commit, so pull requests on a base that has it are compared. Reviewer approval cannot clear this failure._
```

Verdict classification is unchanged: `DEGRADED_BASELINE` is still only assigned
when `base-capture-failed=true`. Copy is flag-driven so a head-only path with
the flag false cannot claim a recapture failure. Approval still cannot clear
either state.

### DEGRADED false certify / advisory comment

```
_This is a head-only receipt rather than a comparison — not a base recapture failure. Repair the missing baseline evidence and rerun._
```

### DEGRADED true certify / advisory comment

```
_Next: fix what that log shows. If the base commit does not build, fix it on the base branch. If the build needs a step your own CI runs first (building a local package or generated files, say), add that step to the start of `webServer.command` in `playwright.styleproof.config.ts` and merge it: the base is built from its own commit, so pull requests on a base that has it are compared._
```
