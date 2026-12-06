# Tasks

## North-star audit, 6 Dec 2026

Run for real on a small Vite app (two pages, hover and focus states, one breakpoint) with the
released `styleproof@9.0.0` and a packed build of `main` at `ca670a5b7`: setup, capture, compare and
report, then certify and completeness checks. Each gap names the north-star statement it breaks.
Ordered by what a user meets first.

**Holds on `main`**

- Deterministic: two captures of one commit give byte-identical maps; compare exits 0.
- Complete: a surface in `expected` that the nav no longer links fails the capture (exit 1).
- Actionable (CLI): compare names the element and the exact property (`.hero-title font-size 40px → 41px`).
- Certify: with `expected` declared and source-bound SHAs, a no-visual refactor exits 0 and a 1px font change exits 1.
- Light and dark: the visual-first HTML has the Auto / Light / Dark switch and follows the system theme.
- Clean evidence: visual-first crops are unedited; only the small Where map rings the changed elements.

**Gaps, in order**

1. **9.0.0 is what users install.** Fixed bugs still reach users, e.g. `styleproof setup --mode review-gate`
   writes `blocking: 'advisory'` (reproduced on 9.0.0; fixed on `main` by #1412). Fix: release 10.0.0.
2. **The report users get is the legacy layout** ("What the report contains"). On `main`, visual-first
   is an internal library option; the CLI rejects `--layout` and the Action posts the legacy report.
   Fix: [pull request #1423](https://github.com/BenSheridanEdwards/StyleProof/pull/1423).
3. **Visual-first summary contradicts itself** ("Summary first"). The headline says `9 changes to review`,
   the next line says `2 distinct changes (20 computed-style difference(s) …)`.
4. **One change gets one section per page** ("One change = one section"). The logo and nav-link changes
   are identical on both pages and each gets two sections; the primary-button change is split into
   "Get started button" and "Choose buttons". The headline counts the sections (9), not the changes.
5. **Phantom border-colour finding** ("Actionable", "`currentColor` followers"). A link with no border
   reports `border-color` as its own change and the sentence says "changes border colour"; it only
   follows `color`.
6. **Visual-first section defects** ("Clean evidence", "CSS behind Show the CSS"): state sections show
   both the legacy "Show all N property changes" table and "Show the CSS"; one section has two
   "Show the CSS" toggles; the HTML label reads "Beforewhile hovered"; "Also in view" lists one
   element twice; "1 of 2 Get started buttons" when the page has one.
7. **README and demo show the legacy report.** `docs/demo/**`, `docs/readme/live-report/**` and the
   README sample need regenerating after gap 2.
8. **Summary has no changed-CSS-rule count** ("Summary first … and changed CSS rules") unless Change
   Reach source maps are on. Related: #1002, [pull request #1429](https://github.com/BenSheridanEdwards/StyleProof/pull/1429).
9. **A fresh setup never proves product state** ("Product-state warning"). The generated crawl spec
   declares no `productState`, so every first report carries the unproven warning.
10. **Review-gate approval is not proven on a consumer repository** ("Two modes"). It is proven only
    by this repository's own dogfood workflows.

## Queued

- Gaps 3 to 6: one small pull request each, after #1423.
- Gap 7: regenerate the demo and README report after #1423 merges.
- Release 10.0.0: a fresh release pull request from `main` replaces
  [pull request #1315](https://github.com/BenSheridanEdwards/StyleProof/pull/1315), then a fresh install
  outside the repository passes this audit.
- Triage the other open pull requests: #1429, #1430, #1431, #1432, #1433, #1434.
- [Issue #1313](https://github.com/BenSheridanEdwards/StyleProof/issues/1313): verify the identity fix on the release commit.
- [Issue #1324](https://github.com/BenSheridanEdwards/StyleProof/issues/1324): counted-clause wording, after 10.0.0.
- [Issue #1319](https://github.com/BenSheridanEdwards/StyleProof/issues/1319): GitHub ignores `.gitattributes` `merge=union` for `CHANGELOG.md`.

## In progress

- Record the 6 Dec audit and the north star's three open report decisions
  ([ADR 0011](.agents/decisions/0011-north-star-open-report-decisions.md)); branch `docs/north-star-audit-2026-12`.
- [Pull request #1423](https://github.com/BenSheridanEdwards/StyleProof/pull/1423): independent review, then the crop check.

## Waiting

- Change Reach clock-control investigation, parked.

## Done

- 2026-12-06: earlier slice and review entries (visual-first Slices 7 to 34, #1004 and #1006 work,
  #1348, #1361, #1374, #1375, #1379) landed through pull requests up to #1426 or were closed; their
  notes are in this file's git history. Drafts #1285, #1288, #1290, #1297 and #1299 are closed or merged.
- 2026-11-10: merged [pull request #1323](https://github.com/BenSheridanEdwards/StyleProof/pull/1323) (`tasks.md` and the task-tracking rule) at 18:02 Europe/London (01253bd9).
- 2026-11-10: merged [pull request #1260](https://github.com/BenSheridanEdwards/StyleProof/pull/1260).
- 2026-11-10: merged [pull request #1310](https://github.com/BenSheridanEdwards/StyleProof/pull/1310).
- 2026-11-10: merged [pull request #1311](https://github.com/BenSheridanEdwards/StyleProof/pull/1311).
- 2026-11-10: merged [pull request #1312](https://github.com/BenSheridanEdwards/StyleProof/pull/1312).
- 2026-11-10: merged [pull request #1316](https://github.com/BenSheridanEdwards/StyleProof/pull/1316).
- 2026-11-10: merged [pull request #1317](https://github.com/BenSheridanEdwards/StyleProof/pull/1317).
- 2026-11-10: merged [pull request #1318](https://github.com/BenSheridanEdwards/StyleProof/pull/1318) (identity fix).
- 2026-11-10: merged [pull request #1321](https://github.com/BenSheridanEdwards/StyleProof/pull/1321) by BenSheridanEdwards at 16:50 Europe/London (8e038b61).
- 2026-11-10: closed [pull request #1320](https://github.com/BenSheridanEdwards/StyleProof/pull/1320) (retention default change).
