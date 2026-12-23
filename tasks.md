# Tasks

Write a task here before you start it, move it between sections as it progresses, and link the thread and pull request.
Keep Done to the last ten entries. Older history, with the 6 and 8 December audits, is in
[this file at f99339f](https://github.com/BenSheridanEdwards/StyleProof/blob/f99339f/tasks.md).

The [feature freeze](.agents/decisions/0012-feature-freeze.md) decides what may be added below.

## In progress

- Close-out before the six-month pause, 21 and 22 Dec 2026. Branch `ccr-f1a87321-36665z`;
  [thread](https://claude.ai/code/session_01Kn83FXLKkmx9ZZivcvW14s); pull request:
  [#1642](https://github.com/BenSheridanEdwards/StyleProof/pull/1642). It takes in
  [#1617](https://github.com/BenSheridanEdwards/StyleProof/pull/1617) and
  [#1641](https://github.com/BenSheridanEdwards/StyleProof/pull/1641) (which replaces #1634, #1635, #1639 and #1640),
  freezes features, cuts the README to one page, removes merged proof files and finished notes, and fixes every open
  issue.

## Queued

In order.

1. Merge the close-out pull request with a merge commit, then release.
2. **npm publishing, before npm refuses the current token (around January 2027).** Trusted publishing was set up in
   [#1588](https://github.com/BenSheridanEdwards/StyleProof/pull/1588), but 10.3.0 still went out with the `NPM_TOKEN`
   fallback: npm names a person as its publisher. Register the trusted publisher on npmjs.com just before the next
   release. Once a release log says "published by GitHub Actions", remove `NODE_AUTH_TOKEN` and the fallback, delete the
   secret and revoke the token.
3. Run five outside trials with [docs/outside-trials.md](docs/outside-trials.md).
4. Decide on [#1580](https://github.com/BenSheridanEdwards/StyleProof/pull/1580) (own section for size and position) and
   [#1582](https://github.com/BenSheridanEdwards/StyleProof/pull/1582) (recovery of a capped report). Both have open
   blocking review findings.
5. `ci.yml` still uses `actions/download-artifact@v6` in two places. It is a gate file, so the owner changes it.

## Known limits, accepted

Found in reviews and left as they are. Open an issue only when a user meets one.

- `report.md` inside a report artifact is text only; the images are in `report.html` (#1611).
- An added element is named, not pictured. A link with no text is named from its class (#1611).
- The width probe logs "NON-deterministic" for its one live load, which is accurate (#1611).
- A server's temporary output file has no size limit during a capture (#1615).
- A line break inside a failed request's reason ends that log block early; the report escapes it (#1615).
- A `playwright` install without `@playwright/test`, beside an older `playwright-core`, is checked against the older
  copy; the log names the copy (#1615).
- A `--min-width` that is not a whole number moves a crop by one pixel (#1605).
- When a pull request adds StyleProof to a workspace package and the workspace root already holds an older
  `@playwright/test`, the base capture uses the older one; the run then stops instead of comparing (#1615).
- With config `blocking: 'advisory'`, evidence failures other than a missing page list fail the job and leave the status
  green, as documented. Require the job as well as the status in branch protection (#1631).
- The two-job layout has not run live for certify or migration mode, or for a real fork or Dependabot pull request
  (#1619). Tests cover them.

## Waiting

- Feature pull requests [#1429](https://github.com/BenSheridanEdwards/StyleProof/pull/1429) and
  [#1433](https://github.com/BenSheridanEdwards/StyleProof/pull/1433), until the freeze ends.
- Change Reach clock-control investigation, parked.

## Done

- 2026-12-15: [#1637](https://github.com/BenSheridanEdwards/StyleProof/pull/1637), critical policy checks.
- 2026-12-15: [#1633](https://github.com/BenSheridanEdwards/StyleProof/pull/1633), pointer-only focus capture.
- 2026-12-13: [#1630](https://github.com/BenSheridanEdwards/StyleProof/pull/1630), page-list guidance at install.
- 2026-12-12: [#1627](https://github.com/BenSheridanEdwards/StyleProof/pull/1627), `gracefulShutdown` guidance.
- 2026-12-12: [#1625](https://github.com/BenSheridanEdwards/StyleProof/pull/1625), pull requests that edit the spec.
- 2026-12-12: [#1626](https://github.com/BenSheridanEdwards/StyleProof/pull/1626), `download-artifact@v8`.
- 2026-12-12: released 10.3.0, [#1622](https://github.com/BenSheridanEdwards/StyleProof/pull/1622).
- 2026-12-11: released 10.2.1, [#1613](https://github.com/BenSheridanEdwards/StyleProof/pull/1613).
- 2026-12-11: released 10.2.0, [#1610](https://github.com/BenSheridanEdwards/StyleProof/pull/1610).

## Standing rule

A selective-remap verdict is scoped only when every input is tracked, inside the capture root, read under its own name
and declared in plain data. Anything else captures every surface and says why in one line.
