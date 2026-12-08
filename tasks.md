# Tasks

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
2. **The report users get is the legacy layout** ("What the report contains"). On `main`, visual-first
   is an internal library option; the CLI rejects `--layout` and the Action posts the legacy report.
   Fix: [pull request #1423](https://github.com/BenSheridanEdwards/StyleProof/pull/1423).
3. **Visual-first summary contradicts itself** ("Summary first"). The headline says `9 changes to review`,
   the next line says `2 distinct changes (20 computed-style difference(s) …)`.
4. **One change gets one section per page** ("One change = one section"). When a change is identical on
   two pages but the pages' other findings differ, it repeats once per page: here the logo and nav-link
   changes each get two sections, and the primary-button change is split into "Get started button" and
   "Choose buttons". The headline counts the sections (9), not the changes.
5. **Phantom border-colour finding** ("Actionable", "`currentColor` followers"). A link with no border
   reports `border-color` as its own change and the sentence says "changes border colour"; it only
   follows `color`.
6. **Visual-first section defects** ("Clean evidence", "CSS behind Show the CSS"): state sections show
   both the legacy "Show all N property changes" table and "Show the CSS"; one section has two
   "Show the CSS" toggles; the HTML label reads "Beforewhile hovered"; "Also in view" gives the two
   different nav links (Home, Pricing) the same indistinguishable label `a.nav-link (Nav links)`;
   "1 of 2 Get started buttons" when the page has one.
   Also: the "Choose buttons" section lists the identical padding and background-colour rows twice under
   one "Show the CSS"; a fix for the duplicate tables and toggles must cover this case too.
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
8. **README and demo show the legacy report.** `docs/demo/**`, `docs/readme/live-report/**` and the
   README sample need regenerating after gap 2.
9. **Summary has no changed-CSS-rule count** ("Summary first … and changed CSS rules"). The count needs
   `captureReach: true`, which `styleproof setup` does not turn on, so a fresh setup never shows it.
   Turning it on is not enough yet: on the audit app, `captureReach: true` fails the self-check on every
   surface ("served CSS reach evidence changed or is missing") on every run, and the capture is discarded.
10. **Setup does not help an adopter declare product state** ("Product-state warning"). The warning is
    right when identity is unproven, but the generated crawl spec has no `productState` placeholder or
    pointer, so a new adopter's paired captures stay unproven until they find
    `docs/product-state-comparability.md` themselves.
11. **Review-gate approval is unproven on a hosted run** ("Two modes"). This repository's live dogfood
    runs in advisory mode, and no recorded run shows a reviewer's tick turning the `StyleProof` status
    green. Needs a consumer repository run with `require-approval: true`.

## Queued

- Gap 8: after #1423 merges, drop the `layout: 'legacy'` pins in `scripts/demo-report.mjs` and
  `scripts/live-readme-report.mjs`; make the README generator rewrite `<img src="crops/…">` paths as
  well as Markdown `(crops/…)` links, and build the README sample with `reportCommentSummary` so it
  shows what the PR comment carries, not the whole report; update the demo freshness test
  (`test/demo-report.test.mjs`), whose CSS-only check edits a literal only the legacy HTML has; then
  regenerate the demo and README report.
- Release 10.0.0 (replaces closed [pull request #1315](https://github.com/BenSheridanEdwards/StyleProof/pull/1315)).
  Before the release pull request merges (merging the version bump publishes): visual-first is the
  default on `main`; `[Unreleased]` moves into a dated `[10.0.0]` section; `npm pack` of the release
  head installs in a fresh project outside the repository and passes a real capture, compare and
  report; if a gate file changes, `enforcement-approval` is signed off as `BenSheridanEdwards` on the
  release head (ADR 0008; the Chief of Staff gives it for Ben only when the change keeps or tightens a check). After publishing:
  install `styleproof@10.0.0` from npm in a fresh folder and rerun this audit.
- File the follow-up issues: QA3-02, QA3-03, RV5-06, RV5-08, QA11-01; the
  [pull request #1317](https://github.com/BenSheridanEdwards/StyleProof/pull/1317) nits and the missing
  `--version` flag (`styleproof --version` still exits 2); visual-first QA15-02 and QA15-03; the `png.ts`
  crop size after 10.0.0. Already filed: the large-page render slowdown (#1329), artifact storage (#1418).
- Open pull requests from earlier work, triaged 6 Dec: #1429, #1433 and #1434 wait until after 10.0.0. Each
  needs a rebase. Their last CI runs (November) failed the dependency audit on `picomatch@4.0.5`. That audit
  passes on today's `main`, so the rebase reruns it. #1431 (config-file trust, draft) gets a rebase and review after the report work.
- [Issue #1313](https://github.com/BenSheridanEdwards/StyleProof/issues/1313): verify the identity fix on the release commit.
- [Issue #1324](https://github.com/BenSheridanEdwards/StyleProof/issues/1324): counted-clause wording, after 10.0.0.
- [Issue #1319](https://github.com/BenSheridanEdwards/StyleProof/issues/1319): GitHub ignores `.gitattributes` `merge=union` for `CHANGELOG.md`.
- Docs pass after 10.0.0 work settles: selective remap's `git diff --no-relative` needs Git 2.28 or later, so
  say the minimum Git version where the docs list requirements (from the #1430 review).
- [Issue #1473](https://github.com/BenSheridanEdwards/StyleProof/issues/1473): draw the Where map for a single
  changed element with no before/after pair, as for a group (from the #1440 review; not blocking).
- [Issue #1471](https://github.com/BenSheridanEdwards/StyleProof/issues/1471): the PR comment drops a
  paragraph after an unfinished image label (reproduces on main; not blocking).
- [Issue #1474](https://github.com/BenSheridanEdwards/StyleProof/issues/1474): a test that detaches only a
  child frame, so the reach self-check's `Page.frameDetached` path is covered (from the #1443 review; not blocking).

## In progress

- [Issue #1455](https://github.com/BenSheridanEdwards/StyleProof/issues/1455) (blocks 10.0.0): a grouped crop that fits in
  one crop holds every member on both sides when the crop cut around its context would leave one out. Branch
  `fix/report-group-crop-context-trim`.
- Gap 9, follow-up: turning `captureReach` on in setup, now that #1443 has merged.
- [#1512](https://github.com/BenSheridanEdwards/StyleProof/issues/1512) (blocks 10.0.0), the same change on
  different elements on two pages: branch `fix/report-fold-different-elements`, built on #1519 and merged with
  main. Folds sections one page would group (same selector label, change, size and sentence apart from the
  elements) into one named for every kind of element, with every page's crops.
  Review round 1: each budgeted output now falls back to the identical-only fold before the unfolded one.
  Review round 2: the identical-only twin is offered only when uncut; a reference from main fc83df69c pins it.
  Review round 3: the identical-only twin replaces its entry (never written through a hard link).
- [#1543](https://github.com/BenSheridanEdwards/StyleProof/issues/1543) (blocks 10.0.0), the same change on a
  shared template and on another page splits into a chrome section and a page section: branch
  `fix/report-fold-across-chrome`. Both folds now run across the chrome tier: identical copies fold into the
  chrome section, and a different-elements fold with a chrome section lands outside the chrome tier.
- Selective remap follow-up, not blocking: [#1511](https://github.com/BenSheridanEdwards/StyleProof/issues/1511)
  (a project that imports a bundler virtual module can never get a scoped verdict).
  Standing selective-remap rule (from #1484 and #1495): a verdict is scoped only when every input is
  tracked, inside the capture root, read under its own name and declared in plain data (flags,
  `styleproof.affected.json`, or `styleproof.config.json`, never a config that runs code); anything else
  captures every surface and says why in one line.
  Also blocking, found by the independent reviews and reproduced on main: [#1454](https://github.com/BenSheridanEdwards/StyleProof/issues/1454) (two "Show the CSS" disclosures for
  one element; fixed by the gap 6 branch), [#1455](https://github.com/BenSheridanEdwards/StyleProof/issues/1455) (a grouped crop widened for context can cut a member
  out of the Before crop) and [#1457](https://github.com/BenSheridanEdwards/StyleProof/issues/1457) (renaming a
  conventional wrapper loses the pages it wrapped, so selective remap can reuse their stale maps),
  [#1466](https://github.com/BenSheridanEdwards/StyleProof/issues/1466) (a grouped crop misses a change painted
  outside the border box, such as an outline or box-shadow) and
  [#1470](https://github.com/BenSheridanEdwards/StyleProof/issues/1470) (a grouped crop falls back to an empty
  frame when every member is partly overlapped by another change).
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

- Change Reach clock-control investigation, parked.

## Done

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
  Before 10.0.0: regenerate the README example and the demo on the visual-first layout.
- 2026-12-08: merged [pull request #1525](https://github.com/BenSheridanEdwards/StyleProof/pull/1525):
  a grouped visual-first section whose members start from different values no longer states one starting
  value (#1453). Follow-up, not blocking: [#1530](https://github.com/BenSheridanEdwards/StyleProof/issues/1530).
- 2026-12-07: merged [pull request #1519](https://github.com/BenSheridanEdwards/StyleProof/pull/1519):
  the visual-first report folds a change section that renders the same on several pages into one, with an
  "On" line naming every page; report.json and the crops stay one section per page, byte for byte
  (gap 4; main fc83df69c). Follow-ups, not blocking:
  [#1514](https://github.com/BenSheridanEdwards/StyleProof/issues/1514),
  [#1523](https://github.com/BenSheridanEdwards/StyleProof/issues/1523),
  [#1528](https://github.com/BenSheridanEdwards/StyleProof/issues/1528),
  [#1529](https://github.com/BenSheridanEdwards/StyleProof/issues/1529). The same change on different
  elements is [#1512](https://github.com/BenSheridanEdwards/StyleProof/issues/1512) (blocks 10.0.0).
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
