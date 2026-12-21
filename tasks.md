# Tasks

Write a task here before you start it, move it between sections as it progresses, and link the thread and pull request.
Keep Done to the last ten entries. Older history, with the 6 and 8 December audits, is in
[this file at f99339f](https://github.com/BenSheridanEdwards/StyleProof/blob/f99339f/tasks.md).

The [feature freeze](.agents/decisions/0012-feature-freeze.md) decides what may be added below.

## In progress

- Focus and cleanup pass, 21 Dec 2026: takes in
  [#1617](https://github.com/BenSheridanEdwards/StyleProof/pull/1617) (setup faults of
  [#1615](https://github.com/BenSheridanEdwards/StyleProof/issues/1615)), fixes the release blockers
  [#1636](https://github.com/BenSheridanEdwards/StyleProof/issues/1636) and
  [#1638](https://github.com/BenSheridanEdwards/StyleProof/issues/1638), freezes features, cuts the README to one page,
  and removes merged proof files and finished notes. Branch `ccr-f1a87321-36665z`;
  [thread](https://claude.ai/code/session_01Kn83FXLKkmx9ZZivcvW14s); no pull request yet.

## Queued

In order.

1. **npm publishing, before npm refuses the current token (around January 2027).** Trusted publishing was set up in
   [#1588](https://github.com/BenSheridanEdwards/StyleProof/pull/1588), but 10.3.0 still went out with the `NPM_TOKEN`
   fallback: npm names a person as its publisher. Register the trusted publisher on npmjs.com just before the next
   release. Once a release log says "published by GitHub Actions", remove `NODE_AUTH_TOKEN` and the fallback, delete the
   secret and revoke the token.
2. Review and merge [#1641](https://github.com/BenSheridanEdwards/StyleProof/pull/1641): a missing registered page must
   not give a clean result. It replaces #1634, #1635, #1639 and #1640.
3. Run five outside trials with [docs/outside-trials.md](docs/outside-trials.md).
4. Spec changes that are not held yet: [#1628](https://github.com/BenSheridanEdwards/StyleProof/issues/1628),
   [#1629](https://github.com/BenSheridanEdwards/StyleProof/issues/1629).
5. First-run faults: [#1611](https://github.com/BenSheridanEdwards/StyleProof/issues/1611) items 3, 5 and 6,
   [#1619](https://github.com/BenSheridanEdwards/StyleProof/issues/1619),
   [#1631](https://github.com/BenSheridanEdwards/StyleProof/issues/1631) and
   [#1632](https://github.com/BenSheridanEdwards/StyleProof/issues/1632).
6. Report fixes: [#1580](https://github.com/BenSheridanEdwards/StyleProof/pull/1580),
   [#1582](https://github.com/BenSheridanEdwards/StyleProof/pull/1582),
   [#1605](https://github.com/BenSheridanEdwards/StyleProof/issues/1605) and
   [#1606](https://github.com/BenSheridanEdwards/StyleProof/issues/1606).
7. Small: `styleproof --version` exits 2, and the docs do not say that selective remap needs Git 2.28 or later.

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
