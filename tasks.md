# Tasks

## Setup and first run

- [x] Fix workspace setup and dependency checks (#1615), Storybook validation (#1609), CLI fixture isolation (#1608) and certify guidance (#1607).

## North-star audit of the released 10.0.0, 8 Dec 2026

Run for real with `styleproof@10.0.0` installed from the npm registry (`npm install`, resolved from
`registry.npmjs.org`, no install-script warning) into a fresh copy of the audit app: a small Vite app
whose nav links `index` and `pricing-html` (an `about` page exists but is not linked), captured at 360
and 768px wide on one machine. The head change set the brand colour (blue to purple) and the button
padding. Each statement of `docs/NORTH_STAR.md` is listed below as holding (with the command and its
result), holding in part, or not run.

**Holds on 10.0.0**

- Setup: `npx styleproof setup` exits 0 and writes an advisory-mode config.
- Deterministic, on one machine: `npx styleproof capture --dir base` and `npx styleproof capture --dir base2`
  on one commit, then
  `npx styleproof compare .styleproof/maps/base .styleproof/maps/base2 --allow-unasserted`, exit 0, no
  changes.
- Actionable (CLI): `npx styleproof compare .styleproof/maps/base .styleproof/maps/head` exits 1 and names
  the element and the exact properties: `.btn` `padding: 8px 16px → 12px 20px` and
  `background-color: rgb(37, 99, 235) → rgb(124, 58, 237)`, as one 🧱 Global chrome change across the
  4 captured surfaces.
- One change = one section, for one element on several pages and widths:
  `npx styleproof report .styleproof/maps/base .styleproof/maps/head --out ../report-default` exits 1;
  the button change is one section with a plain-English name ("Get started link") and one sentence
  ("The Get started link changes padding from `8px 16px` to `12px 20px` and background from blue to
  purple. It is now 8px taller and 8px wider.").
- Clean evidence: the same report's report.html is the visual-first report by default, with the Where
  map ringing the changed element, unedited crops and the CSS behind **Show the CSS**.
- Product-state warning: under the headline, report.md says
  `⚠ Product-state identity is unproven — visual-only, not certified as a same-state compare` and asks
  to declare `productState` on both sides.
- No internal diagnostics: report.md has no Change Reach or provenance text, and report.json keeps the
  provenance (`sourceBinding`, `evidenceBinding`). There is no Change Reach data, because `captureReach`
  is off (gap 9). report.md's first line, `⚠ UNVERIFIED DIAGNOSTIC: source binding was not verified.`,
  says what blocks certification (this run passed no expected SHAs), and its Certification block says
  coverage is not asserted (no `expected` registry).
- Complete: with `expected: ['index', 'pricing-html', 'about']`, `npx styleproof capture --dir cov` exits
  1 with `nav regression — expected route(s) no longer linked from /: about`.
- Certify, with `expected: ['index', 'pricing-html']` and source-bound SHAs
  (`npx styleproof compare <before> <after> --expected-before-sha <sha> --expected-after-sha <sha>`):
  - a no-visual refactor (padding spelled out as longhands, a CSS comment) exits 0 with
    `✓ coverage complete`, `✓ determinism proven` and `✓ 0 reviewable computed-style changes`;
  - a 1px change (`.hero-title` 44px to 45px at 768) exits 1 with `font-size: 44px → 45px`;
  - removing the Get started link exits 1 with `1 visible element addition(s)/removal(s) (reviewable)`,
    and the inventory reports `navigable set unchanged`, because pricing is still linked from the nav.

**Holds in part on 10.0.0**

- Summary first: report.md opens with
  `**1 change to review** on index and pricing-html at 360 and 768px wide: 1 element.` The changed CSS
  rules are missing, because `styleproof setup` does not turn `captureReach` on (gap 9,
  [#1565](https://github.com/BenSheridanEdwards/StyleProof/issues/1565)).
- Complete: a capped report names no recovery path (gap 7,
  [#1564](https://github.com/BenSheridanEdwards/StyleProof/issues/1564)).
- Light and dark: report.html has the Auto / Light / Dark switch; whether Auto follows the system theme
  was not checked on 10.0.0 (it was on `main` in the 6 Dec audit).
- One change = one section, in a section folded across pages: the images don't say which page they
  show ([#1544](https://github.com/BenSheridanEdwards/StyleProof/issues/1544); fixed on `main` by pull request
  [#1561](https://github.com/BenSheridanEdwards/StyleProof/pull/1561), not in 10.0.0), and neither do an unfolded
  chrome section ([#1559](https://github.com/BenSheridanEdwards/StyleProof/issues/1559)) or the
  "Show the whole page" pairs of a folded section
  ([#1563](https://github.com/BenSheridanEdwards/StyleProof/issues/1563)).

**Not run on 10.0.0**

- What the gate compares, beyond resolved longhands on one element: pseudo-elements, layout boxes,
  motion longhands, forced `:hover` / `:focus` / `:active` deltas, and that a screenshot-only difference
  does not affect the gate. The head change touched none of them.
- Deterministic across runners: every capture ran on one machine.
- One change = one section, for different elements that changed the same way, and `currentColor`
  followers marked under the colour that drove them: the head change had neither.
- The report layout in a browser: crops first, the confidence strip, and pairs side by side that stack
  on narrow screens. The report was opened at one viewport width (1100px).
- Two modes and Action footer: review-gate approval on a hosted run with the `@v10` Action (gap 11,
  [#1566](https://github.com/BenSheridanEdwards/StyleProof/issues/1566)), approved changes becoming the
  baseline on merge, advisory mode staying non-blocking on a pull request, the PR comment and its footer.
- What a green certifies: a compare where a capture's determinism is unproven (the blocking case), the
  `expected` ledger travelling with the captured bundle, an inventory removal that leaves a page
  unreachable from the nav (the Complete check above covers the capture side), a failed data request, and
  product-state identity certification with a matching `productState`.
- Not a north-star statement, still open: `styleproof --version` exits 2 (Queued below).

## North-star audit, 6 Dec 2026

Run for real on a small Vite app (two pages, hover and focus states, one breakpoint) with the
released `styleproof@9.0.0` and a packed build of `main` at `ca670a5b7`: setup, capture, compare and
report, then certify and completeness checks. The head change set one custom property (`--brand`, blue
to purple), button padding, and a link `:hover` colour. Each gap names the north-star statement it
breaks. Ordered by what a user meets first.

**Holds on `main`**

- Deterministic: two captures of one commit give byte-identical maps; compare exits 0.
- Complete: a surface in `expected` that the nav no longer links fails the capture (exit 1).
- Actionable (CLI): compare names the element and the exact property (`.hero-title font-size 40px → 41px`).
- Certify: with `expected` declared and source-bound SHAs, a no-visual refactor exits 0 and a 1px font change exits 1.
- Light and dark: the visual-first HTML has the Auto / Light / Dark switch and follows the system theme.
- Clean evidence: visual-first crops are unedited; only the small Where map rings the changed elements.

**Gaps, in order**

1. **9.0.0 is what users install.** Fixed bugs still reach users, e.g. `styleproof setup --mode review-gate`
   writes `blocking: 'advisory'` (reproduced on 9.0.0; issue #1412, fixed on `main` by pull request #1425).
   Fix: release 10.0.0.
   Status: closed by the 10.0.0 release (pull request #1550, main ae6218ab9; on npm since 08:45 UTC on
   8 Dec 2026). The audit above was run on the registry install.
2. **The report users get is the legacy layout** ("What the report contains"). On `main`, visual-first
   is an internal library option; the CLI rejects `--layout` and the Action posts the legacy report.
   Fix: [pull request #1423](https://github.com/BenSheridanEdwards/StyleProof/pull/1423).
   Status: closed by #1423 (main ca2da3340); #1538 documents the default.
3. **Visual-first summary contradicts itself** ("Summary first"). The headline says `9 changes to review`,
   the next line says `2 distinct changes (20 computed-style difference(s) …)`.
   Status: closed by #1438 (main e72d8f3ca).
4. **One change gets one section per page** ("One change = one section"). When a change is identical on
   two pages but the pages' other findings differ, it repeats once per page: here the logo and nav-link
   changes each get two sections, and the primary-button change is split into "Get started button" and
   "Choose buttons". The headline counts the sections (9), not the changes.
   Status: closed by #1519 for the same elements (main fc83df69c) and #1537 for different elements
   (main 0b14f698d), and across the chrome tier by #1545 (#1543; main 3fc1c73ab).
5. **Phantom border-colour finding** ("Actionable", "`currentColor` followers"). A link with no border
   reports `border-color` as its own change and the sentence says "changes border colour"; it only
   follows `color`.
   Status: closed by #1439 (main 147887125).
6. **Visual-first section defects** ("Clean evidence", "CSS behind Show the CSS"): state sections show
   both the legacy "Show all N property changes" table and "Show the CSS"; one section has two
   "Show the CSS" toggles; the HTML label reads "Beforewhile hovered"; "Also in view" gives the two
   different nav links (Home, Pricing) the same indistinguishable label `a.nav-link (Nav links)`;
   "1 of 2 Get started buttons" when the page has one.
   Also: the "Choose buttons" section lists the identical padding and background-colour rows twice under
   one "Show the CSS"; a fix for the duplicate tables and toggles must cover this case too.
   Status: closed by #1437 (caption; main 5c5e70db4), #1442 (names and counts; main 34085478d) and
   #1506 (one "Show the CSS" toggle per section, each row once; #1454; main e02935849).
7. **The PR comment drops some sections** ("The PR comment carries every change section", ADR 0011).
   Sections for an added or removed element and for a removed page are left out of the comment even
   far below its character budget; the comment parser keeps only marked change sections and new
   surfaces (`src/report-comment.ts`). `docs/report-delivery-contract.md` still says the comment carries
   no crops or per-element tables, which matches neither ADR 0011 nor the visual-first comment; it
   needs to say which contract applies to each layout and storage mode. The Action's job summary also
   keeps `<img src="crops/…">` tags that cannot resolve on the run page. Acceptance cases: when
   `report.md` hits its own byte budget first and collapses sections, the comment must still close with
   an omission notice and a count, never a bare headline; and the report must name a recovery path for
   capped reports, because the Action does not publish the diff output: rerun
   `styleproof compare <beforeDir> <afterDir> --json <file>` on the original captures.
   Status: mostly closed by #1456 (main 5b8e90dbc): the comment carries every section, the contract
   describes each layout, and the job summary drops crop images it cannot show; #1472 says where the
   crops are without an image host. Still open: no report names the recovery path for a capped report
   ([#1564](https://github.com/BenSheridanEdwards/StyleProof/issues/1564)).
8. **README and demo show the legacy report.** `docs/demo/**`, `docs/readme/live-report/**` and the
   README sample need regenerating after gap 2.
   Status: closed by #1538 (#1532; main 9ad52b3ff).
9. **Summary has no changed-CSS-rule count** ("Summary first … and changed CSS rules"). The count needs
   `captureReach: true`, which `styleproof setup` does not turn on, so a fresh setup never shows it.
   Turning it on is not enough yet: on the audit app, `captureReach: true` fails the self-check on every
   surface ("served CSS reach evidence changed or is missing") on every run, and the capture is discarded.
   Status: the self-check is fixed by #1443 (main 133b07e45). Still open: setup does not turn
   `captureReach` on ([#1565](https://github.com/BenSheridanEdwards/StyleProof/issues/1565)).
10. **Setup does not help an adopter declare product state** ("Product-state warning"). The warning is
    right when identity is unproven, but the generated crawl spec has no `productState` placeholder or
    pointer, so a new adopter's paired captures stay unproven until they find
    `docs/product-state-comparability.md` themselves.
    Status: closed by #1444 (main 1ad7eb1b1).
11. **Review-gate approval is unproven on a hosted run** ("Two modes"). This repository's live dogfood
    runs in advisory mode, and no recorded run shows a reviewer's tick turning the `StyleProof` status
    green. Needs a consumer repository run with `require-approval: true`.
    Status: open ([#1566](https://github.com/BenSheridanEdwards/StyleProof/issues/1566)).

## Queued

- [#1636](https://github.com/BenSheridanEdwards/StyleProof/issues/1636) Show pointer-only focus changes in the report summary before the next release.

- North-star gaps left after the 10.0.0 audit, in order:
  [#1565](https://github.com/BenSheridanEdwards/StyleProof/issues/1565) (setup turns on `captureReach`, gap 9),
  [#1564](https://github.com/BenSheridanEdwards/StyleProof/issues/1564) (a capped report names its recovery
  path, gap 7) and [#1566](https://github.com/BenSheridanEdwards/StyleProof/issues/1566) (review-gate approval
  on a hosted run with the `@v10` Action, gap 11).
- File the follow-up issues: QA3-02, QA3-03, RV5-06, RV5-08, QA11-01; the
  [pull request #1317](https://github.com/BenSheridanEdwards/StyleProof/pull/1317) nits and the missing
  `--version` flag (`styleproof --version` still exits 2 on 10.0.0); visual-first QA15-02 and QA15-03; the
  `png.ts` crop size. Already filed: the large-page render slowdown (#1329), artifact storage (#1418).
- Open pull requests from earlier work, triaged 6 Dec, now unblocked by the 10.0.0 release: #1429, #1433 and
  #1434 each need a rebase onto `main` and a fresh review, after the report follow-ups below. Their last CI
  runs (November) failed the dependency audit on `picomatch@4.0.5`. That audit passes on today's `main`, so
  the rebase reruns it. #1431 (config-file trust, draft) gets a rebase and review after the report work.
- [Issue #1313](https://github.com/BenSheridanEdwards/StyleProof/issues/1313): verify the identity fix on the
  release commit, now 10.0.0 at ae6218ab9.
- [Issue #1324](https://github.com/BenSheridanEdwards/StyleProof/issues/1324): counted-clause wording; it
  waited for 10.0.0, which has shipped.
- [Issue #1319](https://github.com/BenSheridanEdwards/StyleProof/issues/1319): GitHub ignores `.gitattributes` `merge=union` for `CHANGELOG.md`.
- Docs pass: selective remap's `git diff --no-relative` needs Git 2.28 or later, so say the minimum Git
  version where the docs list requirements (from the #1430 review).
- [Issue #1473](https://github.com/BenSheridanEdwards/StyleProof/issues/1473): draw the Where map for a single
  changed element with no before/after pair, as for a group (from the #1440 review; not blocking).
- [Issue #1471](https://github.com/BenSheridanEdwards/StyleProof/issues/1471): the PR comment drops a
  paragraph after an unfinished image label (reproduces on main; not blocking).
- [Issue #1474](https://github.com/BenSheridanEdwards/StyleProof/issues/1474): a test that detaches only a
  child frame, so the reach self-check's `Page.frameDetached` path is covered (from the #1443 review; not blocking).

## In progress

- Focus and cleanup pass, 21 Dec 2026, from an outside review of the project. Branch `ccr-f1a87321-36665z`;
  [thread](https://claude.ai/code/session_01Kn83FXLKkmx9ZZivcvW14s); no pull request yet.
  1. Setup faults of [#1615](https://github.com/BenSheridanEdwards/StyleProof/issues/1615), by taking in
     [#1617](https://github.com/BenSheridanEdwards/StyleProof/pull/1617), and the release blockers
     [#1636](https://github.com/BenSheridanEdwards/StyleProof/issues/1636) and
     [#1638](https://github.com/BenSheridanEdwards/StyleProof/issues/1638).
  2. A feature freeze, written as an ADR.
  3. A one-page README that leads with proving a refactor changed nothing; Change Reach moves to its own page.
  4. A script for watching outside teams install it.
  5. Remove merged proof images, finished release notes and old receipts; shorten this file.

- A pull request that edits the capture spec gets a report instead of failing with "maps were captured
  with different capture compatibility contracts" (#1624). `styleproof-ci` captures both sides with the pull
  request's spec when the spec's bytes differ from the base's, says so in the capture log and at the top of
  the report and comment, and the base of a crawled site is not held to the pull request's `expected` list.
  After the independent review: such a run is never green on its own in a gating mode (review-gate and
  migration hold it for an approval bound to the spec and the files taken with it; certify fails it).
  After the second review and the merger's: the base map's own compatibility key carries the marker, so an
  older Action refuses the pair and a lost sidecar cannot clear it; `styleproof-diff` holds by default.
  Follow-ups: [#1628](https://github.com/BenSheridanEdwards/StyleProof/issues/1628) (spec changes not held yet),
  [#1629](https://github.com/BenSheridanEdwards/StyleProof/issues/1629) (a stale branch).
  Branch `fix/spec-change-compare`. Blocks the next release together with #1623, which is stacked on it.
- [#1634](https://github.com/BenSheridanEdwards/StyleProof/pull/1634) Keep configured critical evidence requirements from silently disappearing.
- [#1623](https://github.com/BenSheridanEdwards/StyleProof/issues/1623): a first-time user who picks review-gate
  or certify on a crawled site is told the spec needs an `expected` page list, at install time and in the pull
  request (status and comment with the list to paste). The trust model is unchanged. Branch
  `fix/1623-review-gate-page-list`.

- [#1615](https://github.com/BenSheridanEdwards/StyleProof/issues/1615), items 1 to 3: the faults that stop a
  project's first run in CI. The browser check asks the `playwright-core` that `@playwright/test` loads, so
  another package's older top-level copy no longer fails it, and its `Next:` line fits the case; a base that
  could not be captured says so (and why, through the log) instead of listing every page or story as new, and
  is red in every mode; a server or Storybook build that fails to start shows its own last 50 lines in the log.
  Items 4 to 10 stay open in the issue. Branch `fix/1615-ci-run-faults`
  ([pull request #1616](https://github.com/BenSheridanEdwards/StyleProof/pull/1616)).
  #1616 was merged before its independent review; the review's two findings (a failed base with a
  failed data request on the head stayed green in advisory mode and lost the endpoint; server output
  reached a passing log under the CI reporter), the second review's shutdown fix and the two
  follow-ups from the review of #1614 are on branch `fix/1615-after-review`
  ([pull request #1620](https://github.com/BenSheridanEdwards/StyleProof/pull/1620)).

- Release 10.2.1, a patch: everything under `[Unreleased]` since 10.2.0, which is #1612 (#1611 items 1, 2
  and 4), so workflows on the `@v10` Action get the advisory status that no longer asks for a tick, the named
  added or removed elements and the one-line image note for a new page or story. Wording only: no state,
  verdict, exit code, `report.json` field, map field, exported type, CLI flag or Action input changes. Branch
  `chore/release-10-2-1` ([pull request #1613](https://github.com/BenSheridanEdwards/StyleProof/pull/1613)); merging
  publishes through `release.yml`. T3 thread:
  [the T3 thread of the 10.2.1 release](t3-thread://v2/ff5e723c-72ed-4a43-a941-deab3df7dddc/mcp:8670b2b9-498a-4571-a15b-1477fe6911ea).
- [#1611](https://github.com/BenSheridanEdwards/StyleProof/issues/1611), items 1, 2 and 4: a new user's first
  advisory pull request reads true. The advisory `StyleProof` status no longer asks for a tick in a box the
  comment does not have; the report and the comment name each visible element added or removed and its page;
  a new page or story's section in a comment without images says where its image is. Item 3 (the width
  probe's "(NON-deterministic)" log line) is left as it is: the probe's live load decides which widths are
  captured and nothing repeats it, so the line is true. Items 5 and 6 stay open in the issue. Branch
  `fix/advisory-first-pr-1611` ([pull request #1612](https://github.com/BenSheridanEdwards/StyleProof/pull/1612)).
  After its one independent review: a name holds on every page listed, the page list is bounded and goes
  first under any size limit, a fork's and a standing approval's status read as on main, and identical
  lines merge into one counted line in page order.
- Release 10.2.0, a minor: everything under `[Unreleased]` since 10.1.0, so a project on `styleproof@^10`
  and the `@v10` Action gets Storybook mode (#1601), opt-in images in the comment with
  `report-storage: release` (#1592), readable crops (#1593), plain wording in the report (#1594) and a new
  page or story that proves itself instead of failing an advisory job (#1603). Minor, not major: maps of an
  unchanged sample page captured by the published 10.1.0 and by this build hold the same fields and
  elements, and diff with 0 changes. Branch `chore/release-10-2-0`
  ([pull request #1610](https://github.com/BenSheridanEdwards/StyleProof/pull/1610)); merging publishes through
  `release.yml`. T3 thread:
  [StyleProof release 10.2.0 pull request](t3-thread://v2/ff5e723c-72ed-4a43-a941-deab3df7dddc/mcp:8670b2b9-498a-4571-a15b-1477fe6911ea).
- [#1601](https://github.com/BenSheridanEdwards/StyleProof/issues/1601): Storybook mode.
  `styleproof-init --storybook` (and `styleproof setup --storybook`) writes a capture file that reads every
  story from the static build's `index.json` through the new `storybookSurfaces()` helper, and a server
  command that runs `storybook build` and serves it with `styleproof serve`. Broken, missing and play-failing
  stories fail by name; maps hold only the story's own elements; one width (1280); Storybook's own iframe
  styles stay out of the Change Reach ledger. Tested against recorded Storybook 11.0.4 and 8.6.19 builds
  (React, Vite), and 10.6.10 by hand. Proved on a real pull request in a private test repository
  ([pull request #1602](https://github.com/BenSheridanEdwards/StyleProof/pull/1602)). After its independent
  review: non-ASCII story ids are captured (only ids unsafe as a file name fail, excluded ids are never
  checked), `widths: []` fails, `--storybook` on an existing app install refuses instead of half-switching,
  `styleproof serve` answers read errors, a pre-8.5 build fails at the start, and the recorded builds carry
  a licence notice. After the merge review: two surfaces with different keys never share report image files
  (a key the old file name would change gains a SHA-256 mark; ordinary keys keep their names), a plain
  `--upgrade` keeps a Storybook install's server command, U+3000 and U+00A0 ids are accepted, and the
  `<style>` scan works on the original text.

- [#1603](https://github.com/BenSheridanEdwards/StyleProof/issues/1603): a pull request that adds a page or
  story no longer fails the job in advisory mode. A head-only surface has no base recording to replay, so its
  capture runs live; it is now captured twice (the self-check the base side runs), and if the two captures
  differ it fails and is named (a page that changes rarely or late can pass both, as on the base side). In
  certify and review-gate mode a new page still has to be accepted, and the comment's last line names it and
  says what to do; a new width of a page both sides have is never named as a new page. Independent review
  findings fixed in the same pull request. Confirmed
  first on a real pull request that adds one page to a small Vite app on `main`'s build (red job,
  `determinism NOT proven — base self-checked, head unproven`)
  ([pull request #1604](https://github.com/BenSheridanEdwards/StyleProof/pull/1604)).
- [#1593](https://github.com/BenSheridanEdwards/StyleProof/issues/1593) (gap 2): the before and after crops
  are readable. A crop's edges move to plain background so it does not cut through the text or component next
  to the change, `report.html` shows a crop at its captured size (it was stretched and blurred), and the Where
  map is a labelled block of its own, not a column beside After. Crops stay unedited captures; verdicts are
  unchanged, and `report.json` records each crop's new size. Limit: over a photo or gradient there is no plain
  line, so that edge stays where it was. Seen on a report from a sample site
  ([pull request #1599](https://github.com/BenSheridanEdwards/StyleProof/pull/1599)).
- [#1594](https://github.com/BenSheridanEdwards/StyleProof/issues/1594) (gap 3): the report says in plain
  words what the product-state warning and a change shared by every page mean for the reviewer, instead of
  "Product-state identity is unproven", "Global chrome change" and "surface base". Wording only: verdicts,
  counts, `report.json` and the CLI output are unchanged. Not changed: the `UNVERIFIED DIAGNOSTIC` line a
  local run without commit SHAs opens with (the Action passes the SHAs, so a pull request never shows it).
  Seen on a real report from a small Vite app (one button's colour and padding)
  ([pull request #1598](https://github.com/BenSheridanEdwards/StyleProof/pull/1598)).
- [#1592](https://github.com/BenSheridanEdwards/StyleProof/issues/1592) (gap 1), third part: a new install
  (`styleproof setup` or `styleproof-init` with no flags) gets one `pull_request` workflow with two jobs and
  `report-storage: release`, so the first pull request's comment shows the before and after images. The capture
  job, which runs the pull request's code, holds a read-only token; the report job holds the write permissions and
  never checks out or installs the repository's code. It reads the project's StyleProof settings from a data-only
  snapshot the capture job records, so acknowledgement files and `blocking` count as in the one-job layout.
  Existing installs keep their layout and storage. The split layout's report stage ignores those settings today
  (follow-up issue to file with a reproduction; the snapshot input is its intended fix). A new `--storybook`
  install gets the same layout. Branch `feat/two-job-default`, rebased onto 10.2.1
  ([pull request #1614](https://github.com/BenSheridanEdwards/StyleProof/pull/1614)).
- [#1592](https://github.com/BenSheridanEdwards/StyleProof/issues/1592) (gap 1), second part: opt-in
  `report-storage: release` (`styleproof-init --storage release`) shows the before and after crops and the Where
  map in the comment: the full report stays a workflow artifact and the images the comment shows are kept on one
  shared pre-release, created and cleaned up by StyleProof; when they cannot be stored, the comment is the artifact
  one plus one line saying why. The default stays `artifact`, because in the one-job layout release storage puts a
  `contents: write` token in the job that runs pull request code; making images the default waits for a layout
  where that job holds no write token. Proved on a real pull request in a private test repository ([pull request #1600](https://github.com/BenSheridanEdwards/StyleProof/pull/1600)). T3 thread:
  [Fresh install shows before and after images in the comment](t3-thread://v2/ff5e723c-72ed-4a43-a941-deab3df7dddc/mcp:4d8b171b-a68d-4488-a2f8-353a5c2fdcb9).
- Report follow-ups, in order: [#1568](https://github.com/BenSheridanEdwards/StyleProof/issues/1568) (from
  the #1561 review: a literal `![` in a code span is read as an image, so a "Shown on" label can stay over a
  group with no image in the text-only comment or the job summary, and two smaller cases),
  [#1546](https://github.com/BenSheridanEdwards/StyleProof/issues/1546),
  [#1533](https://github.com/BenSheridanEdwards/StyleProof/issues/1533) and
  [#1549](https://github.com/BenSheridanEdwards/StyleProof/issues/1549). Found by the #1561 real run and
  reviews, not blocking: [#1559](https://github.com/BenSheridanEdwards/StyleProof/issues/1559) (an unfolded
  chrome section doesn't name the pages it stands for),
  [#1560](https://github.com/BenSheridanEdwards/StyleProof/issues/1560) (in report.html a page's Where caption
  runs into its pair, and a group's notes come before its pairs) and
  [#1563](https://github.com/BenSheridanEdwards/StyleProof/issues/1563) (the "Show the whole page" pairs in a
  folded section don't name their page; reproduces on 10.0.0).
- Release workflow follow-ups, one pull request:
  [#1558](https://github.com/BenSheridanEdwards/StyleProof/issues/1558) (a later push can tag the wrong commit
  when npm has the version but no tag exists) with
  [#1562](https://github.com/BenSheridanEdwards/StyleProof/issues/1562) (narrow the npm-wait comment and assert
  each step's exact `if:`).
- [#1585](https://github.com/BenSheridanEdwards/StyleProof/issues/1585): publish to npm with trusted
  publishing (OIDC), because npm stops direct publishing with 2FA-bypass tokens around January 2027.
  `release.yml` installs npm 11.21.3, publishes with OIDC first and keeps `NPM_TOKEN` as the fallback
  ([pull request #1588](https://github.com/BenSheridanEdwards/StyleProof/pull/1588)). The trusted publisher
  is registered on npmjs.com just before the next release pull request merges, since npm expires one with
  no publish within 2 days.
  Follow-up: after the first release whose log says "published by GitHub Actions", remove
  `NODE_AUTH_TOKEN` and the fallback from the publish step, delete the `NPM_TOKEN` repository secret and
  revoke the token. That also closes two points from the #1588 independent review: the token then no longer
  reaches `npm install` and `npm view` in the step (finding 2), and a protected environment can limit
  `workflow_dispatch`, which can run `release.yml` from any branch (finding 11).
- [#1555](https://github.com/BenSheridanEdwards/StyleProof/issues/1555): a crawl coverage-gap failure ends with
  a misleading "unrecorded failure class (e.g. nondeterminism)" line (found in the 10.0.0 release check; not
  blocking).
- Selective remap follow-up, not blocking: [#1511](https://github.com/BenSheridanEdwards/StyleProof/issues/1511)
  (a project that imports a bundler virtual module can never get a scoped verdict).
  Standing selective-remap rule (from #1484 and #1495): a verdict is scoped only when every input is
  tracked, inside the capture root, read under its own name and declared in plain data (flags,
  `styleproof.affected.json`, or `styleproof.config.json`, never a config that runs code); anything else
  captures every surface and says why in one line.
  The 10.0.0 blockers the independent reviews found are fixed:
  [#1454](https://github.com/BenSheridanEdwards/StyleProof/issues/1454) (#1506),
  [#1455](https://github.com/BenSheridanEdwards/StyleProof/issues/1455) (#1527),
  [#1457](https://github.com/BenSheridanEdwards/StyleProof/issues/1457) (#1515),
  [#1466](https://github.com/BenSheridanEdwards/StyleProof/issues/1466) and
  [#1470](https://github.com/BenSheridanEdwards/StyleProof/issues/1470) (#1542).
- Follow-ups found by the independent reviews, reproduced on main, not blocking: [#1448](https://github.com/BenSheridanEdwards/StyleProof/issues/1448) (a section
  grouped across widths names one width's label), [#1449](https://github.com/BenSheridanEdwards/StyleProof/issues/1449) ("Also in view" names elements with opacity 0),
  [#1450](https://github.com/BenSheridanEdwards/StyleProof/issues/1450) (a recipe on a closed page outside a capture does not say the page is closed) and [#1451](https://github.com/BenSheridanEdwards/StyleProof/issues/1451) (a
  rule moved between stylesheets gets a generic reach error), [#1459](https://github.com/BenSheridanEdwards/StyleProof/issues/1459) (a larger `htmlMaxBytes` can drop
  every image from the HTML report) and [#1460](https://github.com/BenSheridanEdwards/StyleProof/issues/1460) (with `captureReach`, a renderer swap can make an
  unchanged stylesheet count as unreadable), [#1462](https://github.com/BenSheridanEdwards/StyleProof/issues/1462) (reference-style crop
  images inside table cells stay broken in the job summary) and [#1463](https://github.com/BenSheridanEdwards/StyleProof/issues/1463)
  (`affectedSurfaces` arguments that share one custom iterator can hide a CSS Module change),
  [#1464](https://github.com/BenSheridanEdwards/StyleProof/issues/1464) (a comment without an image host drops a
  before/after header when a row keeps text), [#1465](https://github.com/BenSheridanEdwards/StyleProof/issues/1465)
  (a fence inside a list item hides later crop images from the job summary filter),
  [#1467](https://github.com/BenSheridanEdwards/StyleProof/issues/1467) (the job summary drops a line that starts
  with a hosted image, with its text), [#1468](https://github.com/BenSheridanEdwards/StyleProof/issues/1468)
  (a comment without an image host drops compact-row crop links without the crops notice) and
  [#1469](https://github.com/BenSheridanEdwards/StyleProof/issues/1469) ("Also in view" uses resting locations
  for hover and focus crops), [#1480](https://github.com/BenSheridanEdwards/StyleProof/issues/1480) ("Also in view" names a border-colour change the crop's state does
  not draw), [#1481](https://github.com/BenSheridanEdwards/StyleProof/issues/1481) ("Also in view" names a zero-area element) and [#1483](https://github.com/BenSheridanEdwards/StyleProof/issues/1483) (a state crop names a
  resting change that a state override hides).
- Selective remap follow-ups found by the independent reviews of #1484 and #1486, reproduced on main, not
  blocking: `styleproof-affected --base` can miss a change hidden by `assume-unchanged` or `skip-worktree`
  ([#1476](https://github.com/BenSheridanEdwards/StyleProof/issues/1476)), an ignored file the capture serves ([#1477](https://github.com/BenSheridanEdwards/StyleProof/issues/1477)), an unreadable directory ([#1478](https://github.com/BenSheridanEdwards/StyleProof/issues/1478)) or a Git
  clean filter ([#1482](https://github.com/BenSheridanEdwards/StyleProof/issues/1482)); with no merge base it gives a usage error, not `all`
  ([#1479](https://github.com/BenSheridanEdwards/StyleProof/issues/1479)).
- [#1490](https://github.com/BenSheridanEdwards/StyleProof/issues/1490): a text-only PR comment keeps each crop's "Also in view" caption without its state (from the
  #1442 review; reproduces on main, not blocking).
- [#1496](https://github.com/BenSheridanEdwards/StyleProof/issues/1496): the library verdict
  `tryComputeAffectedVerdict` trusts caller-supplied `affected` inputs when the config file is unknown
  (from the #1495 review; reproduces on main; `styleproof-ci` is not affected).
- [#1499](https://github.com/BenSheridanEdwards/StyleProof/issues/1499): `--surfaces` can hang on a named
  pipe (reproduces on main); a `styleproof.affected.json` that only turns selective remap on skipped the
  plain-data checks in CI, which #1504 fixed (from the #1495 review, not blocking).
- Report follow-ups from the #1500 review, reproduced on main, not blocking:
  [#1501](https://github.com/BenSheridanEdwards/StyleProof/issues/1501) (report.json keeps only the first
  missing-crop reason of a section), [#1502](https://github.com/BenSheridanEdwards/StyleProof/issues/1502)
  (an uncompared forced-state section beyond the crop cap says only max-crops) and
  [#1503](https://github.com/BenSheridanEdwards/StyleProof/issues/1503) (the missing-crop reason says no
  screenshots when only one side is missing).

## Waiting

- [#1431](https://github.com/BenSheridanEdwards/StyleProof/pull/1431): Check parent config file permissions through a symlink. The implementation shipped with #1314.

- Change Reach clock-control investigation, parked.

## Done

- [#1633](https://github.com/BenSheridanEdwards/StyleProof/pull/1633) captures pointer-only focus styles without activating controls.

- 2026-12-12: merged [pull request #1627](https://github.com/BenSheridanEdwards/StyleProof/pull/1627) (main
  c30bc1ad8), closing [#1621](https://github.com/BenSheridanEdwards/StyleProof/issues/1621): a capture whose
  server config sets `gracefulShutdown` and fails to start or is not ready in time ends with one line pointing at
  `stdout: 'pipe'`; the servers run exactly as configured. The first attempt held the server's output and was
  dropped after its independent review. Follow-up: [#1632](https://github.com/BenSheridanEdwards/StyleProof/issues/1632)
  (on Windows no server is wrapped, yet only a `gracefulShutdown` config gets the pointer, with a reason that is not
  the real one there; not run on Windows).
- 2026-12-12: merged [pull request #1626](https://github.com/BenSheridanEdwards/StyleProof/pull/1626) (main
  4f9a5d11c), the [#1619](https://github.com/BenSheridanEdwards/StyleProof/issues/1619) follow-up: the generated
  two-job and split workflows use `actions/download-artifact@v8` (Node.js 24) instead of `@v6` (Node.js 20), so their
  report job no longer shows GitHub's Node.js 20 deprecation warning. The repository's own `ci.yml` pins follow in
  their own pull request.
- 2026-12-12: released 10.3.0: merged [pull request #1622](https://github.com/BenSheridanEdwards/StyleProof/pull/1622)
  (main 27384b0ae). npm has `styleproof@10.3.0` (published 2026-12-12), and the `v10` and `v10.3.0` tags point at
  that commit. It ships the two-job install with release storage (#1614), the `policy-dir` input, the
  `--policy-config` flag and the `styleproof-policy` script, the plain-words failed base and red status, the
  right Playwright copy for the browser check and a failed server's own output (#1616, #1620), and the explained
  missing source maps (#1434).
- [#1434](https://github.com/BenSheridanEdwards/StyleProof/pull/1434): Check source-map guidance on the current report layouts.
- 2026-12-10: released 10.1.0: merged [pull request #1597](https://github.com/BenSheridanEdwards/StyleProof/pull/1597)
  (main 727a794da). npm published it with the `NPM_TOKEN` fallback, not trusted publishing: npm names a person
  as its publisher, not GitHub Actions. The #1585 follow-up in In progress still stands.
- 2026-12-10: merged [pull request #1596](https://github.com/BenSheridanEdwards/StyleProof/pull/1596): with
  `mode: advisory`, a spec with no `expected` page list (the default crawl scaffold) passes with one plain
  line naming the pages to declare, instead of failing with `CERTIFICATION_FAILED`; every other mode and every
  second problem fail as before (main 6173f7319; in 10.1.0).
- 2026-12-09: merged [pull request #1595](https://github.com/BenSheridanEdwards/StyleProof/pull/1595): with
  `report-storage: branch`, the PR comment on a private repository shows the before and after crops and the
  Where map, as on a public one ([#1592](https://github.com/BenSheridanEdwards/StyleProof/issues/1592), first
  part; main 96485b46e; in 10.1.0). The rest of gap 1, the default setup, stays open under #1592.
- 2026-12-08: merged [pull request #1561](https://github.com/BenSheridanEdwards/StyleProof/pull/1561): in a
  section folded across pages, each page's Where map and pairs sit under "Shown on <page> @ <width>", and a
  group gets that label only while it shows an image in that output, in report.md, report.html, the PR comment
  and the job summary ([#1544](https://github.com/BenSheridanEdwards/StyleProof/issues/1544); main f6a1f66e6;
  not in 10.0.0). Follow-ups in In progress: #1568, #1559, #1560 and #1563.
- 2026-12-08: merged [pull request #1557](https://github.com/BenSheridanEdwards/StyleProof/pull/1557):
  the release workflow waits up to 10 minutes for npm to show a new version, and a rerun repairs a major
  alias left behind or missing, never moving it back from a newer release
  ([#1554](https://github.com/BenSheridanEdwards/StyleProof/issues/1554),
  [#1552](https://github.com/BenSheridanEdwards/StyleProof/issues/1552); main 1394c3391). Follow-ups in
  In progress: #1558 and #1562.
- 2026-12-08: merged [pull request #1556](https://github.com/BenSheridanEdwards/StyleProof/pull/1556):
  eslint and typescript-eslint move to releases that need `minimatch` 11, so the dependency audit passes
  (main 211e7dc0b).
- 2026-12-08: merged [pull request #1553](https://github.com/BenSheridanEdwards/StyleProof/pull/1553):
  the reusable approve workflow's usage comment and the release comments name `@v10`
  ([#1551](https://github.com/BenSheridanEdwards/StyleProof/issues/1551); main 2af25c7e0).
- 2026-12-08: released 10.0.0: merged [pull request #1550](https://github.com/BenSheridanEdwards/StyleProof/pull/1550)
  (main ae6218ab9; replaces closed [pull request #1315](https://github.com/BenSheridanEdwards/StyleProof/pull/1315)).
  On npm as `latest` since 08:45 UTC; tags `v10.0.0` and `v10` point at ae6218ab9, and the GitHub Release is
  published. The first release run failed after npm accepted the publish, because its 60-second wait for npm
  was too short; the second run tagged and published the release (fixed for later releases by #1557). Closes
  gap 1. Audited on the registry install: see "North-star audit of the released 10.0.0" above.
- 2026-12-08: merged [pull request #1545](https://github.com/BenSheridanEdwards/StyleProof/pull/1545):
  the same change folds across the 🧱 Global chrome tier and a page's own sections, so a page that shares the
  header with others but has its own changes no longer repeats the header sections
  ([#1543](https://github.com/BenSheridanEdwards/StyleProof/issues/1543), the last open 10.0.0 blocker; main
  3fc1c73ab). Follow-ups from its review, not blocking:
  [#1549](https://github.com/BenSheridanEdwards/StyleProof/issues/1549) (one member whose title cannot be combined
  stops a whole different-elements fold; it comes from #1537's fold) and
  [#1546](https://github.com/BenSheridanEdwards/StyleProof/issues/1546) (the Global chrome banner counts change
  groups, not the chrome sections it shows).
- 2026-12-08: merged [pull request #1542](https://github.com/BenSheridanEdwards/StyleProof/pull/1542):
  a grouped visual-first member too tall for one crop is framed by what it paints outside its box (an
  outline or a box-shadow, as a ring or strips), and a member another change partly covers counts by its own
  pixels; every frame main made is kept, byte for byte
  ([#1466](https://github.com/BenSheridanEdwards/StyleProof/issues/1466),
  [#1470](https://github.com/BenSheridanEdwards/StyleProof/issues/1470); main 682a6e96e). Follow-ups, not blocking:
  [#1547](https://github.com/BenSheridanEdwards/StyleProof/issues/1547) (a mirrored sibling's turned-shadow mask can
  hide a neighbour's outline change) and [#1548](https://github.com/BenSheridanEdwards/StyleProof/issues/1548) (an
  outline under a 3D rotate is searched in the wrong place).
- 2026-12-08: merged [pull request #1538](https://github.com/BenSheridanEdwards/StyleProof/pull/1538):
  CLI help and `ReportOptions` comments describe the visual-first default, and the README example and the demo
  are regenerated on it (gap 8; [#1532](https://github.com/BenSheridanEdwards/StyleProof/issues/1532); main
  9ad52b3ff). Follow-up, not blocking: [#1541](https://github.com/BenSheridanEdwards/StyleProof/issues/1541) (the
  README example is Prettier-padded, so not byte for byte the generator's output).
- 2026-12-08: merged [pull request #1540](https://github.com/BenSheridanEdwards/StyleProof/pull/1540):
  each crop and Where-map file is replaced as its own entry, and a `crops` entry linked to a folder elsewhere is
  replaced by a real folder, so a report never writes through a link
  ([#1539](https://github.com/BenSheridanEdwards/StyleProof/issues/1539); main 2de619f32).
- 2026-12-08: merged [pull request #1537](https://github.com/BenSheridanEdwards/StyleProof/pull/1537):
  the same change on different elements on several pages shows once, named for every kind of element, with
  every page's crops (gap 4; [#1512](https://github.com/BenSheridanEdwards/StyleProof/issues/1512); main 0b14f698d).
  Follow-up, not blocking: [#1544](https://github.com/BenSheridanEdwards/StyleProof/issues/1544) (a folded section
  puts the Where maps apart from their pairs, with no page label).
- 2026-12-08: merged [pull request #1527](https://github.com/BenSheridanEdwards/StyleProof/pull/1527):
  a grouped crop cut around its context moves to hold every member on both sides (#1455; main a7bcf9c63).
  Follow-ups, not blocking: [#1534](https://github.com/BenSheridanEdwards/StyleProof/issues/1534) (screenshots of
  different heights) and [#1535](https://github.com/BenSheridanEdwards/StyleProof/issues/1535) (crop budget order).
- 2026-12-08: merged [pull request #1531](https://github.com/BenSheridanEdwards/StyleProof/pull/1531):
  report.md and report.json are written before report.html again, and the fold twin is never written through a
  link (#1529 items 1 and 2; main 82fc8b715). Follow-up, not blocking:
  [#1536](https://github.com/BenSheridanEdwards/StyleProof/issues/1536) (unusual output-folder states).
- 2026-12-08: merged [pull request #1423](https://github.com/BenSheridanEdwards/StyleProof/pull/1423):
  the report defaults to the visual-first layout; `layout: 'legacy'` / `--layout legacy` keeps the previous
  one (main ca2da3340). Follow-ups, not blocking:
  [#1532](https://github.com/BenSheridanEdwards/StyleProof/issues/1532) (CLI help, option comments, test names and
  visual-first assertions for the baseline-failure facts) and
  [#1533](https://github.com/BenSheridanEdwards/StyleProof/issues/1533) (the "On" line omits other widths).
  The README example and the demo were then regenerated on the visual-first layout by #1538.
- 2026-12-08: merged [pull request #1525](https://github.com/BenSheridanEdwards/StyleProof/pull/1525):
  a grouped visual-first section whose members start from different values no longer states one starting
  value (#1453). Follow-up, not blocking: [#1530](https://github.com/BenSheridanEdwards/StyleProof/issues/1530).
- 2026-12-07: merged [pull request #1515](https://github.com/BenSheridanEdwards/StyleProof/pull/1515):
  renaming a conventional wrapper counts its old path as changed, so selective remap re-captures the pages it
  wrapped ([#1457](https://github.com/BenSheridanEdwards/StyleProof/issues/1457); main 7d795f58a).
- 2026-12-07: merged [pull request #1513](https://github.com/BenSheridanEdwards/StyleProof/pull/1513):
  selective remap says a virtual module re-captures every surface, and a test covers the built-in exemption
  (follow-ups to #1510; main 25fa73cb2). A project importing a virtual module still never gets a scoped
  verdict: [#1511](https://github.com/BenSheridanEdwards/StyleProof/issues/1511).
- 2026-12-07: merged [pull request #1519](https://github.com/BenSheridanEdwards/StyleProof/pull/1519):
  the visual-first report folds a change section that renders the same on several pages into one, with an
  "On" line naming every page; report.json and the crops stay one section per page, byte for byte
  (gap 4; main fc83df69c). Follow-ups, not blocking:
  [#1514](https://github.com/BenSheridanEdwards/StyleProof/issues/1514),
  [#1523](https://github.com/BenSheridanEdwards/StyleProof/issues/1523),
  [#1528](https://github.com/BenSheridanEdwards/StyleProof/issues/1528),
  [#1529](https://github.com/BenSheridanEdwards/StyleProof/issues/1529). The same change on different
  elements is [#1512](https://github.com/BenSheridanEdwards/StyleProof/issues/1512) (fixed before 10.0.0 by #1537).
- 2026-12-07: merged [pull request #1524](https://github.com/BenSheridanEdwards/StyleProof/pull/1524):
  selective remap counts a conventional wrapper that is also a surface entry, so a change reaching it
  re-captures every surface; when the wrapper check decides the verdict, the reason names the wrapper. The
  reference's Known limits name [#1520](https://github.com/BenSheridanEdwards/StyleProof/issues/1520),
  [#1521](https://github.com/BenSheridanEdwards/StyleProof/issues/1521) and
  [#1522](https://github.com/BenSheridanEdwards/StyleProof/issues/1522) (not blocking)
  ([#1518](https://github.com/BenSheridanEdwards/StyleProof/issues/1518); main 02b8ef456).
- 2026-12-07: merged [pull request #1517](https://github.com/BenSheridanEdwards/StyleProof/pull/1517):
  selective remap recognises Next wrappers named with a custom `pageExtensions` (`pages/_app.page.tsx`,
  `app/layout.page.tsx`) by where Next looks for them, reading no config
  ([#1516](https://github.com/BenSheridanEdwards/StyleProof/issues/1516); main 8b980f1e6).
- 2026-12-07: merged [pull request #1510](https://github.com/BenSheridanEdwards/StyleProof/pull/1510):
  an import the graph could not resolve gives `all`, and the recipe passes `--ts-config`
  ([#1508](https://github.com/BenSheridanEdwards/StyleProof/issues/1508); main 829cb15bc).
- 2026-12-07: merged [pull request #1507](https://github.com/BenSheridanEdwards/StyleProof/pull/1507):
  a graph name with a `:` gives `all`
  ([#1505](https://github.com/BenSheridanEdwards/StyleProof/issues/1505); main 068335336).
- 2026-12-07: merged [pull request #1506](https://github.com/BenSheridanEdwards/StyleProof/pull/1506):
  one "Show the CSS" toggle per visual-first section, each row once
  ([#1454](https://github.com/BenSheridanEdwards/StyleProof/issues/1454); main e02935849).
- 2026-12-07: merged [pull request #1504](https://github.com/BenSheridanEdwards/StyleProof/pull/1504):
  selective remap re-captures every surface when a graph name is not the one plain path to its file (a
  `..`, `.` or empty segment, a backslash, or a spelling other than the one on disk), and
  `styleproof.config.json` gets the plain-file checks whenever an input in effect comes from it
  ([#1497](https://github.com/BenSheridanEdwards/StyleProof/issues/1497),
  [#1498](https://github.com/BenSheridanEdwards/StyleProof/issues/1498); main d634ae318).
- 2026-12-07: merged [pull request #1500](https://github.com/BenSheridanEdwards/StyleProof/pull/1500):
  report.json keeps why a visual-first section has no crop, and names its page when no Where map is shown
  (a #1423 blocker; main f659737ab).
- 2026-12-07: merged [pull request #1495](https://github.com/BenSheridanEdwards/StyleProof/pull/1495): CI
  selective remap follows the same strict rule as `styleproof-affected --base`, selective-remap inputs come
  only from plain data (`styleproof.affected.json`), and graph paths with a symlink or an absolute path
  give `all` ([#1485](https://github.com/BenSheridanEdwards/StyleProof/issues/1485),
  [#1491](https://github.com/BenSheridanEdwards/StyleProof/issues/1491),
  [#1492](https://github.com/BenSheridanEdwards/StyleProof/issues/1492),
  [#1494](https://github.com/BenSheridanEdwards/StyleProof/issues/1494); main cf415b90a).
- 2026-12-07: merged [pull request #1447](https://github.com/BenSheridanEdwards/StyleProof/pull/1447): the
  tracker records #1435 and #1438, links open work and lists the 10.0.0 blockers (main 11818668e).

- 2026-12-07: merged [pull request #1484](https://github.com/BenSheridanEdwards/StyleProof/pull/1484):
  `styleproof-affected --base` re-captures every surface with a reason when a capture input it checks
  cannot be compared with the base (a missing merge base is still a usage error,
  [#1479](https://github.com/BenSheridanEdwards/StyleProof/issues/1479))
  ([#1446](https://github.com/BenSheridanEdwards/StyleProof/issues/1446),
  [#1487](https://github.com/BenSheridanEdwards/StyleProof/issues/1487),
  [#1488](https://github.com/BenSheridanEdwards/StyleProof/issues/1488); main a0d5504fc).

- 2026-12-07: merged [pull request #1493](https://github.com/BenSheridanEdwards/StyleProof/pull/1493): the
  Action's job summary step falls back instead of failing the run when its rewrite fails
  ([#1489](https://github.com/BenSheridanEdwards/StyleProof/issues/1489); main 394297f1f).

- 2026-12-07: merged [pull request #1486](https://github.com/BenSheridanEdwards/StyleProof/pull/1486): a changed
  file outside the capture root is never read as the package's file of the same name
  ([#1445](https://github.com/BenSheridanEdwards/StyleProof/issues/1445); main b889eb9ab).

- 2026-12-07: merged [pull request #1442](https://github.com/BenSheridanEdwards/StyleProof/pull/1442):
  "Also in view" names each changed element once, groups same-named ones, names a state-only change only
  under its state's crop, and "1 of N" counts elements with the same selector and text (gap 6, names and
  counts; main 34085478d).

- 2026-12-07: merged [pull request #1472](https://github.com/BenSheridanEdwards/StyleProof/pull/1472): a PR
  comment without an image host keeps each Where caption and says once that the crops are in the full
  report ([#1452](https://github.com/BenSheridanEdwards/StyleProof/issues/1452); main 3c73ef8d4).

- 2026-12-07: merged [pull request #1456](https://github.com/BenSheridanEdwards/StyleProof/pull/1456): the
  visual-first PR comment carries every change section, and the job summary drops crop images it cannot
  show (gap 7; main 5b8e90dbc).

- 2026-12-07: merged [pull request #1432](https://github.com/BenSheridanEdwards/StyleProof/pull/1432): one-shot route mocks are scoped to their capture
  (main 6ff8e8359).

- 2026-12-07: merged [pull request #1443](https://github.com/BenSheridanEdwards/StyleProof/pull/1443): with
  `captureReach`, the self-check ignores stale stylesheet handles after navigation and names real reach
  differences (gap 9; main 133b07e45).

- 2026-12-07: merged [pull request #1440](https://github.com/BenSheridanEdwards/StyleProof/pull/1440): a
  changed group too tall for one crop frames one visible changed member, and the Where map marks them all
  (a #1423 blocker; main add062312).

- 2026-12-07: merged [pull request #1430](https://github.com/BenSheridanEdwards/StyleProof/pull/1430): through
  the CLI and CI, any changed `.module.*` stylesheet re-captures every surface (#1413; main 808b9cd10). #1463
  tracks one library edge case it leaves: an Array subclass whose iterator shares one cursor.

- 2026-12-07: merged [pull request #1439](https://github.com/BenSheridanEdwards/StyleProof/pull/1439): an
  undrawn border colour that follows `color` is shown as `(follows color)`, not as its own change (gap 5;
  main 147887125).

- 2026-12-07: merged [pull request #1441](https://github.com/BenSheridanEdwards/StyleProof/pull/1441): the
  visual-first HTML report embeds structure and content crops (a #1423 blocker; main 3e461d4e9).

- 2026-12-07: merged [pull request #1444](https://github.com/BenSheridanEdwards/StyleProof/pull/1444): generated
  capture specs show a commented `productState` example (gap 10; main 1ad7eb1b1).

- 2026-12-07: merged [pull request #1461](https://github.com/BenSheridanEdwards/StyleProof/pull/1461): the
  residual-naming test asserts bounded work instead of CPU time ([#1458](https://github.com/BenSheridanEdwards/StyleProof/issues/1458); main 9b6be8fe0).

- 2026-12-07: merged [pull request #1438](https://github.com/BenSheridanEdwards/StyleProof/pull/1438): the
  visual-first summary gives one change count (gap 3; main e72d8f3ca).

- 2026-12-06: merged [pull request #1435](https://github.com/BenSheridanEdwards/StyleProof/pull/1435): this
  audit record and [ADR 0011](.agents/decisions/0011-north-star-open-report-decisions.md) (main c1306d13b).

- 2026-12-06: merged [pull request #1437](https://github.com/BenSheridanEdwards/StyleProof/pull/1437):
  visual-first HTML captions read "Before while hovered" instead of "Beforewhile hovered" (gap 6, caption
  part; main 5c5e70db4).

- 2026-12-06: merged [pull request #1436](https://github.com/BenSheridanEdwards/StyleProof/pull/1436):
  cross-spawn 7.1.2, so `pnpm audit --audit-level=high` passes again in CI (main 2e60927b3).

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
