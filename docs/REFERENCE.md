# StyleProof reference

The long-form contract behind the README: gate states, coverage ownership, surface declaration, determinism, crawl reach, optional layers, and the full CLI/config/Action tables. Start with the [README](../README.md); come here when you need the exact rule.

## See the gate work

### Comment states

A StyleProof pull-request comment is a trust state, not a score. Reviewer
approval can clear only `STYLE_REVIEW_REQUIRED`. Each state appears once.

| State                              | What the comment means                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Approval box                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `NO_REVIEWABLE_STYLE_CHANGES`      | Captured computed styles match. Content/structure may still be advisory.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Hidden. Check is green.                    |
| `STYLE_REVIEW_REQUIRED`            | Reviewable style or new-surface evidence exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Shown. One tick signs off this commit.     |
| `INVENTORY_REMOVAL_UNACKNOWLEDGED` | A navigable affordance disappeared without a reasoned exclusion.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Hidden. Approval cannot clear it.          |
| `DATA_RESIDUE_UNACKNOWLEDGED`      | A data-boundary request failed during capture, so a fallback branch was certified.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Hidden. Approval cannot clear it.          |
| `CERTIFICATION_FAILED`             | Coverage, determinism, or report/diff consistency evidence is incomplete (not a recapture failure).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Hidden. Approval cannot clear it.          |
| `PARTIAL_BASELINE`                 | Named surface+SHA failed on the **base** bundle (Action copy interpolates the receipt). Not a recapture failure. Head Soft-pass HOLD partials (survivors published, job stays red) are compared rather than SKIPPED; they stay red via incomplete coverage / certification — Soft-pass HOLD, never soft-green. A base failure for a surface the base commit never declared (under `--spec-ref` the head harness runs on base) is not counted: when git shows the head harness (the spec found in the head tree whose bytes match the head manifest's `specHash`, and its directory) declares `key: '<name>'`, the base harness never mentions `<name>`, and the head captured it, the surface is reviewed as new (`STYLE_REVIEW_REQUIRED`) and listed in `undeclaredOnBase`. Any missing or failed git evidence keeps it here. | Hidden. Repair those surfaces on that SHA. |
| `DEGRADED_BASELINE`                | `base-capture-failed=true`: the base could not be captured. This state ranks first: with no base nothing was compared, so no removal or other comparison result can be judged. The comment, report and job summary say so and where its log shows why, list no page or story as new, and still show the head's own failed data requests (the comment names the first ten and says how many more the report artifact names). The job fails in every mode; the status is red wherever the mode sets one.                                                                                                                                                                                                                                                                                                                         | Hidden. Not a comparison.                  |
| `REPORT_PUBLICATION_FAILED`        | The report artifact upload, report-branch publish, comment, or status delivery failed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Hidden. Delivery failed.                   |

#### Who may tick the box

A sign-off needs write access **and** a login other than the pull request
author's. `styleproof-approve.yml` refuses a self-approval: it unticks the box,
leaves the `StyleProof` status red with `Needs a reviewer other than @author`,
and replies once on the pull request. The rule holds however the author reaches
a ticked box — including editing a comment a reviewer already ticked, which
would otherwise transfer the sign-off to the editor.

Two things stay allowed. The author may always **untick**, because withdrawing a
sign-off only moves the gate red. And a solo repository may opt in by setting
`STYLEPROOF_ALLOW_SELF_APPROVAL: 'true'` in
[`example/styleproof-approve.yml`](../example/styleproof-approve.yml). It is
`'false'` by default, and any other value refuses, so a typo fails closed.

Approval is bound to the canonical bot publication and its immutable `STYLE_REVIEW_REQUIRED` machine verdict, not comment markers alone. **Private-repository rollout is blocked until `contents: read` is explicitly approved for the separate approval workflow.** This patch leaves permissions unchanged. See [approval binding](report-delivery-contract.md#approval-binding).

### Certified clean

[![A GitHub-rendered StyleProof report with complete coverage, proven determinism, unchanged inventory, no data residue, and no reviewable computed-style changes](readme/check-clean.png)](readme/certified-clean-report.md)

This report earns every green claim: the registered surface was captured, both
base and head passed the self-check, the navigable set stayed intact, no failing
data boundary was captured, and no reviewable computed-style or forced-state
change was detected among semantically matched elements.

### Review required: approve the visual changes

![An actual StyleProof GitHub PR comment showing detected computed-style and state changes with the unchecked Approve all changes control](readme/check-review-required.png)

This is the normal feature-work state, captured from an actual production pull
request with repository details cropped out. StyleProof has found reviewable
visual changes and kept the check red. A reviewer ticks **Approve all changes**
to sign off that commit. Any later push that changes the evidence reopens the
gate.

Below the headline count, the comment lists **What changed**. Each one-sided
surface gets a row with its status. Each change gets a row that names up to
five elements and what happened to them, and counts the rest as
`+N more element(s)`. Elements with the same name and the same change share one
entry, marked `×N`. After ten rows, `…and N more changes` counts what is left.
`report.json` records the same rows under `digest`, as
`{ surface, status, otherSurfaces?, chrome?, elements: [{ name, phrase, count? }], more }`.
The key is present only when there is at least one row.

### A safety policy blocks

[![A real StyleProof GitHub comment blocking an unacknowledged navigation removal](readme/check-blocked.png)](https://github.com/BenSheridanEdwards/StyleProof/pull/284#issuecomment-4984031529)

An unacknowledged navigation removal cannot be waived as a visual change. Repair
it or acknowledge it in policy. The approval box cannot clear it.

## Enterprise fit

- **Auditable decisions.** Every approval is tied to a commit and a report with
  the rendered evidence behind the decision.
- **Fail-closed safety rails.** Coverage gaps, unproved determinism, removed
  navigation, failed data boundaries, and incompatible captures stay explicit.
- **No StyleProof-hosted service.** The CLI, Action, maps, reports, and approval
  workflow run in your repository and GitHub environment.
- **Framework and styling agnostic.** Tailwind, CSS Modules, Sass,
  styled-components, design systems, and inline styles resolve to the same
  browser-computed contract.
- **Adopt without a rewrite.** Start with discovered routes or rendered links,
  then add high-value states such as open dialogs, tabs, loading views, and
  responsive breakpoints.

## Map transport and the never-commit guards

Capture directories recognize only `<key>@<width>.json` and `<key>@<width>.json.gz`
map filenames (a nonempty key and integer width). Other JSON files are ignored.
Writing diff or audit JSON beside captures changes the directory's evidence digest
for later diff or report runs; keep outputs outside capture folders when matching evidence receipts.

Maps travel as **workflow artifacts** (the default scaffold) or via the SHA-keyed
`styleproof-maps` branch (opt in with `--storage branch`) — **never as files
committed to the PR branch**. Committed maps show up as changed files in every
review, and because every PR writes the same paths, each merge forces every other
open PR to rebase. `.styleproof/`, `stylemaps/`, and `__stylemaps__/` are
gitignored to keep that door shut.

**Never-commit guards.** `styleproof-init` writes gitignore entries for all map
artifact patterns (current and legacy) and scaffolds
`.github/workflows/styleproof-lint-artifacts.yml`, which fails the PR if map
artifacts slip through a misconfigured `.gitignore` or `git add -f`. For a local
pre-commit hook, add this to your `.pre-commit-config.yaml`:

```yaml
- repo: local
  hooks:
    - id: no-styleproof-maps
      name: Block committed StyleProof maps
      entry: bash -c 'git diff --cached --name-only | grep -qE "\.json\.gz$|styleproof-manifest\.json$|^\.styleproof/|^stylemaps/|^__stylemaps__/" && echo "Error: StyleProof maps must not be committed" && exit 1 || exit 0'
      language: system
      pass_filenames: false
```

## Map-restore hit observability (Soft-pass HOLD)

When `styleproof-ci` (or standalone `styleproof-map --restore`) decides whether a
side is an exact map-store hit, an ancestor reuse, or a cold miss, it emits **one
greppable line** on stderr. Format is stable for consumer Visual / CI watchers:

```text
styleproof: map-restore side=base sha=<full-sha> base_hit=exact
styleproof: map-restore side=base sha=<requested-sha> base_hit=ancestor ancestor_reuse_from=<ancestor-sha>
styleproof: map-restore side=base sha=<full-sha> base_hit=miss cold_reason=<enum>
```

`base_hit` is the restore-decision vocabulary (`exact` | `ancestor` | `miss`) for
either side (`side=base` or `side=head`). Soft-pass HOLD: these lines are
**observe only** — they never soft-green, skip-as-pass, or weaken gates.

### `cold_reason` enum

| Value                       | Meaning                                                                                                               |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `no_bundle`                 | No cached bundle for this SHA (or corrupt / missing manifest).                                                        |
| `compat_mismatch`           | A bundle exists for the SHA but not for this compatibility key.                                                       |
| `store_unreachable`         | Transient map-store / network fault (restore CLI exit ≠ 4).                                                           |
| `branch_missing`            | The map-store branch does not exist on the remote.                                                                    |
| `no_store`                  | `--no-store` — restore probes skipped; both sides captured in-job.                                                    |
| `dirty`                     | Reserved / dirty-tree refusal path.                                                                                   |
| `ancestor_none_stored`      | Exact miss; no stored first-parent ancestor in the walk.                                                              |
| `ancestor_relevant_changes` | Nearest stored ancestor exists, but capture-relevant paths changed.                                                   |
| `ancestor_disabled`         | Ancestor reuse opted off (`STYLEPROOF_ANCESTOR_BASELINE=0` / config).                                                 |
| `ancestor_spec_ref`         | Ancestor reuse skipped because `--spec-ref` overlays the base spec.                                                   |
| `ancestor_error`            | Ancestor planner / restore threw; fail-safe fell back to capture.                                                     |
| `opt_in_selective_off`      | Emitted on selective full path when opt-in is OFF (env/config fail-closed). Observe-only under Soft-pass HOLD (#775). |
| `selective_all`             | Emitted when selective cannot narrow (`verdict === 'all'` / unbounded). Observe-only under Soft-pass HOLD (#775).     |
| `forced_recapture`          | Explicit forced cold path.                                                                                            |

Grep examples: `base_hit=exact`, `base_hit=ancestor`, `cold_reason=`. Existing
`$GITHUB_OUTPUT` keys (`base-hit`, `base-restored-from-ancestor`) are unchanged.

Selective remap decisions also emit an adjacent observe-only line when the plan
is full for the two reasons above (free-text `selective remap: ON/OFF` lines stay):

```text
styleproof: selective-remap cold_reason=opt_in_selective_off
styleproof: selective-remap cold_reason=selective_all
```

Soft-pass HOLD: these do **not** clear Soft-pass, prove selective remap, or
advance RECEIPT AC5 — greppable honesty only.

## Wire it by hand instead (optional)

`styleproof-init` scaffolds the workflow set for the scaffold mode you pick —
one `pull_request` workflow with a read-only capture job and a report job that
never checks out the repository by default (see
**[The two-job layout](#the-two-job-layout)**); one job under `--workflow single`;
a read-only capture job plus a trusted `workflow_run` report job under
`--workflow split`; and the
`styleproof-approve.yml` handler under `--mode review-gate`. GitHub only runs
`issue_comment` workflows from the default branch, so the checkbox goes live the
moment you merge the init PR — no manual copy. If you wire it by hand instead,
capture both sides in one job (`--no-store`) or restore or capture two dirs
against the map-store branch, then use the Action on those dirs:

```yaml
# .github/workflows/styleproof.yml — default single-job shape
- uses: actions/checkout@v7
  with:
    fetch-depth: 0
# One command: capture base and head in this job — no store, no upload.
- id: maps
  run: npx styleproof-ci --base "${{ github.event.pull_request.base.sha }}" --head "${{ github.event.pull_request.head.sha }}" --base-dir __stylemaps__ --no-store
- uses: BenSheridanEdwards/StyleProof@v10
  with:
    baseline-dir: __stylemaps__/base
    fresh-dir: __stylemaps__/head
    base-capture-failed: ${{ steps.maps.outputs.base-capture-failed }}
    mode: advisory # advisory | certify | review-gate
```

With `--storage branch` instead, drop `--no-store`: `styleproof-ci` restores
both exact-SHA maps from `styleproof-maps`, or captures-and-publishes on a miss
(cold base rebuild under the head's exact release, HAR replay for the head).
The generated workflow also adds a `publish-base` job. On every push to the
default branch it installs Chromium and runs
`styleproof-map --sha "$GITHUB_SHA" --upload` with `contents: write`, so a pull
request based on that commit restores its base map by SHA. The job runs only
merged code. Workflow triggers cannot read the default branch from
context, so init records it in the scaffold marker (`branch=<name>`, read from
`origin/HEAD`, else `main`). Edit that value and run `styleproof-init --upgrade`
to change it.

A note on the base commit, because it surprises people: `github.event.pull_request.base.sha` is the base branch tip **as of the PR's last sync** (open/synchronize), not the base branch's current tip or the merge target. That is by design and it is the commit you want: it names the base your branch actually diverged from, so the restored base map matches the code your change is diffed against. A stale-but-consistent base beats a moving one — comparing against a base tip your branch has never seen would attribute other people's merged changes to your PR. Updating the branch (merge or rebase, which fires `synchronize`) refreshes it.

Only for this hand-wired path: copy [`example/styleproof-approve.yml`](https://github.com/BenSheridanEdwards/StyleProof/blob/main/example/styleproof-approve.yml) to `.github/workflows/` **on your default branch** (GitHub only runs `issue_comment` workflows from there, so the approval checkbox is inert until it's merged). `styleproof-init` writes this file for you, so you can skip this step if you used it.

The supported adopter contract is that **thin caller**: `styleproof-init` writes `.github/workflows/styleproof-approve.yml` calling `BenSheridanEdwards/StyleProof/.github/workflows/styleproof-approve-reusable.yml@v10`. StyleProof dogfoods the same shape in [`.github/workflows/styleproof-approve.yml`](../.github/workflows/styleproof-approve.yml), pinned to `@main` so self-hosting tracks the default-branch reusable. The dogfood stub does not set `require-approval` and does not change certify or advisory evidence. Reviewer ticks on StyleProof PRs stay inert until a live advisory workflow enables `require-approval`. How to approve those findings, when they exist, is in [CONTRIBUTING.md](../CONTRIBUTING.md#approving-styleproof-dogfood-findings).

The reusable workflow also accepts `status-context` (default `StyleProof`),
`allow-self-approval` (default `false`), and `comment-marker` (default
`<!-- styleproof-report -->`). Match `comment-marker` to the Action instance
so approval selects that instance's comment and report artifact. In the standalone
example, set `STYLEPROOF_COMMENT_MARKER` to the same value.

The approve job runs on `ubuntu-latest` by default. GitHub-hosted runners bill the calling repository, so a private repository with no Actions minutes, or one behind a billing or spending-limit block, never starts the job and the tick does nothing. Pass the runner your CI already uses through the reusable workflow's `runs-on` input: one label, or a JSON array of labels.

```yaml
jobs:
  approve:
    uses: BenSheridanEdwards/StyleProof/.github/workflows/styleproof-approve-reusable.yml@v10
    with:
      runs-on: '["self-hosted", "linux"]'
    secrets:
      token: ${{ secrets.GITHUB_TOKEN }}
```

**Fork and Dependabot PRs?** Their `GITHUB_TOKEN` is read-only for the whole
run, so neither a single `pull_request` job nor the default layout's report job
can publish the comment or status; the job output says so in one line. The `--workflow split`
scaffold separates untrusted capture from the trusted report job — see
**[Forks and Dependabot](#forks-and-dependabot)**. Fork verdicts are advisory
and need a maintainer's approval to turn green. The opt-in `--storage branch`
cache-first flow is faster for same-repo teams because the `publish-base` job
publishes each default-branch commit's map, so pull requests restore the base
map instead of capturing it.

**Want to skip work safely?** Skip the **whole** StyleProof workflow only for
changes that cannot affect rendered output, such as docs-only edits, using your
CI provider's native path filters. Do not skip individual surfaces from a
StyleProof run based on a changed-file guess: shared CSS, tokens, resets,
themes, layout primitives, and runtime styling can repaint any surface, and a
missed surface would certify green without being measured. If you want faster
feedback, order the highest-signal surfaces first in your spec, but still let
the full sweep finish before treating the gate as passed.

```yaml
on:
  pull_request:
    paths-ignore:
      - '**/*.md'
      - 'docs/**'
      - '.github/ISSUE_TEMPLATE/**'
```

## What the PR gets

On every PR, StyleProof posts a small summary comment that links to the committed
full report. GitHub comments cannot carry the crops, so the link is a product
limit, not a design choice. The README inlines that same report. The report
groups each distinct visual change with:

- before/after crops from the same page rectangle;
- highlighted crops that box the changed element;
- a plain-English summary such as `columns: 2 -> 3` or
  `background brand-cyan -> brand-amber`;
- the exact computed CSS properties that changed.

In review-gate mode, one **Approve all changes** checkbox turns the `StyleProof`
status green for that commit. Clean runs still leave a receipt: `No visual
changes detected.` New surfaces are shown as new baselines and require approval;
coverage gaps are handled by `expected`. **Visible** element additions and
removals inside an existing paired surface elevate to review-required
(`STYLE_REVIEW_REQUIRED`) with before/after crops when content comparison is
enabled. Invisible/zero-size DOM churn, retags, and pure text stay in the
opt-in advisory content section.

### What a report looks like

New pages, states, and surfaces appear before element-level changes. Existing
surfaces render one distinct change per section, with aligned crops, truthful
annotations, a one-line summary, and exact properties under a toggle.

Headline counts cover **matched-element restyles** ("N computed-style
difference(s)") and interaction-state differences. One-sided DOM structure has
no like-for-like style baseline for _style_ certification, but a **visible**
added or removed element on a paired surface is review-required on its own
(Approve clears it with other reviewable changes). The report and the PR comment
name them and their pages under the count, as they name a restyled element
("The Rows link was added on `index` at 1280px wide."), and drop that list first
when a size limit would cut anything else. Turn on `--include-content`
to render crops for copy and structure; invisible/zero-size churn, retags, and
pure text stay advisory.

CSSOM resolves layout-dependent values to pixels. StyleProof also records the
browser's CSS Typed OM computed value, so an `auto` margin or percentage width
can move with surrounding content without being mistaken for a stylesheet
change. If the computed value itself changes — including a deliberate `width`,
`margin`, colour, font, grid, or state change — it remains a blocking finding.

Tiny changes also receive a magnified crop. Structural matching avoids painting
an unchanged shifted subtree as changed, while ambiguous duplicate elements stay
explicit rather than receiving invented provenance.

**[Open the full generated report](demo/report.md)** ([`report.html`](demo/report.html) — download and open for the rendered page).
The fixture includes a
new surface, two real restyles, an added element, and a structural insertion.
With content comparison off, only the new surface and real restyles appear;
`pnpm run demo:check` verifies that this default report matches current code.

The report shown at the top of this README renders this exact entry:

```text
### `button.cta` · 1 element restyled
_home @ 900_

- **`button.cta`** — background blue (`#2563eb`) → red (`#dc2626`)

▾ Show the property change
   | Property         | Before  | After   |
   | background-color | #2563eb | #dc2626 |
```

## Coverage: what you own, what's discovered

The important boundary: **StyleProof only certifies states it can reach.** It
diffs the surfaces your spec lists or discovers — so a page nobody added to
either set is invisible to the gate. Its change has no base capture _and_ no
head capture, so it never appears in any diff, and the status goes green having
never looked at it. This is the one thing the captures can't catch on their
own: a capture that was never taken.

Auto-discovery keeps the boring inventory out of your hands where it can be
inferred safely: Next.js routes, crawlable links, component files, semantic
popups, one-step variants, breakpoints, and volatile/live candidates. You own
the app-specific list of states that matter:

- routes and views belong in `surfaces`;
- open states belong in `variants` or `popups`;
- loading/loaded/empty/error states belong in `liveStates`;
- component catalogs can be wired through `discoverComponentFiles`;
- required-but-not-yet-captured states belong in `expected`, where the coverage
  guard fails until they are captured or explicitly excluded with a reason.

That boundary is deliberate. StyleProof should not guess destructive flows,
auth-only fixtures, or which product state your component needs. It should make
missing coverage loud.

`expected` is what makes it loud. Declare your app's route/view universe in
`expected` and StyleProof emits a coverage-guard test in your **normal** suite
(it runs even without `STYLEMAP_DIR` — it's a static check, no browser). It
fails when `expected` and your captured surfaces diverge — a route you listed in
`expected` with no surface and no `exclude` entry fails as missing coverage, so
a registry entry can't quietly ship uncaptured:

```ts
import { defineStyleMapCapture } from 'styleproof';
import { ROUTES } from '../app/routes'; // your registry — wherever routes live

defineStyleMapCapture({
  dir: process.env.STYLEMAP_DIR,
  surfaces: SURFACES,
  expected: ROUTES.map((r) => r.id), // every route StyleProof should cover
  exclude: { checkout: 'auth-gated — capture fixture pending' }, // visible, reviewed opt-outs (key → reason)
});
```

A route that's neither a captured surface nor an `exclude` entry fails the guard; an `exclude` key that isn't in `expected` (a renamed/removed route) fails too, so the opt-out ledger can't quietly rot. Captured surfaces beyond `expected` are fine — one route can have several states (`landing`, `landing-nav-open`). Omit `expected` and behaviour is unchanged.

What's guarded depends on how `expected` is fed —

- **Next.js:** auto-covered. `styleproof-init` derives both `surfaces` and
  `expected` from the same `discoverNextRoutes()` call, so a new static route lands
  in both at once — captured and expected together, with nothing to keep in sync.
- **Link-crawled SPAs:** pass `expected` to `defineCrawlCapture` and the crawl
  reconciles it against the _rendered nav_ (the route universe for such an app),
  both directions — a new linked route with no `expected` entry fails, and an
  `expected` route the nav stopped linking fails. This runs inside the capture, so
  it fires when you capture (unlike the Next guard, which runs in your plain suite).
- **Other frameworks:** point `expected` at your own route registry.
- **Modals, dropdowns, toasts:** guarded only for the state keys you enumerate in
  `expected` (e.g. `dashboard-dialog-open`) — nothing discovers UI states for you.

### Config-level coverage manifest

When expected surfaces come from an external registry (a sitemap, router config,
or build-time enumeration), declare them via a JSON manifest in
`styleproof.config.ts` instead of passing `expected` programmatically:

```ts
// styleproof.config.ts
export default {
  coverage: {
    manifest: './coverage-manifest.json',
    strict: true,
    exclude: { checkout: 'auth-gated — capture fixture pending' },
  },
};
```

The manifest format is version 1:

```json
{
  "version": 1,
  "surfaces": ["home", "dashboard", "settings", "settings-profile-open"]
}
```

Manifest surfaces **union** with programmatic `expected` (neither can hide a
hole). Config `exclude` wins over programmatic for the same key. `strict: true`
fails the coverage guard if any expected surface is uncaptured.

This separation keeps StyleProof owning the coverage engine and config contract,
while adopters generate the manifest however they like — from Next.js routes, a
sitemap, or a framework-specific router export.

### The un-exercised-state gap: an honest green gate can still miss a real restyle

The sharpest form of the boundary, observed end-to-end on a real consumer: a PR
restyled a view's **conditional render branch** (a fault overlay repainting
indicators green→amber when a probe reports a fault) and shipped through a
fully-wired gate with every layer passing _honestly_. The capture spec served no
fixture that put the view into the fault state, so the changed branch never
rendered on either side — an honest recapture produced **byte-identical maps**,
the diff was trivially clean, and the green gate certified a restyle it never
saw. No component lied. The gap is structural: **maps prove only the states the
spec exercises.** A restyle confined to an un-exercised conditional state
(fault / error / empty / permission branches behind data) is invisible to any
amount of honest recapturing, and the coverage guard cannot substitute — it
checks that declared keys have captures, not that your branches have keys.

So the rule is: **every conditional render branch whose styling matters needs a
surface that exercises it.** The recommended wiring is two-part:

1. a **dedicated capture surface** (a `liveState` or variant) driving the
   branch via a **per-surface fixture override** — `page.route` in that
   surface's `setup`, per-surface rather than global, so other surfaces reading
   the same endpoint keep their own state (exactly the shape of the
   [`liveStates` example](#live-ui-states-capture-each-state-not-an-average));
2. a **browserless guard test** tied to the branch's source, failing loudly if
   the surface, fixture, or state assertion is removed while the conditional
   branch still exists — so the coverage can't silently rot.

This pairs with the [data-residue guard](#failed-data-request-a-failed-api-call-is-named-not-swallowed),
which names the _failing_ half of the same blind spot: a data request that
errors during capture is flagged as residue. An endpoint that **succeeds** with
healthy data — so the fault branch simply never renders — is this gap, and only
a fixture-driven surface closes it.

## Declaring surfaces

Discovery captures every route your app links to. It deliberately **won't
guess** app-specific states — a modal's open state, an auth-gated view, a
destructive flow, a loading/error render — because guessing one wrong is worse
than flagging it missing. Those are the only things you list by hand, and you
add them to the spec `styleproof-init` already generated. This section covers
each kind.

### Next.js routes: wired for you

Run `styleproof-init` in a Next.js project and the generated spec discovers your routes (App Router `app/` + Pages Router `pages/`) at run time and derives **both** the surfaces and `expected` from that same `discoverNextRoutes()` call. Because they share one source, a static route you add later is captured and expected in the same step — auto-covered, never a guard failure, with nothing to keep in sync. The guard exists for the cases where the two genuinely diverge: a dynamic `[param]` route (it can't be navigated without a value, so it's placed in `exclude` with a reason rather than captured), a registry you hand-maintain instead of the live call, or a route you drop from `surfaces` while it's still `expected`:

```ts
import { defineStyleMapCapture, discoverNextRoutes } from 'styleproof';

const ROUTES = discoverNextRoutes(); // [{ key, path, dynamic }, …] from app/ + pages/
defineStyleMapCapture({
  surfaces: ROUTES.filter((r) => !r.dynamic).map((r) => ({
    key: r.key,
    go: (p) => p.goto(r.path),
    widths: [1280, 768, 390],
  })),
  expected: ROUTES.map((r) => r.key),
  exclude: Object.fromEntries(
    ROUTES.filter((r) => r.dynamic).map((r) => [
      r.key,
      `dynamic route ${r.path} — add a surface with a concrete param`,
    ]),
  ),
  dir: process.env.STYLEMAP_DIR,
});
```

`discoverNextRoutes(cwd?)` reads the filesystem only (route groups `(group)` and `@slots` stripped, `[param]`/`[...catchall]` flagged `dynamic`); routes whose keys would collide (`/about-us` and `/about_us`, or `/blog/[slug]` and `/blog/slug`) each get a suffix hashed from their own path, so every key is unique and doesn't depend on which other routes exist — a heuristic, not a router; edit the generated spec for exotic routing. For any other framework, point `expected` at your own route registry as above.

### Single-route SPAs: crawl the nav

Filesystem discovery can't see a surface that isn't a page — a tab SPA where every view is `/?tab=overview` on one `app/page.tsx`, or anything client-routed. There the surfaces exist only in the rendered nav, as its links. `defineCrawlCapture` discovers them at run time: it loads a root URL, reads its same-origin `<a href>`s, and captures each — so the surface set _is_ the nav, with no list to hand-maintain (and so none to drift).

```ts
import { defineCrawlCapture } from 'styleproof';

defineCrawlCapture({
  from: '/', // crawl the app root for links
  match: /\?tab=/, // keep just the tab views (omit to take every same-origin link)
  widths: [1440, 1024, 768],
  dir: process.env.STYLEMAP_DIR,
});
```

Each discovered link becomes a surface keyed by its URL (`/?tab=overview` → `overview`, hash-router `/#/settings` → `settings`; pass `key` for a different scheme). Rendered `<a href="#/settings">` / `#!/…` links are included; a plain `#anchor` jump is never a surface. Replay, self-check and clock-freeze behave exactly as for explicit surfaces; one Playwright test runs the whole sweep (the link set isn't known until the page renders).

**Product-state identity:** pass `productState: { id, revision }` to stamp every crawled surface with the same consumer-owned fixture identity, or a function of the discovered link that maps it to one of your own fixture identities (`(link) => (link.key === 'checkout' ? checkoutReady : seededApp)`); returning `undefined` leaves that link undeclared. Do not derive `id` from the route or page: like a surface's identity, it is an opaque consumer-owned name. The function must return synchronously. A malformed static identity fails when the spec loads; a malformed result, a returned promise, or a throw fails the crawl with an error that names the link but never echoes what the function threw or returned. A returned native promise has its rejection handled so it is not reported as unhandled, and the promise is left as it was; a custom thenable's `then` is never called. These cases cannot be handled, and StyleProof does not await them: a promise whose own `constructor` is not the built-in `Promise` and cannot be set (a non-configurable getter or non-writable value); any non-extensible (frozen, sealed or `preventExtensions`) promise, which StyleProof never awaits, because awaiting one while any promise hook is active makes Node's own hook bookkeeping throw; a rejection the function never returns directly (for example inside a `Proxy` or a custom thenable); and every rejection when both `Promise.prototype.constructor` and the global `Promise` were replaced before StyleProof loaded, or when a promise hook (`async_hooks`) tampered with the promises StyleProof creates while it loaded. Promise hooks that only observe, such as tracing agents and `AsyncLocalStorage`, are supported and change nothing; once StyleProof has loaded, a hook that rewrites promises, or a productState function that replaces `Reflect` or `util.types`, can at most stop rejections being handled, or crash the process as it could without StyleProof, never make StyleProof await an unpinned promise. None of this holds if `Promise`, `Reflect`, `Object` or `util.types` is replaced, or `Object.prototype` polluted, before StyleProof's module runs, for example by code, or a promise hook, that runs while `import()` is still loading it; like anything else the function writes, their output is the function's own. As for a declared surface, it is validated and StyleProof never infers it, and a pair is `comparable` only when base and head carry the same `{id, revision}`. A variant's or live state's own `productState` still overrides it. A crawled page with no identity gets a warning, which the default report words as "StyleProof could not confirm that the before and after captures show the app in the same state (same data and fixtures)" (the legacy layout still reads _Product-state identity unproven_); [the comparability contract](product-state-comparability.md) sets when an unproven pair blocks or certifies.

**Client-routed views (no `<a href>`):** the crawl also observes programmatic navigation — `history.pushState`, `replaceState`, and `popstate`, the APIs every client router funnels through — and adds each newly observed same-origin route to the surface set. A route the app lands on during hydration (a router's default redirect, a `settle` hook that clicks a client-routed tab) is discovered and captured without a router-specific adapter. In-page `<a href="#section">` anchors never call the history API, so anchor noise cannot become surfaces. Discovery is bounded (up to 64 observed routes over up to 3 passes) and each addition is logged (`navigation observer discovered N route(s)`); observed routes join the `expected`/`exclude` reconciliation below. Set `observeNavigation: false` to crawl rendered links only. One boundary stands: a nav that neither links nor navigates during the crawl still exposes nothing.

Pass `expected` (a route registry) to turn the crawl into a coverage guard: the crawl reconciles the rendered link set against it, both directions — a rendered link with no `expected` entry fails as a new route with no owner, and an `expected` route the nav stopped linking fails as a nav regression. For a link-crawled SPA the rendered nav _is_ the route universe, so this is the same list-vs-ledger discipline as the spec guard with the nav as the source of truth. Because the link set isn't known until the page renders, this reconciliation runs _inside the capture test_ — so it fires when you capture (`STYLEMAP_DIR` set), not in every `npm test`, unlike the static Next guard. A link that renders conditionally (behind auth or a feature flag) would otherwise make the guard flaky either direction; list it in `exclude` (`key → reason`) to opt it out visibly — an `exclude` key in neither `expected` nor the rendered nav fails as stale, so the ledger can't rot. Omit `expected` and the crawl keeps its default: capture what the nav links to, assert no completeness.

```ts
defineCrawlCapture({
  from: '/',
  expected: ['index', 'pricing'], // the routes the nav must link to
  exclude: { admin: 'feature-flagged, renders only for staff' },
  dir: process.env.STYLEMAP_DIR,
});
```

### Component inventory: fail when the catalog misses a component

StyleProof cannot render arbitrary component files by itself across frameworks;
props, providers, loaders, portals, and app shell context are app-owned. What it
can do reliably is inventory component files and make your catalog/story route
prove it has a capture for each one:

```ts
import { componentCatalogSurfaces, defineStyleMapCapture, discoverComponentFiles } from 'styleproof';

const COMPONENTS = discoverComponentFiles({
  roots: ['src/components'],
  ignore: [/\/icons\//],
});

defineStyleMapCapture({
  surfaces: componentCatalogSurfaces(COMPONENTS, {
    url: (component) => `/styleproof/components/${component.key}`,
    widths: [390, 1024],
  }),
  expected: COMPONENTS.map((component) => component.key),
  exclude: {
    'component-payment-card': 'needs a billing provider fixture',
  },
  dir: process.env.STYLEMAP_DIR,
});
```

Use Storybook, Ladle, a framework route, or a tiny app-specific catalog for
`/styleproof/components/:key`. The inventory feeds both `surfaces` and
`expected`, so a new component file appears immediately and CI fails until it has
a rendered surface or an explicit exclusion.

### Storybook: every story, from Storybook's own list

`styleproof-init --storybook` (or `styleproof setup --storybook`) writes this spec:

```ts
import { defineStyleMapCapture, storybookSurfaces } from 'styleproof';

defineStyleMapCapture({
  ...storybookSurfaces({ staticDir: 'storybook-static', widths: [1280] }),
  inventory: true,
  captureText: true,
  captureReach: true,
  dir: process.env.STYLEMAP_DIR,
});
```

and a Playwright `webServer` command that builds the Storybook and serves the
static build: `<exec> storybook build --output-dir storybook-static && <exec> styleproof serve storybook-static --port <port>`,
where `<exec>` is your package manager's way to run a local binary (`npx`,
`pnpm exec`, …) and the port is the one in `--base-url` (default 3000). The workflow encodes that
command like any `--server-command`, so its `styleproof-init --check` step passes
without the flag. `--server-command` or `--external-server` still wins over the
generated command. `.gitignore` gains `storybook-static/`. With no flag, every
generated file is the same as before; a `.storybook` folder makes
`styleproof-init` print one line on stderr saying the flag exists.

`styleproof serve <dir> [--port 6006]` is a small read-only static server on
127.0.0.1: GET and HEAD of files inside the folder, no directory listings, and
nothing outside it (no `..`, no symlink out). StyleProof has no runtime or peer
dependency on Storybook.

**What `storybookSurfaces(options)` returns.** It reads `<staticDir>/index.json`
when the spec loads (Playwright starts the `webServer`, and so the build, before
it loads specs) and returns `{ surfaces, expected, exclude }`, meant to be spread
into `defineStyleMapCapture`:

- one surface per entry of `type: 'story'`, keyed by its story id as Storybook
  wrote it (`example-button--primary`, or `größe-кнопка--default` for a title
  with non-ASCII letters), sorted by id. Docs pages (`type: 'docs'`) and
  entries whose `subtype` is not `story` (the test entries newer Storybooks list
  under a story) are left out;
- `expected`: every story id, so the coverage guard holds the whole list;
- `exclude`: the `exclude` you passed. An excluded story is not captured and stays
  expected with its reason, and its id is never checked as a capture key. An
  excluded id that is not a story fails the coverage guard as a stale exclusion.
  That guard is a test in the spec, which runs when you run the spec with
  Playwright (`npx playwright test -c playwright.styleproof.config.ts`);
  `styleproof capture` runs only the capture tests, so it does not run the guard.

Options: `staticDir` (default `storybook-static`, relative to `cwd`, which
defaults to the working directory), `basePath` (the URL path the build is served
under, default `/`), `widths` (default `[1280]`), `height`, `ignore` (extra
selectors for every story) and `exclude`. To declare a `productState` or add
variants, map over `surfaces` before passing them on. `widths: []` fails, saying
to give at least one width or leave the option out.

`index.json` must be version 5 (Storybook 7 wrote version 4). A missing,
unreadable or malformed file, another version, an index with no stories, an entry
whose title or name is not text, or a build with no `iframe.html` fails with a
message that says what to do; an index it cannot read never gives an empty list.
Excluding every story does give `surfaces: []`: `styleproof capture` then
captures nothing and prints "0 surfaces captured — no manifest written".

A story id is used as Storybook wrote it, URL-encoded in the address. It fails,
with the reason and both ways out (rename the story's title or name, or `exclude`
it), only when it is unsafe as a file name: a path separator, a `.` or `..` name
or `..` in it, a control character (NUL included), ASCII whitespace (space, tab,
newline; U+3000 and U+00A0, which Storybook keeps, are accepted), a leading hyphen
or dot, a trailing dot, one of `< > : " | ? *`, a JavaScript reserved name such
as `__proto__`, or more than 255 bytes with the capture file's suffix. Two
captured ids that differ only in case or in Unicode form (composed or decomposed
`é`) would share one map file on a case-insensitive file system (macOS, Windows);
they fail with a message naming both. These checks apply to captured stories
only: an excluded id is never checked.

The report's image files (`crops/`) are named from each surface's key, and two
different keys never share one: see "Report image file names" below.

A plain `styleproof-init --upgrade` or `--check` (no `--storybook`) on a Storybook
install keeps the server command its workflow records, so the workflow still
builds and serves the Storybook. If the capture file is a Storybook one but the
workflow records no Storybook command, it writes nothing and says to rerun with
`--storybook` or `--server-command`.

If the build's `project.json` states its Storybook version as data
(`storybookPackages.storybook.version`, which Storybook writes there), a version
before 8.5 fails once, at the start, with a plain message. Without a readable
version the capture goes on and does not guess.

**How a story is captured.** Each surface opens
`<basePath>iframe.html?id=<story id>&viewMode=story`, Storybook's own preview
page, with a script that listens to Storybook's preview channel before Storybook
starts. The capture goes on when Storybook sends `storyFinished` with status
`success` for that story, so loaders, the render and the play function have all
run. It fails, naming the story id, title and name, when:

| Storybook says                                                                                                                  | Message                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `storyMissing`, or shows "No Preview" (`sb-show-nopreview`)                                                                     | Storybook could not find story … The build is stale or its story file failed to load. |
| `storyErrored`, `storyThrewException`, a `storyFinished` with an error status, or shows its error page (`sb-show-errordisplay`) | story … showed Storybook's error page: `<Storybook's message>`                        |
| `playFunctionThrewException` or `unhandledErrorsWhilePlaying`                                                                   | the play function of story … threw: `<message>`                                       |

A story that never finishes fails at the navigate timeout (60 s, `navigateTimeoutMs`).
The message names the story and adds: "Storybook never signalled that this story
finished. The likely causes: a Storybook older than 8.5, which does not send that
signal, or a play function that never ends." (Surfaces gain an optional
`timeoutHint` for this sentence; no other surface sets one.) The usual StyleProof
settle (in-flight requests, fonts, frozen motion) runs after Storybook has finished.

**What a map holds.** The document (`html` and `body`, whose layout class and
padding Storybook sets), `#storybook-root` and everything in it, and everything
else the story mounts on `body`, such as a dialog, popover or menu rendered
through a portal. Storybook's own elements are skipped: the loading, docs-loading,
"No Preview" and error blocks (`body > .sb-wrapper`) and the roots Storybook adds
to the body (`body > [id^="storybook-"]:not(#storybook-root)`: the docs root and,
from Storybook 10, the highlights root). An element the story mounts on `body`
with no `id`, `data-testid`, `data-test` or `data-styleproof-key` gets
`data-styleproof-key="storybook-body-<n>"` (its order among the story's own body
children), so its path does not move when a Storybook release adds a frame
element beside it.

**Change Reach.** Storybook's own `<style>` blocks in `iframe.html` (the ones that
style `.sb-show-main`) are left out of the served-rule ledger. Storybook 8 writes
them with CSS nesting, which the ledger cannot read, and without this every
Storybook 8 capture had "served CSS reach is unknown". Styles you add through
`.storybook/preview-head.html` stay in the ledger. A change to Storybook's own
frame CSS is not counted as a changed rule; its effect on the story (the body's
padding, for example) still shows in the computed styles.

**Widths.** One width, 1280, for every story unless you pass a non-empty
`widths`. Widths are never detected from the page, whose `@media` rules are
Storybook's own (they gave 360, 501 and 701 for a plain Storybook): an empty list
fails instead of falling through to detection.

**Supported versions.** StyleProof's Storybook mode has been run against
Storybook 8.6.19, 10.6.10 and 11.0.4; Storybook before 8.5 is not supported.
8.6.19 ran with React 18 and Vite 6, 10.6.10 and 11.0.4 with React 19 and Vite 8,
all with `@storybook/react-vite`. The repository's tests run against recorded
static builds of 8.6.19 and 11.0.4 (`test/fixtures/storybook/`, rebuilt by
`node scripts/build-storybook-fixtures.mjs`, with the licences of the code they
hold in `THIRD_PARTY_NOTICES.md` beside them); 10.6.10 was run by hand. Upgrading
Storybook 8.6.19 to 11.0.4, 10.6.10 to 11.0.4, and 11.0.3 to 11.0.4 with no
component change reported 0 DOM, 0 computed-style and 0 state differences.

**Limits.**

- Storybook before 8.5 is not supported: it does not send `storyFinished`. A
  build whose `project.json` says so fails at the start; without that file each
  story fails at the navigate timeout, with the message above. Storybook 7 writes
  `index.json` version 4, which is rejected.
- A story that changes by a timer after Storybook says it has finished (text
  swapped two seconds after mount, with no play function) is captured in its
  earlier state. Drive it to the state you want in a play function, which the
  capture waits for.
- Not run: the webpack builder, frameworks other than React (Vue, Svelte,
  Angular, web components), Storybook composition (`refs`), and stories that use
  the `.test()` syntax.
- A story is captured as its own page at the default viewport; Storybook
  `globals`, `viewport` parameters and toolbar choices other than the story's
  defaults are not applied. Add variants for them.
- Shadow DOM and iframes inside a story are not traversed, as everywhere in
  StyleProof.
- A story that fetches live data is as deterministic as that data; requests
  under `replayUrl` are recorded and replayed as for any surface.
- Without `productState`, the report says it could not confirm both sides show
  the same state, as for any spec that does not declare it.

### Report image file names

Each report image under `crops/` is named from its surface's capture key
(`<key>@<width>`) and a suffix (`page`, `page-<state>`, a counter, `-where`, …).
Two surfaces with different keys never share an image file:

- A key made only of lower-case letters, digits and `-`, with one `@` before its
  width's digits, keeps the name it always had (`hero@1280` → `crops/hero-1280-…`).
  That name loses nothing: the width is the digits after the last `-`, and the key
  is what comes before it.
- Any other key (non-ASCII letters, `_`, capitals, which macOS and Windows fold,
  anything else the name replaces with `-`) keeps that readable form and gains
  `-h` and the first 10 hex digits of the SHA-256 of the whole key, for example
  `ボタン--default@1280` → `crops/-----default-1280-h86c345eea9-…`. The mark is the
  same on every run and machine.
- A name of the first kind ends in the width's digits and one of the second kind
  in `h` and hex digits, so the two kinds never meet. Two marked keys of one report
  could only meet if their 40-bit marks matched: about one chance in a hundred
  million for 150 such keys, and the report then fails naming both keys rather
  than show one surface's image under the other's name.

Every name stays within `[A-Za-z0-9._-]`, which the PR comment's image links,
release storage and `report.html` accept.

### Dialogs, popovers and menus: capture the open state as a variant

StyleProof cannot guess which app-specific button opens a modal, but once you
tell it the interaction, it compares matching states on base and head
(`home-dialog-open` to `home-dialog-open`). Keep these under the route/view that
owns them:

```ts
const SURFACES: Surface[] = [
  {
    key: 'home',
    go: (page) => page.goto('/'),
    variants: [
      {
        key: 'dialog-open',
        go: async (page) => {
          await page.getByRole('button', { name: /open settings/i }).click();
          await page.getByRole('dialog').waitFor();
        },
      },
      {
        key: 'popover-open',
        go: async (page) => {
          await page.getByRole('button', { name: /more/i }).click();
          await page.locator('[popover], [role="menu"]').first().waitFor();
        },
      },
    ],
  },
];
```

Non-live `variants` add captures; the owning surface still captures too. Use
`liveStates` instead when the default live state is too fuzzy and only pinned
states such as `loading`, `loaded`, `empty`, or `error` should be compared.

### Popups, discovered automatically

When `popups: true` is enabled, StyleProof also tries visible safe triggers and
captures opened dialogs, menus, listboxes, modal roots, popovers, tooltips, and
toast/status roots. Each saved map includes `overlays` proof metadata for
semantic roots that were actually present in the computed-style map, so tests can
assert a capture reached `role="dialog"`, `aria-modal`, `role="menu"`,
`role="listbox"`, or hot-toast text.

Triggers are enumerated once per surface and every reopen re-binds to that same
element by identity — its DOM path **and** its accessible label — never by
position. Between popups the surface is reset (Escape + `go()`) and the reset is
verified: if an overlay a previous popup left behind is still visible (Escape
closes dialogs, not toasts or status regions), or an enumerated trigger
disappeared or changed identity (e.g. a same-tag sibling shifted in earlier),
that candidate is **skipped loudly** — a `styleproof:` warning names the popup and
why — instead of capturing contaminated state or keying a popup under the wrong
trigger. Dismiss the leaking overlay in the surface's `go()`, or capture it as an
explicit variant.

### Media environments

Declare browser media features instead of hand-writing `page.emulateMedia` setup:

```ts
defineStyleMapCapture({
  dir: process.env.STYLEMAP_DIR,
  mediaStates: [
    { key: 'dark', colorScheme: 'dark' },
    { key: 'print', media: 'print' },
    { key: 'contrast', forcedColors: 'active' },
  ],
  surfaces: [
    {
      key: 'home',
      go: async (page) => {
        await page.goto('/');
      },
    },
  ],
});
```

`mediaStates` is accepted globally by `defineStyleMapCapture` and
`defineCrawlCapture`, and on each `Surface`. A surface declaration replaces the
global list; `mediaStates: []` opts that surface out. Each entry requires a safe
capture `key` and at least one of `colorScheme: 'light' | 'dark'`,
`media: 'screen' | 'print'`, or `forcedColors: 'active' | 'none'`. Features may be
combined. `reducedMotion` is rejected: motion always stays frozen at `'reduce'`.

The original captures remain. Each media environment adds `<surface>-<mediaKey>`
and `<surface>-<variant>-<mediaKey>` for explicit `variants`, at each detected or
declared width. `liveStates` still replace the bare base; they and `stateRecipes`
are independent captures and receive no automatic media copies. Popup discovery
is disabled on media copies. This bounded expansion avoids multiplying transient,
network-fixture, and discovered popup states. To cover one of those states under
media emulation, model it as an explicit variant or a separate base surface.

Emulation starts before navigation and persists through breakpoint detection,
settling, self-check, and screenshots. Omitted features retain the page’s
starting media settings, including browser-context settings. Shared crawl pages
restore those starting settings before the next base surface. Saved
`metadata.mediaState` records the declared features; media copies reuse
`variantKind: 'variant'`, so reports need no renderer changes.

Nothing expands by default. When readable loaded stylesheets use
`prefers-color-scheme`, `print`, `forced-colors`, or `prefers-contrast` and no
media states are declared for the surface, one capture-time warning per runner
process names the detected features and points at `mediaStates`. This is
discovery advice, not a completeness claim. Public `captureStyleMap`,
`styleproof-capture`, and variant-crawler calls do not emit this advice because
they have no `mediaStates` declaration option. Unreadable sheets and
JavaScript-only media queries are not inspected. `prefers-contrast` is not
emulated by this option; forced colors is a separate browser feature. The ad-hoc
`styleproof-capture` CLI currently needs a spec for these media environments.

### Harvest one-step variants

Routes are not the whole UI: drawers, tabs, dialogs, empty form errors, selects,
and other one-step states need their own captures. `styleproof-variants` opens a
running app, tries semantic controls (`[aria-expanded]`, tabs, summaries,
selects, required forms, etc.), captures a baseline and post-action StyleMap, and
keeps only actions that change computed styles. It also reports live-state
candidates that need fixtures or opt-outs.

```bash
styleproof-variants --base-url http://localhost:3000 --route / --route settings=/settings
```

Use it as a manifest generator, not a replacement for review. To refresh that
manifest as part of the map loop, pass the same crawl inputs to `styleproof-map`;
it runs the crawler before Playwright captures the maps:

```bash
styleproof-map --crawl-base-url http://localhost:3000 --crawl-route / --crawl-route settings=/settings
```

The app must already be reachable at `--crawl-base-url`. If Playwright's
`webServer` is the thing starting the app, keep route-link crawling inside the
capture run with `defineCrawlCapture`.

```json
{
  "routes": [
    {
      "key": "settings",
      "url": "/settings",
      "variants": [
        {
          "key": "plan-selected",
          "action": "select-option",
          "selector": "select[aria-label=\"Plan\"]",
          "value": "pro"
        }
      ],
      "liveStates": [{ "key": "status", "fixtureRequired": true }],
      "skipped": []
    }
  ]
}
```

```ts
defineStyleMapCapture({
  surfaces: [
    {
      key: 'settings',
      go: (page) => page.goto('/settings'),
      variants: [
        {
          key: 'plan-selected',
          go: (page) => page.locator('select[aria-label="Plan"]').selectOption('pro'),
        },
      ],
    },
  ],
});
```

Destructive labels are skipped, duplicate computed-style outcomes are deduped,
and `--strict` exits non-zero when live-state fixtures or skipped candidates
remain unresolved. The harvester only finds states **reachable by interacting**
— it clicks, selects, and expands. A data-driven conditional branch (a fault
overlay, an empty render) has no control to click, so it never appears in the
manifest; those need `liveStates` fixtures, per the
[un-exercised-state gap](#the-un-exercised-state-gap-an-honest-green-gate-can-still-miss-a-real-restyle).

### State recipes: explicit interaction, transient, and network-error variants

A recipe applied from a page event dispatched outside a capture's async context belongs to the capture open when it is applied.
If the handler defers installation until a later capture is open, that later capture owns the recipe and removes it at teardown.

For states that must be driven as **independent, named captures** (not multi-step
choreography), StyleProof exports a typed **state recipe** contract and wires it
through `Surface.stateRecipes` (and the same field on crawl capture options):

```ts
import {
  defineStyleMapCapture,
  parseStateRecipes,
  stateRecipeGo,
  applyStateRecipe,
  type SurfaceVariant,
} from 'styleproof';

const recipes = parseStateRecipes([
  { action: 'hover', selector: '#plan-card', label: 'Plan card' },
  { action: 'focus', selector: '#email', label: 'Email' },
  { action: 'press', selector: '#menu', key: 'ArrowDown', label: 'Open menu' },
  { action: 'click', selector: '#menu', label: 'Open menu' },
  {
    action: 'click',
    selector: '#notify',
    stateKey: 'toast-visible',
    observeSelector: '[aria-live]',
    observeMs: 250,
  },
  {
    action: 'route',
    stateKey: 'plans-network-error',
    urlPattern: '**/api/plans',
    status: 503,
  },
]);

// Preferred: declare on the surface — each recipe expands to
// `<surface>-<stateKey>` after parent `go`, with `variantKind: 'state-recipe'`
// and report-only provenance (stable key, action, optional safe interaction
// selector / press key / observation window / response status). Declared labels,
// route patterns, and observation selectors are runtime-only. Metadata is ignored
// by the certification diff.
defineStyleMapCapture({
  dir: process.env.STYLEMAP_DIR,
  surfaces: [
    {
      key: 'pricing',
      go: (page) => page.goto('/pricing'),
      stateRecipes: recipes,
    },
  ],
});

// Still supported: hand-wire a single recipe through SurfaceVariant.go
const variant: SurfaceVariant = {
  key: 'plan-card-hover',
  go: stateRecipeGo(recipes[0]),
};

// Or drive ad hoc when you need AppliedStateRecipe provenance:
// const applied = await applyStateRecipe(page, recipes[0]);
```

Rules for this slice:

- Interaction actions are `hover`, `focus`, `press`, and `click`. Their fields
  are `action`, `selector`, optional `key`, `label`, `stateKey`, and paired
  `observeSelector` / `observeMs`. A `route` recipe instead requires explicit
  `stateKey`, value-free `urlPattern`, and integer `status` from 400–599; it
  rejects every interaction field. All shapes are closed-world.
- Every interaction, including `press`, requires an explicit **CSS-only, value-free**
  selector (`#id`, `.class`, `[aria-expanded]`, `input[name]`, `li:nth-child(2)`,
  `nav > a`, …). Quotes/backticks, attribute-equality, Playwright engine prefixes
  (`text=`, `xpath=`, `css=`, …), Playwright locator chaining (`>>`,
  `button >> …`; single CSS `>` is fine), and value-carrying functions
  (`:text()`, `:has-text()`, `url()`) are rejected so secrets never enter keys,
  provenance, or error messages. Public `stateRecipeKey` runs full
  `validateStateRecipe` then shared internal key derivation. Labels and
  `stateKey` are length-bounded and control-sanitized; labels/`stateKey` that
  cannot produce a non-empty safe slug fragment (emoji/CJK/punctuation-only)
  are rejected before browser I/O (no generic `state` collision key). Bare
  Escape / ambient keyboard is deferred rather than unsafe.
- A collection is a set of **independent variants** from a known baseline, not a
  multi-step choreography. Interaction expansion runs parent `go` then one
  recipe. A route recipe installs its one-shot intercept, parks the inherited
  pointer outside the viewport, and only then runs parent `go`, so navigation
  cannot dispatch a sticky `mouseenter` from prior hover discovery. Duplicate
  derived keys are rejected; order is sorted by stable key. Declared invalid/unsafe
  recipes fail closed at expansion (before browser tests register); unsafe live
  targets still fail the capture with a privacy-safe `StateRecipeError` naming the action
  and stable recipe key, without the live target label. Author-written declared labels
  may appear in validation errors.
  State recipe labels and stateKeys matching side-effect verbs (for example, `saved`, `submitted`, `cancel-dialog`, `Confirm modal`, `merged`, or `Sign-in`) throw `StateRecipeError`. Rename these identities to describe the fixture state without a side-effect verb.
- Stable keys come from declared `stateKey` / label / selector. Live accessible
  labels still feed the destructive-action guard (so a benign declared label
  cannot authorize a control whose live label is `Delete` / `Remove` / …).
- `press` keys are a fixed disclosure/navigation allowlist (`Enter`, `Escape`,
  `Space`, `Tab`, arrows, `Home`, `End`). The driver focuses the target, then
  presses — never ambient page focus.
- Transient observation requires an explicit state key and paired structural
  selector/window. StyleProof waits at most one second for appearance, proves
  continuous visibility for the bounded 50–5000 ms window, then checks again
  before, during, and after map extraction. Disappearance fails with state key
  and phase only; the observation selector and rendered copy are never persisted
  or echoed.
- `route` recipes install one empty-body error response only. Unconsumed handlers
  are removed after capture and breakpoint detection, and before self-check or
  popup reopens. Recipe cleanup removes only its own handler. Capture and
  breakpoint detection also clear all handlers on the replay URL glob. No request
  values, inline payloads, arbitrary headers, or success fixtures enter the recipe. Use a
  consumer-owned `liveStates.setup` fixture for loaded/empty payload states.
- Expanded keys participate in `assertUniqueExpandedKeys` alongside variants and
  live states (collision messages name origins without selectors/secrets).
  Coverage translation treats recipe expansions like other metadata-bearing
  captures.

#### Safe discovery ledger

`styleproof variants` performs one bounded semantic scan per route and records
hover/focus candidates separately in `route.stateCoverage`. It never clicks these
candidates during discovery. CSS pseudo-state evidence comes from the same CDP
forced-state layer used by certification; a real browser action is only a fallback
for JS-driven effects when no pseudo-state delta exists.

```sh
styleproof variants \
  --base-url http://localhost:3000 \
  --route home=/ \
  --max-state-actions 40
```

Every entry has a stable hashed `stateKey`, a value-free structural selector, and
one exact outcome: `captured`, `deduplicated`, `skipped`, `timed-out`, or
`requires-fixture`. Unsafe labels are checked inside the browser and discarded;
the new ledger never persists the label, role, rendered text, attribute value, or
exception string.

Detected live regions produce a typed `consumer-owned-setup` recommendation with
an `observeSelector` and 250 ms observation window. They remain
`requires-fixture`. StyleProof does not fabricate the missing application state or
guess which control should trigger it. In `--strict` mode, skipped, timed-out, and
fixture-required outcomes fail the command.

Config-file recipe parsing and bare Escape without a target selector remain
follow-up slices.

Before promoting a new state class, capture it in five fresh browser contexts and
pass the determinism oracle. The capture CLI does this for you:

```bash
styleproof-map --prove-determinism
```

That captures your whole declared surface set five times, requires every canonical
map hash to match, writes `styleproof-determinism.json` beside the maps, and records
`determinism: oracle-proven` in the coverage ledger — the strongest of the four bases
the gate accepts, and the only one that can see a flake which happens to repeat
twice. A failing run discards the bundle rather than publishing it: a
nondeterministic capture must never become a baseline. It costs five capture runs,
so it is opt-in; the default single run still self-checks (captures twice and
compares).

The same oracle is a public API when you need to drive it yourself:

```ts
import { assessDeterminismOracle, determinismRunReceipt } from 'styleproof';

const runs = captureDirs.map((dir) => determinismRunReceipt(mapsIn(dir)));

const verdict = assessDeterminismOracle(runs);
if (verdict.status !== 'deterministic') throw new Error(JSON.stringify(verdict));
```

`determinismRunReceipt` takes `[stateKey, map]` pairs and sorts the keys, so two
honest runs can never disagree on filesystem ordering alone. `hashDeterminismMap`
remains exported for callers that build receipts by hand.

`deterministic` means exactly five valid runs were supplied and all five match.
Every other result is `flake`, with a machine-readable reason: `run-count`,
`invalid-receipt`, or `mismatch`. Receipts require unique non-empty ordered state
keys, an exact matching hash-key set, and 64-character SHA-256 hexadecimal map
hashes. CI prints and uploads `test-results/determinism-oracle.json`; use that
artifact as the review receipt instead of inferring determinism from a green test
count. Do not retry or weaken the assertion until a `flake` turns green; diagnose
the unstable or malformed input.

### Live UI states: capture each state, not an average

StyleProof automatically detects semantic live-state candidates (`aria-live`,
`role=status`, `role=alert`, `aria-busy=true`) and keeps stable ones in the
normal diff. If a stream, poll, or live region represents product states you
want certified (`loading`, `loaded`, `empty`, `error`), list only those pinned
states with `liveStates`. StyleProof writes separate captures such as
`dashboard-loading@1440` and `dashboard-loaded@1440`, so the base branch's
loading state compares to the feature branch's loading state, and loaded
compares to loaded.

This is also how you close the
[un-exercised-state gap](#the-un-exercised-state-gap-an-honest-green-gate-can-still-miss-a-real-restyle):
a conditional branch that only renders under specific data (a fault overlay, an
empty list, a permission wall) needs its own pinned state here, with the
fixture in **that surface's** `setup` — per-surface, not a global route
override, which would leak the faulty payload into every other surface reading
the same endpoint. Note both fixtures in the example below are scoped this way.

```ts
defineStyleMapCapture({
  dir: process.env.STYLEMAP_DIR,
  surfaces: [
    {
      key: 'dashboard',
      go: (page) => page.goto('/dashboard'),
      widths: [1440, 768],
      liveStates: [
        {
          key: 'loading',
          setup: (page) =>
            page.route('**/api/widgets', (route) => route.fulfill({ json: { status: 'loading', widgets: [] } })),
        },
        {
          key: 'loaded',
          setup: (page) =>
            page.route('**/api/widgets', (route) =>
              route.fulfill({ json: { status: 'loaded', widgets: [{ label: 'Revenue' }] } }),
            ),
        },
      ],
    },
  ],
});
```

## Deterministic by default

A style diff only means something if both sides saw the same inputs; otherwise live-data drift (a backend blip, a `5m ago` timestamp, a status chip that flips) reads as a style change on a PR that touched no CSS. StyleProof handles this for you — **no fixtures required**:

- **Record / replay.** The base capture records each surface's data responses (anything matching `**/api/**`) to a HAR; the head capture replays them, so the head renders _its_ code against the _base's_ data — the app's own JS/CSS still load live. Backend down during a run? Both sides replay the same recording, so there's no phantom diff. Point the head capture at the base's recording with `STYLEPROOF_REPLAY_FROM=<base dir>` (set on the head capture); tune the data boundary with `STYLEPROOF_REPLAY_URL` / `replayUrl` if your API isn't under `/api`. An auto-width surface's breakpoint-detection load is recorded and replayed the same way (`<key>@auto-<W>x<H>.har`, at the project viewport); with no matching recording it detects live, with a warning. A failed data request during detection fails the surface, even if the app handles it, because its fallback may hide breakpoint CSS.
- **Frozen clock.** `Date.now()` / `new Date()` are pinned to a fixed instant, so time-derived styling (`stale > 1h → red`) can't drift. Timers keep running, so settling still works. Both clocks are covered: the **browser** clock on every captured page, and the **spec process** — `styleproof-map` sets `STYLEPROOF_FREEZE_SPEC_CLOCK=1` so that importing `styleproof` pins Node's `Date` before your spec's module body runs. A fixture stamped `new Date().toISOString()` at module level is therefore identical on the base and head captures, instead of leaking each run's wall clock into the rendered page as phantom text-width diffs (the in-run self-check can't see that class — both of its captures share one process and therefore one stamp). Align a custom instant with `STYLEPROOF_CLOCK_TIME`; opt out with `STYLEPROOF_FREEZE_SPEC_CLOCK=0` or `freezeClock: false`.
- **Live / age / clock text.** A frozen browser clock cannot pin ages the server already rendered (`open 102.1d` → `open 103.1d`). Declare them so that drift cannot masquerade as a stylesheet regression:

```ts
defineStyleMapCapture({
  surfaces: SURFACES,
  dir: process.env.STYLEMAP_DIR,
  captureText: true,
  liveText: true, // age-only drift is advisory — not STYLE_REVIEW_REQUIRED
  // liveText: { freeze: true, selectors: ['.age'] }, // fail closed if ages still change
});
```

`liveText: true` (or `{ freeze: false, selectors?: [...] }`) keeps age-only text — and the size geometry that follows a longer/shorter age (`width`/`height` and their logical and origin longhands on the live element and its ancestors, on the surface where that text drifted — never the same path on another surface; never `min-*`/`max-*` sizes, which hold the authored value whatever the text length; never offsets like `top`/`left`/`inset-*`, pseudo layers, or state deltas) — in the advisory content channel. It never zeroes an unrelated change: the run passes only when declared live text explains every raw delta. `{ freeze: true }` is the integrity check: you claimed the ages are pinned (fixtures + frozen clock), so any remaining drift is `CERTIFICATION_FAILED`, not a style review and not a soft-green. `liveText` requires `captureText` (on by default; set explicitly `false` fails closed) so the freeze can be verified. Selectors are optional; without them StyleProof classifies compact ages (`102.1d`), relative phrases (`2m ago`), and clock faces. A selector is matched only as far as the captured path can prove it: one compound of an optional type, whole class tokens, and an `#id` (matched only when the capture encoded that id in the element's path, i.e. no `data-styleproof-key` took precedence and the id is unique among siblings). Combinators, attribute selectors, and pseudo-classes match nothing.

- **Self-check** — captures each surface twice and fails if they differ, so a replay gap or unseeded randomness surfaces as a clear _"non-deterministic capture"_ error, never as a phantom change on an unrelated PR. **On by default while recording** (where live nondeterminism shows up); off on the replay run, which renders against the recorded HAR and is deterministic by construction. A capture on the replay run with no recording to replay (a page or story the base never had, a new width of a page, a popup of such a capture, or a page whose recording is missing) runs live, so it is captured twice anyway: if the two captures differ, the capture fails and names the page; if they match, the map records `selfChecked: true` and the determinism gate counts it as proven. A page that changes rarely or late can pass both captures, exactly as it can on the recording side. Each such capture costs one extra capture. `STYLEPROOF_SELFCHECK=1` forces it on for both; `selfCheck: false` opts out (except for those live captures).
- **Framework noise is skipped by default.** Non-visual and framework-injected elements never count as a change — `<meta>`/`<title>`/`<script>`/`<style>`/… (which Next.js streams into the body then hoists) and live regions like Next's `next-route-announcer`. A real stylesheet change still shows up in the affected elements' computed styles, not in the `<style>` tag. Add your own selectors with `ignore` — they extend this default, they don't replace it.
- **Layout-equivalent margin noise is normalised.** On the element layer, a
  horizontal margin row (`margin-left`/`margin-right` and logical equivalents)
  drops only when both captures carry a CSS Typed OM computed value
  (`computedValueStyle`) for that property and the values are equal, such as
  `auto`. The used px then only echoes a container change. The element's own
  rectangle never proves a margin change is layout-equivalent: a centring
  parent can absorb a balanced margin change and move the siblings instead
  (#951). A side without that per-property proof (a map captured before the
  proof existed, a browser without `computedStyleMap`, or one side of a mixed
  pair) keeps that margin row. Re-capture both sides to get the filter.
  Forced `:hover`/`:focus`/`:active` deltas never use the rectangle:
  it is the resting one, so it cannot prove a state's margin change left the box
  in place. A state's horizontal margin pair drops only when both captures prove,
  from CSS Typed OM computed values, that the pair is `auto` at rest **and**
  under the forced state, and its sides drift together. That is an `auto`-centred
  child whose used margins only echo a state's width change; the width still
  reports. An authored margin, an `auto` that only the state sets, a
  `::before`/`::after` target, or a map without the proof
  (`stateComputedValueStyle`, absent on maps captured before #917) keeps every
  margin row. Re-capture both sides to get the filter. Known limit: the proof
  shows the margins only echo a layout change, not that the cause reports. If the
  cause is an element the diff never reports (an `ignore`d sibling, a volatile or
  non-live path), the dropped margin rows leave nothing reported.

> Replay covers data the page _fetches_. If your app **server-renders** differently per environment (SSR feature flags, locale), still capture both sides with the same server env so the rendered HTML matches.

**Live pages just work when the intended state is deterministic.** Before each capture, StyleProof settles the page, and the settle is **network-aware**: it holds while the page's data requests are in flight (excluding long-lived `EventSource`/WebSocket streams, which never finish) _and_ until the computed-style map stops changing. So async content (a fetch backfilling a grid, an SSE stream) is captured **loaded, not mid-load** — and, crucially, it **can't false-settle on the loading state before a slow backend's response arrives**. That's the failure mode of a fixed wait: against a slow server (e.g. a dev server under CI load) a timer settles on the loading skeleton one run and the loaded deck the next — a phantom diff / self-check flake. Waiting on the actual request removes it.

Anything still moving on its own after that is detected as a volatile region and excluded from direct element comparison, so a stream or ticker never reads as a change just because its value changed. Only volatility the base shares stays certifiable: a subtree volatile on the head but settled and compared on the base (for example, a PR that adds a timer toggling a class) blocks certification — `styleproof-diff` exits `1` naming each `surface: path` and `--json` records `volatility.headOnly`. The reverse — volatile on the base but settled on the head — means the head rendering there was never checked: it is reviewable and approvable (`STYLE_REVIEW_REQUIRED`, never a clean certification), `styleproof-diff` exits `1` naming each `surface: path`, and `--json` and `report.json` record `volatility.baseOnly`. Only the region that churns is excluded: an ancestor that merely resized because a live region inside it grew or shrank stays compared, so its static siblings are still checked. If `html` or `body` is still volatile on the head, the whole page was excluded and cannot certify — `styleproof-diff` exits `1` naming each `surface: path` and `--json` records `volatility.documentRoot`. That is not the same as certifying every state of the live UI: an ignored or volatile subtree can still change `html`/`body` layout if its height changes. When those states matter, make them deterministic `liveStates` (`loading`, `loaded`, `empty`, `error`) and capture each on both branches. Self-check and reports automatically mention detected live-state candidates when volatile layout drift appears. `defineStyleMapCapture` arms the request tracker before each `go()` automatically; for a direct `captureStyleMap` call, arm one before you navigate with `trackInflightRequests(page)` and pass `{ pendingRequests }`. Disable or tune with `{ stabilize: false }` / `{ stabilize: { quietFor, timeout, waitForRequests } }`.

**At a glance — almost everything is automatic.** The few knobs exist only for what StyleProof can't know about your app, and each says why:

| Handled for you — zero config                               | How                                                                                                                                                        |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| In-flight data, fonts, late layout                          | network-aware settle holds until requests finish _and_ the computed styles stop changing                                                                   |
| Animations, transitions, real hover/focus, caret            | frozen / neutralised before the map is read; forced states are captured separately                                                                         |
| Clock-derived styling (`stale > 1h → red`)                  | `Date.now()` / `new Date()` frozen to a fixed instant                                                                                                      |
| Framework & non-visual noise (`<script>`, route announcers) | skipped by default                                                                                                                                         |
| Layout-equivalent horizontal auto margins                   | the same Typed OM computed value on both sides (element layer), or Typed OM `auto` at rest and forced on both sides **and** balanced sides (forced states) |
| Semantic live-state candidates (`aria-live`, `role=status`) | auto-detected and kept in the diff when stable                                                                                                             |
| Live / volatile regions (tickers, third-party embeds)       | auto-detected as still-moving and excluded from direct element comparison; head-only volatility blocks; base-only is reviewable                            |
| Non-deterministic capture (replay gap, unseeded randomness) | self-check flags it _while recording_, with a named error                                                                                                  |

| You set this — only because it's app-specific | Why it exists                                                                                                                                                                                                                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STYLEPROOF_REPLAY_FROM` (record / replay)    | Base and head capture at different times against a live backend; replaying the base's recorded data pins the head to the same inputs, so the diff is **your code, not data drift**. The one piece of real setup.                                                                                         |
| `replayUrl` / `STYLEPROOF_REPLAY_URL`         | Your data endpoints aren't under `**/api/**`.                                                                                                                                                                                                                                                            |
| `ignore: ['.selector']`                       | You want a region gone **explicitly** — auto-exclude already handles most live regions, but a known-noisy element reads clearer named.                                                                                                                                                                   |
| `liveStates: [{ key, setup, go }]`            | A live feature has real states to certify. Capture each state on base and head (`surface-loading`, `surface-loaded`) instead of relying on a single moving page state.                                                                                                                                   |
| `variants: [{ key, setup, go }]`              | Non-live deterministic variants, such as nav-open, modal-open, toast-visible, or overlay-expanded states.                                                                                                                                                                                                |
| `popups: true`                                | Visible click-triggered overlays should be discovered automatically. Captures each matching trigger's persistent dialogs, modal roots, popovers, menus, listboxes, toast/status roots, and open data-state overlays as `surface-popup-XX`; keep hover-only or destructive states as explicit `variants`. |
| `clockTime`                                   | Your styling keys off a **specific** date, not just "now".                                                                                                                                                                                                                                               |
| `stabilize: { quietFor, timeout }`            | An unusually slow surface needs a longer quiet window before the map is read.                                                                                                                                                                                                                            |

### Failed data request: a failed API call is named, not swallowed

A subtler gap than a _missing_ surface is a surface that renders the **wrong** state, silently. If a surface requests a data endpoint that nothing routes — no fixture, no `liveStates` — the request falls through and **fails during capture**, so the view paints its _fallback_ branch. Every capture then embeds that fallback; the state its real responses would drive is never captured, and a restyle confined to it ships green. StyleProof used to watch that request fail and say nothing.

Now it names it. During a spec-driven capture, any request matching the data boundary (`replayUrl`, default `**/api/**`) that **fails** — a network error, or a 4xx/5xx — is:

- **warned on stderr, always**, naming the surface and endpoint, what it means (the fallback branch was captured; the response-driven states are unproven), and what to do — fixture it with `page.route`/`liveStates`, or acknowledge it;
- **recorded on the capture** (`StyleMap.dataResidue`) so `styleproof-diff` and the report's certification block surface it, deduped per surface·endpoint across widths and the self-check re-run;
- **gated by default.** An _unacknowledged_ failing endpoint blocks the diff (exit 1): a silently-failing endpoint means the fallback branch shipped as the certified state, so gating is the correct default, not an opt-in. Acknowledge intentional ones in `styleproof.data-residue.json` (`{"<surface·endpoint>": "why"}`) — they render as visible opt-outs — and a **stale** acknowledgement (the endpoint no longer fails or isn't present) also fails, so the ledger can't rot. The same `exclude`-ledger discipline as the [inventory guard](inventory-guard.md). Set `dataResidue: 'warn'` to opt down to record-and-warn without gating.

A 2xx endpoint that merely wasn't fixtured is **never** flagged: in recording mode every live response is legitimately recorded, so a blanket "uncontrolled" flag would fire on every healthy record run. Only _failures_ are residue. And StyleProof never synthesises the missing state for you — declaring an app's data states stays app-owned (see the un-exercised-state gap this pairs with). A capture with no failing data request is byte-identical whichever mode you run, so a clean app is unaffected.

```ts
// Gate by default — an unacknowledged failing data endpoint blocks the diff.
defineStyleMapCapture({ surfaces: SURFACES, dir: process.env.STYLEMAP_DIR });

// Opt down to record-and-warn without gating:
defineStyleMapCapture({ surfaces: SURFACES, dir: process.env.STYLEMAP_DIR, dataResidue: 'warn' });
```

## Any styling system, real breakpoints

StyleProof reads the browser's **computed styles** — the values it actually resolves — never your source CSS. Tailwind, CSS Modules, styled-components, Sass, vanilla CSS, inline styles: all produce the same computed output, and that's what it diffs. Elements are keyed by **DOM structure, not class name**, so a refactor that rewrites every `class` still lines up element-for-element.

Breakpoints are detected the same way: omit `widths` on a surface and StyleProof reads your app's real `@media` breakpoints from the **loaded CSSOM** at capture time and sweeps one viewport per band — no config. It's framework-agnostic for the same reason the diff is: it reads the rules the browser actually parsed, not your source, so Tailwind / CSS Modules / Sass / vanilla all resolve to the same `@media` boundaries. And it never guesses — an unreadable cross-origin stylesheet throws rather than silently miss a band, and a width query it cannot resolve to px (`9in`, `calc()`) is named in a warning while the other bands still sweep. A cross-origin `@import` (a Google Fonts sheet) can never be read, so it is skipped. Conditions on `@import`, `<style media>` / `<link media>` and adopted stylesheets count, and `em`/`rem` in a query resolve against 16px as the Media Queries spec requires, whatever the page's `html { font-size }`. Pin `widths` explicitly when you want a fixed sweep, or to cover a JS-only (`matchMedia`) breakpoint that has no CSS rule.

## Match a design pixel-for-pixel

When you build a design in production, "looks the same" is a judgement call — and small gaps ship. `styleproof-capture` makes it an objective check: point it at the **design** (a deployed mockup, a static export, a standalone HTML file), point it at your **build**, and diff. Zero diff means the production UI renders _identically_ to the design; anything else is named exactly, down to the computed style, so you know precisely what's still off.

```bash
styleproof-capture https://example.com/pricing --key pricing --widths 1440,1024,768 --out design
styleproof-diff design .styleproof/maps/current --allow-unasserted   # design vs build — zero diff = no computed-style differences
```

Mixed spec/ad-hoc design comparisons check runtime identity and are diagnostic, never certification.
Diff and report JSON set `sourceBinding.compatibility` to `"runtime-only"` when
both manifests are present and exactly one has `spec: "styleproof-manifest.json"`
(the ad-hoc marker), `"matched"` for two spec or two ad-hoc captures, and
`"not-applicable"` when either manifest is absent. Mixed-pair trusted-SHA
certification remains refused, so bound Action receipts never carry
`"runtime-only"` and the Action's receipt validator rejects it.
`--allow-unasserted` permits unasserted completeness and unknown determinism: exit 0
means no reviewable differences, 1 means differences or other evidence blockers,
and 2 means incompatible runtimes or a capture/usage error.
`--allow-unasserted-completeness` (what the Action passes in advisory mode) is narrower:
it permits only a missing `expected` page list. Unknown determinism and every other
gate still exit 1, `certifiesFully` stays `false`, `diagnostic` stays `false`, and
`--json` records the pages to declare as `pageList`. Given to `styleproof-report`, it
opens the report with one plain line naming those pages (every key in a folded block at
the end when there are more than 12) and records `pageList` in `report.json`. Match surface keys and
widths on both sides: inspect `ls .styleproof/maps/current` for the build’s auto-detected
widths, or pass the same widths to both captures. Mixed pairs refuse trusted-SHA
certification. Zero computed-style differences do not prove pixel identity.

You watch one number as you implement: the diff starts large and shrinks toward zero, and it hits zero the moment the built page matches the design. It's the objective version of putting the mockup and the app side by side and squinting.

(`styleproof-map` is the spec-driven flow for your own app's surfaces, with the coverage guard, map store, and record/replay; `styleproof-capture` is the one-shot for a page you just point at.) It writes `design/pricing@1440.json.gz` (+ `.png`) and a `styleproof-manifest.json`, the same shape any capture writes, so `styleproof-diff` compares it against anything — the manifest is what lets the two-directory compare verify both sides came from the same environment (v4 refuses a manifest-less side). Omit `--widths` to auto-detect the page's own `@media` breakpoints; pin them for a page whose CSS is cross-origin (a font stylesheet, say), since detection reads every sheet and fails loudly rather than guess. `--wait <selector>` holds until the intended state is on screen; `--ignore <selector>` skips a live region. Capture both sides in the same browser + fonts, since that's what "identical" is measured against.

### Crawl the whole interactive design: `--crawl`

A design is mostly _behind clicks_ — modals, drawers, popovers, tabs that don't exist in the DOM until you open them. A single capture sees only the landing state. `--crawl` maps the rest for you: point it at the URL and it drives every non-destructive control, keeps whatever opens a structurally new surface, and recurses into it — a modal's tabs, a drawer's sub-views, a popover's panels — capturing each under a derived key. No spec, no selectors, no hand-holding.

It follows the nav too: every same-origin page the site links to is crawled the same way, keyed by its route (`about`, `pricing`, `blog-post`, …), with class coverage aggregated across the pages that share stylesheets. Links are read from the same settled state the crawl captures (after `--wait`, the settle, `--setup` and the scroll reveal), so a client-rendered or setup-gated nav is followed too; a page whose links cannot be read is reported, never treated as linking nowhere. `--no-follow-links` skips the link read and keeps the sweep to the entry page's interactive surface only.

```bash
styleproof-capture https://example.com --crawl --out design    # maps every reachable surface
styleproof-diff design .styleproof/maps/current --allow-unasserted             # diff the whole surface vs your build
```

It's **exhaustive by default**: the crawl stops when there is nothing left to drive — every control tried once, every structurally new surface captured — not at a budget. Dedup bounds the normal case — controls dedup by selector, surfaces by a structural fingerprint, so a finite UI runs out of new surfaces — and the `--max-depth` cap bounds the pathological one: an append-generator (a composer that appends a fresh-identity node per click) never repeats a fingerprint, so dedup can't stop it; the depth cap (16 by default) does. `--max-depth` / `--max-actions` / `--max-states` are otherwise deliberate throttles. It's deterministic (document order; the same surface reached two ways is captured once) and self-settling — it waits for an async app (React/Vue/Babel that boots after `load`) to mount before reading, so a bare crawl of a client-rendered page still captures the mounted UI.

No budget does not mean it can hang. If Chrome stays alive but stops answering (a frozen renderer, or a page script that never yields) and answers no call for 5 minutes, the run fails closed with exit 3: `the browser stopped responding: no progress for 300s`. A long crawl keeps answering, so it never trips this. `STYLEPROOF_STALL_TIMEOUT_MS` changes the deadline.

What makes exhaustive affordable is that the sweep works **in place**: standing in a state, each control is clicked right where the page is, and a cheap DOM fingerprint decides what happened — a no-op click costs nothing, and only a state-changing click pays a reset (fresh navigation + replay of the click-path), which is then **verified by fingerprint** so children are never attributed to the wrong parent. New surfaces are captured at every width the moment they're reached — a deep or animated click-path is never re-driven to capture, so it can't be the thing that drops a surface. Progress streams as it goes, one line per captured surface. And it's **parallel by default** — `--workers <n>` (default 4) sweeps states concurrently on isolated browser contexts with the exact same surface set as a serial crawl (dedup is shared; children only enter the queue when their parent's sweep completes); `--workers 1` if you want byte-stable dup-key attribution.

**And it proves nothing was missed.** After the crawl, StyleProof compares every class the page's own stylesheets define (read from the parsed CSSOM) against the classes actually rendered across the captured surfaces, and prints what — if anything — was never seen. `--require-full-coverage` turns any residue into exit code 4, so "the design is fully covered" is a CI-checkable property, not a judgement call. What's left is either dead CSS (delete it) or a state the crawl couldn't reach (drive it with a spec, or file the gap). When coverage is the goal rather than the map, `--until-covered` stops the crawl early the moment every class has rendered — the fast check, vs the exhaustive default.

**Destructive-looking controls (delete, deploy, pay, revoke, merge, tick, sign in, log in, restore…) are never clicked** — mapping must not mutate; states gated behind one of those need a spec. Each skipped control is named as incomplete UI and fails the crawl closed (exit 6) unless the surface is excluded with a non-empty reason using `--incomplete-ui-exclude`. Capture the blocked state with a spec fixture. Prefer the spec-driven `defineStyleMapCapture` when you want stable, named keys and the coverage guard; reach for `--crawl` to map a design (or a third-party page) you don't have a spec for.

### Data states, out of the box

Every data-driven page has states that almost never sit on a click path: the **loading skeleton** and the **error render**. The crawl captures both automatically — it watches the entry page's data requests, then re-loads once with them **stalled** (the skeleton is the settled state, captured as `loading`) and once with them **fulfilled as 500** (captured as `error`). With `--setup`, those re-loads keep the session the setup stored (a login token in `localStorage`; the app's host carries a `styleproof-keep-storage` cookie until each re-load is done). One that still lands on a sign-in wall, such as a session held only in memory, still blocks confidence as `incomplete-auth`, the same as without `--setup`: acknowledge it with `--auth-boundary-exclude`, or skip data states with `--no-data-states`. States that render identically to the base (e.g. server-rendered pages) dedup away silently. On by default; `--no-data-states` to skip. Deeper data states — a specific empty list, a partial payload — are fixture territory: model them as `liveStates`/`variants` in a spec.

### Input-gated states: `--setup`

A crawler clicks and selects; it does not guess your password. States behind typed input — a login, an unlock code, a seeded search — become crawlable with a deterministic setup file, run after **every** fresh navigation so each reset re-establishes the gate identically:

```json
[
  { "action": "fill", "selector": "#user", "value": "${CAPTURE_USER}" },
  { "action": "fill", "selector": "#pass", "value": "${CAPTURE_PASS}" },
  { "action": "click", "selector": "#sign-in" },
  { "action": "waitFor", "selector": ".dashboard" }
]
```

```bash
CAPTURE_USER=demo CAPTURE_PASS=… styleproof-capture https://example.com --crawl --setup login.json --out design
```

`${ENV_VAR}` in `value`/`url` is interpolated from the environment at load time — **credentials never live in the file, the shell history, or the captured maps.** A non-optional step that fails aborts the crawl loudly (a half-established gate must never silently crawl the ungated page); mark a step `"optional": true` when it legitimately may not apply (a cookie-session app that shows the login form only once).

### What the crawler can and cannot reach — honestly

The crawl's vocabulary is **click, select, neutral typing, scrolling, and your setup steps** — and it sweeps the page's real `@media` breakpoints automatically when you give it none. Within it, mapping is exhaustive. Outside it, states are not reached by crawling — and the coverage verifier is what keeps that honest: anything unreached is _named_, never silently missed.

The destructive-action guard checks every label source independently: aria-label, associated label elements and aria-labelledby target text, aria-label and descendant attributes, textContent (including hidden text and SVG titles), title, input/button value, image-input alt, name, and aria-label/title/alt on descendants with those attributes. Text nodes are also joined with spaces, and descendant aria-labelledby targets are checked; aria-describedby is not read. Each source is tested in full after whitespace collapse, including a normalized copy with invisible characters stripped, NFKC compatibility normalization and middle-dot separators. Any character that is not an ASCII letter, including digits and underscores, delimits an action word, so `Remove3` and `send_email` (as a `name`) match, except an apostrophe (`'` or `’`) after a letter before re-start/re-store: `We're starting` and `We’re starting` stay clickable. More than 100 attribute-bearing descendants across the control and its label targets, or any source over 20000 characters, fails closed: the control is unsafe. Forms and selects keep the single reported-label check so child controls and options do not block safe validation or selection. Open shadow roots, references inside label descendants, CSS generated text (including mixed content, separate alt text, individual strings, attr() values or fallbacks, counters()/symbols() strings and custom quotes) and labels for form-associated custom elements are also checked, with a 200-element traversal cap that fails closed. Adjacent CSS strings are concatenated; dropped non-text tokens preserve word boundaries. Generated-content inspection uses up to two computed-style reads per visited element, for at most 200 elements per control; none and normal skip text parsing. Blind spots are closed shadow roots, not-yet-upgraded form-associated custom elements, ElementInternals-set labels and element-reflection references (ariaLabelledByElements). Reported labels and privacy hashing are unchanged.

### Authentication boundaries and crawl confidence

When a crawl lands on a sign-in form or is redirected (document navigation 3xx) to an auth route, StyleProof records a **redacted** auth-boundary observation (route path, selector structure, reason — never field values, cookies, tokens, or query strings) and sets run-level confidence to `incomplete-auth`. Fetch/XHR 3xx responses are not auth boundaries. Surfaces behind the wall are **unknown**; no coverage percentage is invented for them. Unacknowledged boundaries **fail closed** (`styleproof-capture --crawl` exits 5). With `--require-full-coverage`, coverage residue exit **4** intentionally takes precedence over auth exit 5. When no auth boundary exists, a skipped destructive-looking control sets crawl confidence to `incomplete-unknown` (`certifiesFully: false`).

Unlock protected surfaces with `--setup` and environment-interpolated values (the only credential path). To mark a wall deliberately outside certification scope without claiming full coverage:

```bash
styleproof-capture https://example.com --crawl \
  --auth-boundary-exclude auth-exclude.json --out design
```

```json
{ "/login": "SSO entry — outside certification scope" }
```

Empty exclusion reasons are rejected. Acknowledged exclusions keep status `incomplete-auth` and `certifiesFully: false` so a visual PASS is never confused with complete surface access. Programmatic consumers read `CrawlReport.confidence` from `crawlAndCapture`.

### Incomplete UI: blocked continuations fail closed

The form-submit check is the main protection; it does not look inside shadow roots or detect click handlers that submit a form or send a request from script. The side-effect word list is a best-effort backstop and will always be incomplete. Form submits and controls labelled with a side-effect word (for example Save, Cancel, Send, Confirm, Merge, Tick, Sign in or Restore; Refresh stays clickable) record `unsafe-control` skips. Words joined by a Unicode hyphen or dash, a non-breaking or zero-width space, an underscore or a spaced hyphen count as one phrase, so Sign‑in and Log–in are refused too. A login wall's Sign in or Log in button is one of these, so a blind crawl of a login page exits 6 rather than 5 unless the surface is acknowledged. They can cause `styleproof-capture --crawl` to exit 6 unless the surface is acknowledged with a reason in `incompleteUiExclude`.

A visually clean capture can still be incomplete when the page contains a form whose submitted state was never reached, an empty required field, a disabled/inert/`aria-disabled` control, a button blocked by `pointer-events: none`, a closed `details`/`aria-expanded="false"` disclosure, or a destructive-looking control the crawl refused to click (`destructive-label`). The crawl records these as privacy-safe structural reasons only. It never stores field values, labels, text content, names, cookies, tokens, or query strings. Hidden leftovers (`display: none`, `visibility: hidden`, or no layout box) are ignored. A skipped destructive-looking control also sets crawl confidence to `incomplete-unknown` (`certifiesFully: false`) when no auth boundary exists, even when the surface is acknowledged.

Unacknowledged incomplete UI exits **6**, persists `inaccessible` confidence rows, and blocks downstream diff and GitHub Action certification as `CERTIFICATION_FAILED`. Coverage exit 4 still wins; incomplete UI exit 6 wins over auth exit 5. The report keeps the visual diff and completeness separate, names each blocked surface and reason, and never invents a coverage percentage.

Prefer a deterministic fixture or `--setup` step that reaches the blocked state. That increases the certified area. If the surface is deliberately outside this certification scope, acknowledge it with a non-empty reason:

```bash
styleproof-capture https://example.com --crawl \
  --incomplete-ui-exclude incomplete-ui-exclude.json --out design
```

```json
{ "base": "Contact submission is certified by the isolated component fixture." }
```

Reasoned exclusions become `excluded-with-reason`: the capture may continue, but the report remains explicitly limited. Empty reasons are rejected. The same file can be configured as `crawl.incompleteUiExclude` in `styleproof.config.json`, or via `STYLEPROOF_INCOMPLETE_UI_EXCLUDE`.

| State                                                                        | Reached by                                                                                                                                                                            |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Click-opened surfaces (modals, drawers, popovers, tabs, toggles)             | crawl, automatically                                                                                                                                                                  |
| Mode × sibling combinations (a tab's edit state, a decided list's other tab) | crawl — family retry                                                                                                                                                                  |
| Loading / error data states of the entry page                                | crawl — automatic data states                                                                                                                                                         |
| Login / unlock / typed input                                                 | `--setup` steps                                                                                                                                                                       |
| `:hover` / `:focus` / `:active` styling                                      | the forced-state layer of every capture                                                                                                                                               |
| Deeper data states (empty, partial, streaming)                               | spec `liveStates` / `variants` with fixtures                                                                                                                                          |
| States behind destructive actions                                            | a spec fixture, deliberately. The crawl never clicks them and names each skip as incomplete UI (exit 6) unless the surface is excluded with a reason.                                 |
| Drag-and-drop, keyboard-shortcut, scroll-triggered states                    | a spec driving them explicitly                                                                                                                                                        |
| Components not mounted anywhere in the UI                                    | a component catalog page (each component per prop-state is a surface — Storybook/Ladle stories work; `discoverComponentFiles` fails CI when a component file has no captured surface) |

The rule of thumb: **a rendered state is a function of props, data, and input.** Control all three — mock the data, script the input, mount the component — and every state a component can render is a capturable surface. The verifier tells you, by name, which ones you haven't controlled yet.

## The two-job layout

A new install (`npx styleproof setup` or `styleproof-init` with no flags; `--workflow two-job` explicitly) writes one
`pull_request` workflow with two jobs, so the report appears on a same-repository pull request without a second
workflow or a `workflow_run` wait:

- **`capture`** checks out the pull request, installs its dependencies and runs its code: the build, the server and
  the capture. Its token has `contents: read` and `actions: read` and nothing else. After capture it runs
  `styleproof-policy`, then uploads the maps, the `styleproof-ci-outputs.json` sidecar and the settings snapshot as the
  `styleproof-stylemaps` artifact of this run.
- **`report`** (`needs: capture`, and runs whatever capture's outcome) holds `pull-requests: write`, `statuses: write`
  and, with release or branch storage, `contents: write`. It never checks out, installs or runs the repository's
  code. It downloads the artifact of this run, reads the sidecar as split's report stage does, and runs the Action
  with `policy-dir`. The Action's own runtime is installed from the Action's pinned ref, not from the repository.

Everything `report` reads from `capture` was produced by a job that ran the pull request's code, so it is treated as
split's report stage treats a pull request's maps: the pull request number and head and base commits come from the
`pull_request` event, never from the artifact; the maps go through the same diff and report validation (the trusted
base and head SHAs must match each map's manifest, capture evidence is bound and counted, receipts are refused with a
duplicate key); the generated sidecar step reads one boolean from it, and the Action reads from it only the list
of files taken with a changed capture spec (the fact that the spec changed is in the maps themselves); and when the pull request's head is in a fork, the capture is
untrusted and the `StyleProof` status never turns green without a maintainer's approval. For a same-repository pull
request this is the trust the one-job layout already gives the same data: there, the same code produced the maps and
the settings inside the job that held the write token.

**The settings snapshot.** In the one-job layout the report reads the project's StyleProof settings from the
checkout: after `styleproof-ci` it is at the pull request's **head commit**. The report job has no checkout, so the
capture job records, from that same checkout at that same point, what the report reads: the gate-policy keys of
`styleproof.config` (`blocking`, `gateInventoryRemovals`, `changeReach`, `productState.requireIdentity`,
`productState.legacyPairs`, `productState.critical`, as resolved) and the text of each acknowledgement file
(`styleproof.inventory.json`, `styleproof.data-residue.json`, `styleproof.product-state.json`,
`styleproof.critical-states.json`, `styleproof.reach.json`, and the files `productState` names). An acknowledgement
added in the pull request itself therefore counts, as in the one-job layout. A file `productState` names may be at any
path inside the repository, spaces, parentheses and non-ASCII letters included, except where a file of settings must
never go: a path that is absolute, holds `..`, a backslash, a control character or an empty segment, a
`styleproof.config.*` name, anything that is or is inside a dot-file or dot-folder (`.git`, `.npmrc`, `.github`), and
anything inside `node_modules`. When the config loads but its settings cannot be carried (such a path, a settings file
that is not a regular file, or more than 1 MiB in all), `styleproof-policy` exits 1 with a message that names the
setting and its path, or the file. The capture job then fails and the report says the capture failed, as it does for a config that cannot
load: a loaded config is never replaced by the built-in defaults. The report stage reads the snapshot as data only:
one regular file, at most 1 MiB, JSON with exactly `version`, `config` and `files`, no repeated key, only those keys
and files, each setting of its documented type, every file name one the capture side accepts. Nothing in it is
evaluated, required or imported; the config file itself was evaluated in the capture job, where the pull request's
code already runs. Every file name is checked, a file and a path beneath it or two names that differ only in case
included, before the first file is written; the files then go back into the report job's empty workspace at the paths
a checkout holds them, so the same readers parse the same bytes, and a file already there fails the job. A snapshot
that reaches the report job missing, malformed or refused (which `styleproof-policy` never writes) leaves the
workspace empty, and the report uses the built-in defaults and says so: the comment carries the line _StyleProof
could not read this project's StyleProof settings, so this report used the built-in defaults._, and the job output
carries it as a warning. A fork's snapshot is as untrusted as its maps and cannot do what its maps cannot: the status
still never turns green without a maintainer.

Not carried: environment variables that point at acknowledgement files (`STYLEPROOF_INVENTORY` and the like) set on
the capture job, and the git history that the opt-in `captureScriptReach` evidence reads to list changed source
ranges. Without that history the report names a script-reach gap, which is warn-only and changes no verdict; use
`--workflow single` if you need that list.

Fork and Dependabot pull requests get a read-only token for the whole run, so `report` cannot post the comment or set
the status, and fails, as the one-job layout does; its output says why and names `--workflow split`. An existing
install keeps its layout: switch with `styleproof-init --upgrade --workflow two-job --storage release`. Without
`--storage release` the install gets the two jobs but keeps its current storage, and the comment shows no images.

## A pull request that changes the capture spec

The capture spec's bytes are part of the capture compatibility key, so a base captured with the base
commit's spec and a head captured with an edited one can never be compared. When the selected spec
differs between the base commit and the pull request, `styleproof-ci` (with the
`--spec-ref-if-missing "$HEAD_SHA"` every generated workflow passes) captures **both** sides with the
pull request's spec and the files in its folder, the way `--spec-ref <head>` does, while each side
still renders its own application code.

**It needs the package and the Action from the same release.** The base map captured that way carries
a marked compatibility key (a one-way function of the head's key). A `styleproof-diff` from 10.3.0 or
earlier compares the stored keys, so with an older Action (a pinned commit or exact version, or a `v10`
alias that is behind) the pull request fails with "maps were captured with different capture
compatibility contracts", as it did before this release; upgrade both.

The spec is the measuring instrument, so a pull request whose capture spec differs from the base's is
**never green on its own in a gating mode**, whatever the comparison found. Measured with the new spec
on both sides, anything the new spec no longer measures (a page removed from `surfaces` or `expected`,
a route a new `match` skips, a newly ignored element, a dropped width) is on neither side and cannot
show as a change.

| Mode the run uses                                                   | A pull request whose capture spec differs from the base's                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `review-gate`, `migration`, `certify` with `require-approval: true` | `STYLE_REVIEW_REQUIRED`: the status stays red and the comment shows **Approve all changes**, even when no style changed. The approval is bound to the head spec's bytes and to every file taken with it (as listed; see below).                                                                                             |
| `certify`                                                           | Fails, with one line: certify does not accept a pull request whose capture spec differs from the base's; if the pull request did not change the spec, updating the branch from the base resolves it; once merged it is the base's spec, and review-gate mode is the way to let a spec change through inside a pull request. |
| `advisory`, or config `blocking: "advisory"` outside certify        | Informational: the comment says so and the check stays green.                                                                                                                                                                                                                                                               |

- `styleproof-diff` holds such a pair by default: it exits `1` and records `specChange.held: true` and
  `certifiesFully: false`, whatever the comparison found. `--spec-change-advisory` reports it without
  holding; the Action passes it only when the run is advisory. A script that gates on the exit code
  with no flags is red on a spec change.
- The capture log says so in one line: `styleproof-ci: <spec> differs between the base commit and <sha>: capturing both sides with the <sha> version of the spec and the files beside it`.
- The report, the run summary and the pull request comment open with one sentence: the capture spec
  (named) differs between the base and this pull request, both sides were measured with the pull
  request's version of it and of the other files beside it that StyleProof takes with it (counted; up
  to five named, the ones the pull request changes first), anything that version no longer measures
  (pages, widths, ignored elements, routes it skips) was not compared, so the change to those files
  needs reading; where approval is the action, it adds that a reviewer's approval is needed.
- The list of files comes from `styleproof-ci-outputs.json` beside `base/` and `head/` (the two-job
  and split layouts carry it in the maps artifact), as `specChanged` with the spec, the commits, each
  file's path, blob and whether the pull request changed it (changed files first, at most 200 listed,
  with the total). It is used only when both manifests name its commits. When it is missing, cannot
  be read, is over 64 KiB, or does not sit beside both folders, the run is still a spec change and is
  held the same way; the sentence says the list of files was not available, and the approval is bound
  to the spec alone. The map format does not change; only the marked base's key does.
- A map whose capture ran another commit's spec is not that commit's map: `styleproof-map` does not
  upload it to the map store, and its marked key never matches a restore of the ordinary map.
- A page the pull request removes from the site, while the base still links it, is captured on the
  base and reported as removed. A page that only leaves the spec (or that `match`, `ignore` or a
  dropped width stops measuring) is not compared at all; that is what the hold is for. A page the pull
  request adds is captured on the head only and reviewed as new. On a crawled site, the base capture
  does not hold the base's own links to the pull request's `expected` list (that list describes the
  head); the head capture keeps the full check. `styleproof-ci` sets `STYLEPROOF_HEAD_SPEC_ON_BASE=1`
  for that base capture only and clears it otherwise; a process that sets it itself gets the same
  relaxation and a marked map, and the capture logs that it was used.
- Only the spec's own bytes decide. A pull request that changes only a helper beside the spec runs each
  side's own files, as before, so the helper's effect on the captures is compared rather than applied to
  both sides.
- **Not held yet** (both sides run the pull request's spec, and nothing marks it): a spec moved or
  renamed to a path the base does not have; a pull request that edits the spec while the base has no
  `playwright.styleproof.config.ts` (both take the first-adoption path); and an explicit
  `--spec-ref <ref>` ([#1628](https://github.com/BenSheridanEdwards/StyleProof/issues/1628)). A pull
  request whose branch is behind a base that changed the spec is told that the spec differs, although it
  did not change it; updating the branch resolves it
  ([#1629](https://github.com/BenSheridanEdwards/StyleProof/issues/1629)).
- An unchanged spec runs exactly as before: no overlay, and base map reuse, ancestor reuse and the map
  store work as they did. With the overlay, ancestor reuse is skipped, as it is for `--spec-ref`.

## Forks and Dependabot

If you **always capture in CI** rather than restoring maps from `styleproof-maps` (a better fit when many outside contributors push from different machines), the simplest setup runs the whole gate in one `pull_request` job that captures base + head and diffs them. That job needs a **write** token to push the report branch, post the comment, and set the `StyleProof` status. That's fine for same-repo PRs, but **fork and Dependabot PRs run with a read-only `GITHUB_TOKEN`** (GitHub's security default for untrusted PRs). So the job can't post the status — and a required `StyleProof` check then sits `pending` forever, blocking the PR even though a dependency or fork change usually touches no UI at all.

Fix it by splitting capture from reporting, the way the approve workflow is already split out:

- **[`example/styleproof-capture.yml`](../example/styleproof-capture.yml)** runs `on: pull_request` with a **read-only** token and no secrets — safe to run untrusted PR code. It only builds, captures the style maps, and uploads them as an artifact.
- **[`example/styleproof-report.yml`](../example/styleproof-report.yml)** runs `on: workflow_run` (after capture finishes) from your **default branch** with a write token. It downloads the artifact and does the diff, comment, and status — but **never checks out or runs the PR's code**, only the trusted style-map data.

That last point is why this works where `pull_request_target` does not: StyleProof builds and serves the PR's head, so running it under `pull_request_target` would hand a write token (and your secrets) to untrusted code — the exact supply-chain risk StyleProof exists to help you catch. The `workflow_run` split keeps the privileged half away from PR code entirely.

**Where the PR identity comes from.** The report stage comments on the PR and sets the `StyleProof` status against a specific PR number and head commit, so those values have to be trustworthy. It takes them from the trusted `workflow_run` event — `head_sha`, then the event's `pull_requests`, with a commit→PR lookup against that **same trusted head SHA** for fork PRs (whose association the event doesn't carry directly) — and **never** from the downloaded artifact. The artifact is produced by the untrusted capture job, so treating anything in it as identity would let a malicious PR point the privileged comment and status at a victim PR or an arbitrary commit (a confused-deputy attack). The artifact therefore carries only the style-map captures, consumed purely as diff input.

**Fork verdicts are advisory.** The fork's own code runs in the capture job, so it controls both uploaded map sets — it could upload identical maps and read as "no changes". When the captured head lives in a fork, the Action therefore never sets `StyleProof` to success automatically, even on zero diff: it posts `pending` ("Fork PR — maps captured in an untrusted job; maintainer approval required") and the report comment carries the **Approve all changes** box. A maintainer with write access reviews the report and ticks it (via the approval workflow) to turn the check green. Same-repo PRs, including Dependabot, are unchanged.

Generate the split setup rather than copying just the two workflow files:

```sh
npx styleproof-init --workflow split --storage artifact --mode review-gate \
  --server-command 'npm run build && npm run serve'
```

Replace the server command with your framework's production build-and-serve command. This also writes the capture spec, dedicated Playwright server configuration, policy, and approval caller. The examples above match this scaffold; the capture example is generated as `.github/workflows/styleproof.yml`. Commit the generated files together. The report and approval workflows must reach your default branch before they can publish or approve a report; then require the `StyleProof` status in branch protection.

The capture workflow delegates both exact-SHA captures to `styleproof-ci` and the generated Playwright server configuration, so each capture owns its production server's lifecycle. Do not leave a base server running while starting the head server on the same port: the second server can fail with `EADDRINUSE` while a URL readiness check still succeeds against the base build. Raw Playwright captures do write manifests; a manifest alone does not prove that an externally managed server serves the intended build. The report stage also consumes the capture outputs sidecar, preserving degraded-baseline reporting. None of this approves new surfaces: a genuinely head-only surface still requires review before baselining.

A single combined `pull_request` job that captures base + head and diffs them is fine for repos that never see fork or bot PRs; this split is only needed for untrusted PRs.

## Platform Integration

### Vercel

Under branch storage, StyleProof publishes to `styleproof-maps` and
`styleproof-reports` branches — the default artifact storage creates neither.
These artifact branches contain JSON maps and Markdown reports, not deployable
code. Vercel auto-deploys every branch push by default, including these artifact
branches, which wastes build minutes and fails with confusing framework errors.

Prevent Vercel from deploying artifact branches by adding to your repo root:

**`vercel.json`:**

```json
{
  "git": {
    "deploymentEnabled": {
      "styleproof-maps": false,
      "styleproof-reports": false
    }
  }
}
```

Alternatively, use `ignoreBuildStep` in your Vercel project settings to skip builds
on these branches.

**Artifact-branch CI guard.** `styleproof-init` now scaffolds
`.github/workflows/styleproof-lint-artifacts.yml`, which fails the PR if StyleProof
map artifacts are accidentally committed to a PR branch. This is a belt-and-suspenders
guard: `.gitignore` already excludes these patterns, but a misconfigured ignore or
`git add -f` can still land them. The guard is scaffolded automatically; no manual
copy required.

## Optional: pixel gate

Computed styles are the cause; pixels are the effect. The computed-style gate
cannot see image content, canvas paint, or font rasterisation, and it needs a
base-to-head element correspondence before it can compare anything. The pixel
gate needs neither. It compares the screenshots every capture already writes
(`<surface>.png` plus the forced `:hover`, `:focus`, and `:active` layers) and
attributes every changed region to the captured elements under it, innermost
first, so the reviewer still gets an element name next to the crop.

```bash
styleproof-diff base head --pixels            # exit 1 on any changed region
styleproof-diff --pixels --json diff.json     # regions, per layer, under `pixels`
```

Deterministic captures from the same compatibility environment render
byte-identical, so the gate expects exact equality and tolerates only
anti-aliasing noise: a per-pixel YIQ colour distance under `0.1` is not a change,
and a connected region smaller than 4 pixels is dropped. A screenshot layer that
exists on one side only cannot be certified and fails the gate closed, and so
does a surface with no screenshot on either side (for example captured with
screenshots off) or a run with no paired capture at all — comparing nothing is
never a pass. Pixel
results never enter the computed-style counts; the two verdicts are reported
side by side.

### Captured rect coordinates

`ElementEntry.rect` is the driven page's document-space box (`[x, y, width,
height]`). Correspondence and layout comparisons keep using this
box. For nested overflow scrollers, optional `ElementEntry.screenshotRect` stores
the box after full-page screenshot expansion. Report crops, annotations, and pixel
attribution prefer this field and fall back to `rect`. Expansion
restores inline values and CSS priorities as well as scroller offsets. Recapture
affected nested-scroller baselines to generate aligned screenshot evidence.

After document scrolling, optional `StyleMap.viewport.scrollX` / `scrollY` record
the document origin in the same browser snapshot as the element boxes, and
`StyleMap.viewport.documentHeight` records the driven document's scroll height.
`StyleMap.viewport.screenshotHeight` records the document height measured in the
same expanded state used for full-page screenshots. `<body>` is a scroller
candidate only when it scrolls itself: the root's computed `overflow-y` must not be
`visible`, which would propagate body overflow to the viewport.
Visible element additions/removals count if either of these checks passes:

- The driven `rect` has non-zero size and intersects the original driven bounds:
  horizontal `scrollX` to `scrollX + width`, vertical `min(0, scrollY)` to
  `max(scrollY + height, documentHeight ?? Infinity)`.
- The screenshot box (`screenshotRect ?? rect`) has non-zero size and intersects
  the same horizontal bounds and vertical top, with bottom `screenshotHeight`.
  A missing, non-finite, or non-positive screenshot height means an unbounded
  bottom (fail closed), even when `documentHeight` exists.

The gate is never laxer than the original driven check. When any scroller is
expanded, elements inside unexpanded scrollers can also receive `screenshotRect`.
When no scrollers are expanded, the screenshot check falls back to `rect`.
This rule does not infer clipping by individual ancestors. Hidden and zero-opacity
entries remain advisory; zero-size entries remain advisory when neither box has
non-zero size. Horizontal report crop eligibility uses the captured origin.
Both `styleproof-diff` and `styleproof-report` exit 1 when these elements require
review. Unscrolled captures omit `scrollX` / `scrollY`. Missing offsets on older
maps default to zero; the original scroll position cannot be recovered, so
recapture affected scrolled baselines after upgrading. Older maps without
`screenshotHeight` fail closed below the first window, even if a shorter
`documentHeight` exists. `rect` and `screenshotRect` retain their coordinate meanings.
This extends the 7.5.1 driven-only gate with screenshot geometry; see
[ADR 0006](../.agents/decisions/0006-screenshot-geometry-visible-structure.md).
Both heights are part of the map, so `--prove-determinism` hashes them: a height that varies
between repeat captures fails the oracle, even when an excluded or volatile region
causes the variation. The default capture self-check compares elements only and
does not read `viewport`.

## Optional: content layer (advisory)

StyleProof is **computed-styles first**, and stays that way: copy and DOM
structure can change while the stylesheet remains identical, and live text (a
clock, "2m ago") must not read as a style regression. But content changes are
still important review evidence: new or longer text can overflow, and inserted
or removed elements can reflow the page. Captures record own text by default
(for pairing and optional copy evidence); rendering the content section in the
report (`--include-content`) remains an explicit **opt-in**, off by default.
**Visible** element additions/removals on paired surfaces elevate to
`STYLE_REVIEW_REQUIRED` even when the content section is off (structure is on
the maps). Pure text, invisible/zero-size DOM churn, retags, and live/age/clock
text stay advisory and never alone change the style verdict.

Turn it on in the report renderer. Own text is recorded by default (`captureText`
defaults to `true`) so before/after copy and own-text identity pairing (#753) are
available without a flag; set `captureText: false` to opt out of storing text
(privacy / huge live surfaces). Structural additions, removals, and retags are
available either way. `--include-content` remains an explicit report opt-in and
does not auto-enable from the capture default:

```ts
// styleproof.spec.ts — captureText defaults on; set false to skip storing text
defineStyleMapCapture({ surfaces: SURFACES, dir: process.env.STYLEMAP_DIR });
// captureText: false, // privacy / storage opt-out
```

```bash
# render the advisory content section (each change with a before/after crop)
styleproof-report before after --out report --include-content
```

For the GitHub Action, set the equivalent explicit input:

```yaml
- uses: BenSheridanEdwards/StyleProof@v10
  with:
    baseline-dir: __stylemaps__/base
    fresh-dir: __stylemaps__/head
    include-content: true
```

The report then carries a separate **📝 Content and structure changes
(advisory)** section. Element additions, removals, and retags are available from
every capture; with `captureText` on (the default), before/after copy is included
when `--include-content` is set. Each entry gets a side-by-side crop. The section
does **not** affect `changed`, the `StyleProof` status, or the diff exit code, by
design. With `captureText: false`, structural evidence still renders but text
values are never stored. Maps captured without text stay positional for pairing
until both sides are re-captured.

An element added (or removed) identically — same path, same class — on every
captured surface base that renders its container (a new link in a persistent
sidebar nav) is not repeated once per surface. It is listed once in a section headed
**1 element added or removed on every page that shows its container** (**N elements … their container** for
several), above the content list, with one crop from the widest capture
and the surfaces it appeared on, and the headline names it. `report.json`
records it in `content.globalChrome`; `content.changes` counts each such entry
once. **Navigable** additions on every page (links or controls) elevate to reviewable (`STYLE_REVIEW_REQUIRED`) in certify/review-gate (#766). **Visible** per-surface (and non-navigable chrome) element additions/removals also elevate to reviewable. Invisible/zero-size structure, retags, and pure text stay advisory.

In the visual-first report, a change that renders the same on several pages is
shown once. Every page is rendered first, exactly as without folding; then a
later page's copy of a change section folds into the first page's section only
when:

- the two render the same apart from the page label and crop images: the same
  sentence, before/after pairs, missing-crop notes, captions, Show the CSS,
  elements and Where maps, from the same captured changes; and
- the first page shows every state pair (at rest, hover, focus, …) the later one
  does.

One difference is allowed: an "Also in view" entry only the later copy has is
ignored when every section it names stays visible in the folded report, since
the later copy's crop is no longer shown. Any other difference keeps the copies
apart. The folded section's "On" line lists every page, each by its own label
(with its variant, if any), and the headline and PR comment count it once.
Only the rendered report (`report.md`, `report.html`, the PR comment) folds:
`report.json` and the crops stay one section per page, as before. Each output
with a budget keeps its folded version only when the budget cuts nothing from
it; otherwise that output is the unfolded one with the same budget, as main
writes it. `report.md` and `report.html` share the artifact budget, so they fold
together: both stay folded only when neither is cut, and otherwise both are
main's. The PR comment has its own budget. So a report big enough to reach an
output's budget does not fold in that output. A folded `report.md` is written
with its unfolded twin, `report.unfolded.md`, which the Action uses for those
fallbacks.

The same change on different elements on several pages also shows once (#1512).
After identical copies fold, sections on different pages fold into the first
one in render order when all of these hold:

- one page would put their elements in one section: the same selector label,
  and every element changed by exactly the same longhands and values, in the
  same states and pseudo-elements, by its own state (not another element's
  hover or focus), with the same size change;
- the sentence is the same apart from the elements, and so are Show the CSS,
  the crop pairs' states and notes, the whole-page pairs' states and the
  missing-crop reasons;
- no element path is in two of the sections, and no two are on the same page.

The folded section is named for every kind of element ("Get started and Choose
buttons") and its sentence names each ("The Get started button and both Choose
buttons change …"). It keeps every page's Where maps, crop pairs and "Also in
view" entries, so no page's crops are dropped, lists every page's elements under
Element paths and every page on its "On" line, and shows the CSS once. An "Also
in view" entry naming one of its sections names it by the new title; when a
renamed section's title is not unique on its page, or the new title is another
section's, nothing folds. The headline counts the section once and its elements
on each page. `report.json` and the crops are unchanged.

Both folds also run across the shared-change tier (the changes under the "The same change on …" banner) and the pages' own
sections (#1543). Pages that changed identically form one chrome group, but a
page that shares their header and changed in other ways too keeps its own
sections, so the same header change could show twice. Now a page's section
that renders the same as a chrome section folds into the chrome section: its
elements are the same paths, which changed on every page that renders them,
so the change is chrome there too. The banner then counts the pages each chrome
section is on, those of the sections folded into it included ("The same change on all 3 captured
pages"). With several chrome sections it gives one count only when each is on every captured page;
otherwise it says each is the same on more than one captured page, since one section's pages are not
another's. A chrome section that folds with a
page's section on _different_ elements moves out of the chrome tier into that
page's place in the change list, since an element only some pages render is
not chrome; a content change is never shown under the chrome banner. When no
chrome section is left, the banner goes. Whether two pages happened to change
identically no longer decides what folds.

A folded section's "On" line, and the banner's count, take in every page whose change it
stands for: every page of each group of pages that changed the same way and went
into it, chrome or not, not only the page its crops come from. A page captured
at two widths that changed the same way at both is named at both.

In a folded section, each page's images stay together under the page they show
(#1544). The "On" line comes right after the sentence, then each page's group in
render order: a "Shown on" line with the page and width (`_Shown on pricing @
1280_`), that page's Where maps, its crop pairs and their "Also in view"
entries. A section folded from identical copies has one group, labelled with
the page its images come from. A group gets "Shown on" only when it shows at
least one image in that output. A page with no Where map keeps its label over
the pairs it has. A page whose group shows no image keeps its notes in its
place, each on one line that names the page and width, and the state it is
about if any, then the note (`_On pricing @ 1280, while hovered: No :hover
screenshot …_`), never under "Shown on". The PR comment applies the rule after
everything it removes: without a verified image URL it shows no crop, so it has
no label, and each Where caption and note names its page; with one, a group
whose images it cannot show loses its label the same way. `report.md`,
`report.html` and the PR comment with images give the same order and labels. A
section from one page has no "Shown on" line and is laid out as before.

The chrome tier only adds to the folds made without it. Both folds first run on
the pages' own sections alone, exactly as they do when no chrome group forms;
every section folded there stays folded with the same sections. Then sections
that render the same (the same elements, change and evidence), each with the
copies already folded into it, fold together once, whatever order they are
found in, when one of them is a chrome section. Whether two of them can fold
does not depend on which is kept: they fold when they render the same apart
from page labels, crop images and "Also in view" entries, and every "Also in
view" entry only one of them has names a section that stays visible in the
folded report (on that copy's own page). Into a group of different elements,
the group must also stay on different pages with every title clear. Then the
kept section is chosen: the section a group of different elements holds, if
any, so the group stays as it is; otherwise each section is tried, chrome
sections first, then the pages' own, each in render order, and the one most
sections can join is kept (the first on a tie). A join that would hide a
section an "Also in view" entry of any fold names is dropped, and the rest fold
again until none is. Folds made without the chrome tier keep the rule above.

Where the kept section is a chrome section, the folded section stays in the
chrome tier: its elements changed on every page that renders them. Where it is
a page's own section, the folded section stays in the change list, where that
page's section was, and the chrome copies that joined it leave the chrome tier.
Its crops and "Also in view" entries are that page's, so they stay beside the
sections they name; nothing is added under the chrome banner, which is redrawn
for what the chrome tier still shows. The same holds when a chrome section
joins a group's member: the group keeps its title and sections, and its "On"
line adds the joined pages. Every "On" line lists every page of the whole fold
in render order (a group of pages in its own order).
Last, a chrome section joins a group of different elements only when the group
stays valid with it (no element path or page in two of its sections, every
title clear); otherwise the group folds without it.

Each output with a budget keeps the most folded version its budget cuts nothing
from: both folds, then identical sections only, then the unfolded one, the same
as without folding. `report.md` and `report.html` fold together: both are the same
version, the first whose `report.md` and `report.html` are both uncut. The PR
comment has its own budget. Only a version the Markdown budget cuts nothing
from is ever kept or offered as a fallback, apart from the unfolded one. A `report.md` with the different-elements fold is written with a
second twin, `report.identical-folded.md`: byte for byte the `report.md` with only
identical sections folded. It exists only
when `report.md` keeps the different-elements fold and the identical-only
version folds something and is not cut. Like `report.unfolded.md`, only the
Action's fallbacks read it, and it is never uploaded, published or linked. With
no different-elements fold, the output folder's files and bytes are the same as
without it.

The first token of a developer-authored `data-style` value participates in the
capture's hashed semantic path when it uniquely identifies a sibling. This
prevents a new row, card, or control variant at the same `nth-child` position
from being compared as though it were the displaced element; the replacement
remains visible in this advisory section when content reporting is enabled.
Later tokens remain free for dynamic state (`status ok` → `status warn`) without
changing identity, so their real computed-style differences still gate.
When StyleProof aligns elements shifted by a sibling insertion, it normalizes
only numeric `nth-child` positions and preserves every one of those hashed
semantic segments in the ancestry. Correspondence therefore cannot undo the
identity boundary and compare two different semantic roles as a restyle.
When both captures recorded own text, an element whose tag and own text are
unique on both sides is paired by that identity first, so a sibling inserted
into a same-class group (a new tab) or a group moved into a new wrapper pairs
each element with itself instead of its positional neighbour; ancestors pair
only when every identified descendant agrees on one same-class destination,
and ambiguous text stays unpaired. The text is compared in memory for this
pairing only; it never becomes a finding in the certification diff.

Notes: only an element's _own_ text is recorded (so a parent and child never double-report the same string); text churn in a live region is auto-excluded by the same settle pass that guards styles; live/age/clock copy (`open 102.1d`) is labeled in this section so it cannot be mistaken for a stylesheet edit; declare `liveText` when that drift must also stay off the style gate (or `liveText: { freeze: true }` to fail closed if a declared freeze did not pin it); and the certification CLI (`styleproof-diff`) is deliberately left content-blind except for that declared freeze check.

## Typed component manifests and catalog coverage

Capture isolated component states without putting a framework adapter in
StyleProof's production package. Scaffold explicit declarations from local
component roots:

```sh
npx styleproof-init --manifest styleproof.components.json \
  --component-roots src/components,src/widgets
```

The starter creates one `default` variant per discovered file and invents no
props or providers. Your development catalog statically imports the declared
modules, owns providers and committed serializable fixture data, and exposes a
registry to `collectManifestDiagnostics`. Stable
`componentManifestCatalogSurfaces` routes turn each declared variant into a
capture surface.

Audit completeness with:

```sh
npx styleproof-components --manifest styleproof.components.json \
  --component-root src/components --component-root src/widgets
```

Its JSON keeps `declared`, `excludedWithReason`, and `uncovered` separate. The
default exit is `1` while uncovered files remain; `--uncovered-ok` changes only
the exit code, never the evidence. Missing exports/providers, invalid props,
duplicate keys, malformed manifests, overlaps, and duplicate discovered paths
are explicit diagnostics, not silent omissions.

React is development-fixture-only. It is neither a runtime nor peer dependency,
and production-bundle plus packed-tarball oracles prove the catalog stays out
unless a consumer explicitly imports it. See the packaged
[component manifest guide](component-manifest.md) for the full contract and
reference fixture.

## Optional: React component layer (advisory)

For a React app, knowing _which component_ rendered an element is often the fastest way to read a change. Off by default, opt in with `captureComponent`:

```ts
// styleproof.spec.ts — record the React component + props behind each element
defineStyleMapCapture({ surfaces: SURFACES, dir: process.env.STYLEMAP_DIR, captureComponent: true });
```

Capture reads the React fiber in-page (`__reactFiber$*`/`__reactProps$*` on React 17+, `__reactInternalInstance$*` on ≤16) and records the component display name plus a **sanitized** subset of its props (primitives only — `children`, handlers, and objects are dropped) on `ElementEntry.component`. The report then names the element — **`React component: Button (variant=primary, size=sm)`** — instead of showing a bare `<button>`.

Like the content layer it is **advisory**: never fed to the certification diff or the gate, so captures stay deterministic. Component names are mangled in minified production builds, so it's most useful against a dev / non-minified target; on a non-React page the fiber keys are absent and the field is simply omitted.

## Optional: served-rule ledger (Change Reach, opt-in)

Change Reach ([#934](https://github.com/BenSheridanEdwards/StyleProof/issues/934)) names changed served CSS rules that no captured state matched on compared elements, and gives the summary its changed-CSS-rules count. The library default is off; the spec `styleproof setup` and `styleproof-init` write turns it on with `captureReach: true` ([#1565](https://github.com/BenSheridanEdwards/StyleProof/issues/1565)). Set `captureReach: false` there to turn it off; the summary then has no rule count. The count appears only when every base and head ledger is complete: an unreadable stylesheet, a reader failure, or served CSS that differs between the two self-check reads leaves it out, because the number of changed rules is then unknown, and report.json names the gap. Under the default `changeReach: 'warn'` reach never fails a capture and never changes a verdict. When the self-check's two reads disagree on the ledger (a rule added, removed or reordered, the stylesheet list or the unreadable count changed), the capture goes on and the map keeps its ledger with `unknown: "not reproducible across self-check reads: <difference>"`; the visual-first report.md does not show that reason under `warn`, report.json lists it as a ledger gap, and `changeReach: 'gate'` holds the run on it at diff and report (#1565). `styleproof-init --upgrade` and `--check` never change a spec, so a spec scaffolded before this release keeps reach off until you add `captureReach: true`. It costs little capture time (about 3% in a three-page app: 15.3s against 14.9s) and adds about 23 bytes per served rule to a gzipped map. To opt in by hand:

```ts
defineStyleMapCapture({ surfaces: SURFACES, dir: process.env.STYLEMAP_DIR, captureReach: true });
```

Known limit: a matched rule whose declarations lost the cascade, or changed no computed value StyleProof records, in every captured state still reads reached.

Each map then carries `reach`: every leaf rule of every stylesheet the page serves (keyed by its at-rule chain and selector, such as `@media (min-width: 1440px) > .panel`), a digest of its declarations, and `used: true` when it matched an element the diff compares in `StyleMap.elements`. Forced `:hover`/`:focus`/`:active` reads count, as do forced `:checked`/`:disabled`/`:placeholder-shown` reads when `stateLayers` records the layer and `stateTargets` names an applicable owner the diff compares. Form-state permission is per map, not per owner; the fingerprint misses state changes made by script and reverted within the tracking window, as with action states. Omitted form layers do not establish forced reach. Each rule keeps its exact form-state probe alongside the optional relaxed probe: either can establish reach, and the exact probe retains the existing action-state and pseudo-element scope checks. Only top-level form-state tokens are relaxed; tokens inside selector functions such as `:not()`, `:is()`, and `:has()` stay exact. Resting form-state matches therefore remain attributable with layer metadata present, even when an ignored candidate prevents the relaxed probe from proving reach. Recording starts after the settle, so a rule that matched only while the page was still changing does not count. `@keyframes` and `@font-face` never read as used, because Chromium's rule usage only covers style rules. The rules that reference them carry the names in `refs`. `@font-face` families match ASCII case-insensitively and `@keyframes` names match exactly. Stylesheets StyleProof injects are left out. Rules also record `aliases` (custom properties defined from other custom properties); `@property` resolves through the matched rules that read it outside a custom-property alias, or declare it. The ledger carries `version: 2` and `scope: 'compared'`; `classifyRuleReach` treats a ledger without either marker as missing and requires it to be re-captured. A `var()` reference whose name StyleProof cannot parse (for example, an escaped name) records reach unknown rather than being dropped. Reader failures record an empty ledger with a whole-ledger `unknown` reason, listed under `changeReach: 'warn'` and held only under opt-in `changeReach: 'gate'`.

Matches only inside shadow roots, iframes, `ignore` regions or volatile regions record `outside: true` instead of `used`. A match that cannot be attributed to a compared element also records `outside`: this includes `@scope` and `@container` rules, selectors containing `::part`, `::slotted` or `:host`, and constructed or imported sheets without an owner node on pages with author shadow roots (the browser's own shadow roots in `<input>`, `<video>` and similar do not count). These cases conservatively remain unmeasured even if a document element could match the selector. When probing a forced state or pseudo-element broadens a selector, every candidate must be compared; otherwise the match cannot be attributed. For example, if one `.btn` is ignored, a relaxed `.btn:hover` probe leaves the whole rule `unmeasured`, even when other buttons are compared; a changed rule then holds `changeReach: 'gate'`. Removing states or pseudo-elements inside selector functions also remains unmeasured, as do escaped or non-ASCII pseudo names that cannot be safely transformed. Only pseudo-elements the capture reads are attributed to their originating element: `::before`, `::after`, `::marker`, `::placeholder`, `::first-line`, `::first-letter`, `::backdrop` and `::file-selector-button`. A rule on any other pseudo-element, such as `::selection`, `::-webkit-scrollbar`, `::highlight()` or `::cue()`, records `outside`. Selectors that depend on state the capture does not fingerprint, such as `:invalid`, `:indeterminate`, `:popover-open`, `:open`, `:defined`, `:dir()` or any unlisted pseudo-class, record `outside`. So do chained pseudo-elements (`::before::marker`) and forced states on pseudo-elements that forced reads do not capture (only `::before`, `::after` and `::placeholder` are read under a forced state). If the DOM tree, attributes, checked state, field emptiness, text presence or URL fragment differ between the start and stop of tracking, every match records `outside`.

`defineStyleMapCapture` arms the tracker before each `go()`. Chromium keeps a linked stylesheet's text only when the tracker was armed before the sheet loaded. For a direct `captureStyleMap` call, arm one with `trackServedRules(page)` before you navigate and pass `{ captureReach: true, servedRules }`. Without it, linked stylesheets are counted in `reach.unreadable` rather than silently dropped. Direct tracker callers must pass the compared paths to `stop(ownCss, compared)`.

`captureReach` also lets the report name an element's own size or position change ([#1569](https://github.com/BenSheridanEdwards/StyleProof/issues/1569)). For each compared element whose width, height or inset computes to something other than a keyword, the capture records which declaration wins each size/position longhand in the cascade (`reach.boxDeclarations`, read with `CSS.getMatchedStylesForNode`; pass the captured map as `stop`'s third argument). When an element's computed width changed and so did its winning declaration (`width: 240px` → `260px`, a changed `@media` rule that wins at that width, or a `var()` token a stylesheet sets), the report gives it a section and `compare` lists the property. A size whose winner held (`15rem` after the root's font size changed, `50cqw` in a wider container, `20ch` after a font-family change) folds with the other size/position rows, as does every row without this evidence: captures without `captureReach`, older maps, a failed read, a winner from the style attribute or a presentational attribute such as `<svg width>` (page script usually writes those from a measurement, so an authored inline style folds too), a `var()` token set in a style attribute, a declaration Chromium reports empty (a longhand of a shorthand that reads `var()`), `!important` declarations from more than one cascade layer, a non-horizontal writing mode, a self-check whose two reads disagree, and migration compares. The read covers at most 1,500 elements per capture, a count rather than a time limit so every runner reads the same evidence; past it, that capture's rows fold.

`classifyRuleReach` compares the ledgers and reports outside-only changed rules, consumers or referrers as `unmeasured`, never `reached`.

When any base or head capture carries a ledger, or `changeReach: 'gate'` is enabled, the report adds a **Reach incomplete** status under the headline and a **Changed but never matched** section listing unmatched changed rules, their gating at-rules, and their served stylesheet. Changed rules in channels computed styles cannot hold (`@keyframes`, `@font-face`, `@property`) appear separately within that section. Outside-only changed rules, consumers or referrers appear under **Changed but unmeasured** with their reasons; they never count as reached. Missing or old ledgers and unreadable stylesheets produce named evidence gaps with remedies. A run whose changed served CSS rules all matched still names J2 findings or missing script evidence separately and remains reach-incomplete while class occurrences lack render provenance or the changed-stylesheet join remains unbuilt. The source column names the served sheet; source-map resolution is not recorded yet.

`changeReach: 'warn'` is the default in `styleproof.config.ts` (or JSON): reach findings never change the verdict or exit codes, and the diff CLI output stays unchanged. Reports from captures without either a reach ledger or script evidence stay unchanged too. Opt into `changeReach: 'gate'` to hold changed J1 rules classified as `never-rendered`, `unmeasured` or `blind-channel`, plus J1 ledger gaps: missing or old ledgers, unreadable sheets, a side without captures, or incomplete ledgers. This includes legacy maps under opt-in gate; recapture missing evidence with `captureReach`. Both `styleproof-diff` and `styleproof-report` exit `1` when reach holds the run. Certify mode with `fail-on-diff: true` and without `require-approval: true` yields `CERTIFICATION_FAILED`; review-gate and migration yield `STYLE_REVIEW_REQUIRED`, cleared by the existing Approve box. Advisory mode remains non-blocking for reach findings. Approval clears the verdict, not the reach finding.

The J2 script join stays warn-only; missing script evidence, unavailable J3 class vocabulary/deltas/source ranges, and the not-yet-built changed-stylesheet join remain named warn-only gaps under both levels. They keep the strip at **Reach incomplete**, but do not hold the verdict. The strip and section name changed stylesheets no capture served as "not checked"; `blocking` excludes this gap.

`report.json` and the report API result include `reach` when a capture carries a reach ledger or script evidence, or gate is enabled: `{ level, blocking, complete, ledger, counts, rules, unreadableSheets, scripts, scriptCounts, gaps }`. `blocking` is the held rule and ledger-gap count, always `0` under warn. When both sides' served-CSS records are complete, `counts` has zero-filled `reached`, `never-rendered`, `unmeasured`, and `blind-channel` keys, and `rules` keeps every changed rule, including reached ones. On any ledger gap (a side's record missing, written by an older capture, or with a stylesheet it could not read, listed in `unreadableSheets`), `counts` is omitted, because the changed-rule total cannot be known; `rules` keeps the changed rules that could still be listed and is omitted only when none could. `ledger`, `complete: false` and the named gap with its fix stay. Each gap has `{ join, status, side?, kind, reason, remedy }`. `complete` remains false while evidence gaps exist. Under gate, `styleproof-diff --json` includes `reach: { level, ledger, counts, blocking }`; under warn it omits `reach` to preserve the existing receipt. A map with `reach` still diffs identically to one without at the computed-style layer. If `maxReportBytes` cannot fit the reach status, report generation fails with a request to increase the budget instead of hiding the warning. The ledger adds about 23 bytes per served rule to a gzipped map.

Custom-property fonts resolve by union over every possible declared or registered value, including transitive aliases and fallbacks. A `var()` that can join a family name (for example `font-family: Brand var(--x)` or `font: 15px Brand var(--x)`) records reach unknown. Font shorthands allow substitutions in pre-size and line-height slots, or where the union proves that facing tokens cannot form a family name; fallback text and custom-property values retain the broader adjacency guard. `var()` in animation values, inline custom properties used by fonts, inline font/animation variable readers, font variable readers in other frames and failed registration lookups also record reach unknown. Inline styles are read from Chromium’s parsed declarations, including decoded custom-property names, across document and author shadow roots. Inline font/animation readers and exact closure-name declarations record reach unknown, as do failed CDP reads or a changed count of styled elements. Every read stylesheet records reach unknown on ambiguous unquoted `url()` bodies containing unescaped comment openers, quotes or an opening parenthesis, and on escaped `url()` function names (#1230). CSS whitespace before a quoted URL and benign escapes in literal URL arguments remain supported. This guard also applies to URL text in comments and strings; ledger keys, hashes and version 2 are unchanged; escaped selectors and strings elsewhere are unaffected.

### Script execution evidence (J2)

Missing source maps add a notice to the strip and a J2 remedy naming capture-build settings. Next.js script paths receive `productionBrowserSourceMaps` guidance; other script paths name Vite hidden maps and webpack hidden-source-map. Configure them manually behind `STYLEPROOF_CAPTURE_SOURCE_MAPS=1`, exported for the capture build/server. A base-only gap with measured head maps instead points to the next normal baseline capture with those source-map settings. URL counts are deduplicated within each revision side and survive report detail truncation. This does not change J2's warn-only policy.

`captureScriptReach: true` independently enables J2 on `defineStyleMapCapture`,
`defineCrawlCapture` and `CaptureOptions`; default is off. Neither reach setting
has a CLI flag. Binary V8 coverage runs before each `go()` through the map read,
including self-checks/popups. `window: 'navigation'` includes transient loading;
execution does not prove rendering. J2 joins changed source ranges as described below; it never changes a verdict.

`StyleMap.scriptReach` stores `{ version: 1, window, status, projectRootPrefix?, reason?, notes?, scripts }`.
Scripts have a URL, `mapped`/`unmeasured`/`unknown`, and files or a reason. Files
hold `source`, `sourceKey`, optional SHA-256 `contentHash`, and
`executed`/`mixed`/`unexecuted`. With `encoding: 'line-column-tuples'`, ranges are
`[line, startColumn, endColumn]`: 1-based lines, 0-based UTF-16 columns, exclusive
ends.
**Readers may trust only the start column of executed evidence:** the innermost V8
block containing that generated segment was entered, not necessarily every expression in it.
A fifth J2 residual is code after a throwing expression: **an executed anchor means its block
was entered; code after any expression that threw in that block is not proved**.
V8 does not give every potentially throwing expression its own continuation counter.
The 2.2 join must keep that code unknown.
Another V8 residual occurs after optional chains: V8 can end an enclosing idle
continuation early, so later code in the same block can read executed even when
it never ran, for example `if (t) return 1; const i = s?.missing?.x; sink("dead");`.
The counters cannot prove that continuation executed. A separate source-map
attribution residual arises when minifiers merge `flag ? one : one` into `one`,
or hoist `flag ? sink(a) : sink(b)` into `sink(flag ? a : b)`. The anchor may stay
on one original arm while the other arm ran. J2 cannot detect that attribution
from the map; execution alone remains insufficient rendering proof.
All states store anchors, never interpolated extents. The V8 state at the generated start decides entry. A generated extent covering a different-state V8 state interval with no mapping start stays mixed, so a cheap column-zero map cannot hide an idle branch. Only another mapping start for the same source and original line inside that interval preserves separated operands such as `a ?? b`; an idle arrow body on later lines cannot clear its coarse header. Each resumed interval must have its own start; a distant same-counter anchor cannot clear it. Conflicting states at repeated original starts remain mixed. Named J2 residuals, also stored in `notes`, are default
parameter values, destructuring defaults, logical assignment RHS (`||=`, `&&=`, `??=`),
later links of short-circuited optional chains, early-ended optional-chain continuations,
and source-map attribution across merged arms. Another residual is **bodies of generator / async-generator functions that were called but never iterated**: iterator creation can mark the whole function count 1 with no inner idle range. A file whose raw text contains a generator-like pattern has its ran evidence downgraded to unmeasured; this may include files with no generator. The raw patterns are the word `\byield\b`, `function GAP *`, or `* GAP KEY GAP ? GAP <GENERIC> GAP (` with `?` and `<GENERIC>` optional. `GAP` permits whitespace, block comments and line comments. `KEY` accepts optional `#` plus `(?:[\p{ID_Continue}$\\]|\{[\dA-Fa-f]+\})+` with Unicode semantics, including fixed and braced escapes with arbitrarily many leading hex zeros, numeric literals including `.5` and `0x…`, quoted keys `'(?:\\[^]|[^'\\])*'` / `"(?:\\[^]|[^"\\])*"`, or computed keys equivalent to `\[[^]{0,512}?\]`. Generic contents are equivalent to `<[^]{0,512}?>`, including parentheses and newlines. Bounds count Unicode characters. A generator with no `yield` whose computed key or type-parameter list exceeds 512 characters is not detected. Quoted keys accept escaped CR, LF, CRLF, U+2028 and U+2029 line continuations. All source positions are considered; strings, comments, regex bodies and templates are not excluded. Matching raw text, including yield in a string/comment or multiplication-like text, intentionally flags. The whole-file downgrade applies before corroboration, including changes outside a generator and actually iterated bodies. Negative or missing evidence retains its existing status. Whitespace/comment gap ends are precomputed once; key and suffix results are cached, and computed/generic lookaheads inspect at most 512 characters. The scan is linear in file size with those fixed bounds, without a backtracking whole-header regex. Each side scans its full source once; bounded parameter context is unrelated to generator detection. Regex-literal attempts inspect at most 4,096 characters. If a slash-start attempt fails with its window cut off before a line terminator, its remaining line supplies negative evidence only; template and JSX-tag scans stop conservatively too. This intentionally over-flags long division lines, and never re-lexes a truncated regex body as code. Single/double-quoted tokens stop at CR, LF, U+2028 or U+2029; an unterminated quote is one character. V8 can report their containing
block executed when these expressions did not evaluate. The 2.2 join must treat
these expressions as unknown, never reached on this evidence alone. Unmapped text supplies no execution proof. CRLF, CR, LF, U+2028
and U+2029 preserve offsets. Invalid original positions fail; null sources are unmapped.

Keys resolve `sourceRoot` plus `sources[i]`, stripping bundler prefixes such as
`webpack://namespace/` or `vite:`. Absolute filesystem/file-URL paths become
POSIX paths relative to the project root: config directory, then git top level,
then cwd if neither exists. Direct trackers may override `{ projectRoot }`. The
runner resolves this once and reuses it for surfaces, self-checks and popups. Relative HTTP sources retain their resolved URL pathname
without its leading slash. All directories, including nested `src` and monorepo
packages, survive. Vite `/@fs/` and decoded filesystem URL paths use the same
project-root validation. Empty/query-only webpack ignored modules are non-app. Outside-root paths or any collision invalidate involved scripts;
never merge. Empty-host source URIs such as `webpack:///opt/build/...`, including
unknown schemes, are filesystem paths validated before URL parsing. Explicit `/./`
and `/../` paths stay relative. Relative sources that climb above the URL root drop
only the escaping `..` segments when their own `sourcesContent` entry is present
and `sourceRoot` is absent or relative. A scheme-prefixed or absolute `sourceRoot`
cannot authorize clipping. Only `sources[i]` may climb above the URL root;
`sourceRoot` itself must resolve without clipping.
For example, `../src/app.ts` from `/app.js.map` can become `src/app.ts` with a content
hash. A clipped key is accepted only when a regular local project file has the
same SHA-256 as that source's `sourcesContent` entry. The project-relative candidate
is checked first, then the absolute-path or drive-form candidate if it lies inside
the project root. Both require realpath containment without a symlink escape.
Clipped keys must match the file's canonical on-disk path relative to the project
root; case aliases and symlinked components in that path read unknown, even when
the symlink stays inside the project.
The absolute candidate requires the project's exact root spelling; a symlinked or
differently-cased root alias reads unknown.
Directory names supply no proof. Missing files, hash mismatches and outside-root
paths read unknown. A capture without the matching project files, such as a remote
URL capture with a different project root, records clipped sources as unknown.
Missing content or scheme-prefixed traversal still reads unknown. Clipped
keys follow the same collision rule. Relative HTTP sources such as `../home/Home.tsx`
retain URL-path semantics. Stored absolute bundler script URLs become root-relative
or `<outside root>`. Only identities classified as app sources count toward the
segment budget; vendor, null and ignored webpack module sources do not. Hashes come
only from `sourcesContent`; missing/null content has no hash. Only clipped original
files are read for hash verification, synchronously and locally, with an 8 MiB cap
and no network reads. No other original-source files are read. Tab, LF and CR are
removed before URL traversal checks, matching URL parsing. No raw V8 output, maps
or source content is stored.
Source and sourceRoot also trim edge ASCII controls and spaces and normalize backslashes
before classification, so padded absolute paths resolve project-relative.

Maps support inline data, `sourceMappingURL`, and `SourceMap`/`X-SourceMap` headers.
Credentialed CDP reads bypass page JS, fetch patches and request listeners, even
when unrelated runner replay routes exist. Only a route/HAR matcher that matches
the map URL requires credentialed page fetch, with no CDP fallback. Missing or
malformed routing metadata also requires page fetch; it never enables CDP.
Disk reads require a file page and file script, regular file under the input cap,
and AbortSignal; spoofed HTTP `sourceURL` cannot grant disk access.

Deterministic limits: 4 MiB generated UTF-8, 2 MiB mappings, 8 MiB map input,
100,000 **app** segments, 200,000 V8 ranges, 1 MiB evidence/script and 4 MiB/map.
More than 1,000 app scripts after internal-script exclusion replaces the window’s
scripts with one named `<script limit>` unknown entry. Identification has a separate
10,000-record cap before source reads. Playwright and StyleProof’s marked CDP
evaluations do not consume the app cap or self-check residual.
Script excess preserves siblings; total excess produces unknown with no scripts.
Generous backstops are 30 seconds overall and 10 seconds/resource. Reader failures
are evidence gaps, never capture failures. URLs omit credentials, queries,
fragments and machine paths. Missing maps are unmeasured; blobs retain `blob:`.
Unsupported/eval/anonymous URLs and missing metadata remain named unmeasured with
`unsupported script URL`. Recognition of Playwright utility, injected, binding, clock and evaluation scripts
is verified on Playwright 1.61.x (tested 1.61.1), including init wrappers and direct evaluations carrying stack traces.
Init scripts injected into frames created by capture or by app code carry that caller's stack.
On other versions, unrecognised injected scripts stay listed as named unmeasured entries.
StyleProof marks its own init scripts
and CDP evaluations and function reads so they are excluded too.
Discarded injected contexts can leave timer coverage after their source is unavailable.
An unavailable source is excluded by its CDP hash only after an identical source is recognised.
Clock hashes cover its exact direct-install and init-wrapper forms.
The page’s own anonymous/eval scripts stay named unmeasured.

Cache is disabled until navigation load completes, or map reading starts for a
same-document/SPA capture. Positive best-effort coverage makes that script unknown.
Debugger collects script ancestry from arming, with a pause-resume handler installed
first and pauses skipped before enabling it. Read-only ownership detection supports Playwright **1.61.x** (tested 1.61.1).
An absent bridge reports `script coverage ownership unavailable` and warns once/process;
non-Chromium reports `script coverage requires Chromium`. User CDP, active public
coverage and public use during capture (including pre-bound methods) have distinct
unmeasured reasons. No destructive probe occurs. Public starts release the owned
session first; teardown waits until page close while a foreign collector is active.

Direct captures arm `trackScriptReach(page)` before navigation, pass it with
`captureScriptReach: true` to `captureStyleMap`, and dispose in `finally`. Use a
fresh tracker/navigation each time; otherwise evidence is unmeasured. Legacy maps
without the setting have absent evidence. Self-checks compare mapped app anchors/hashes,
excluding generated IDs/URLs/counters. Execution drift becomes unknown with
`script evidence not reproducible: <sourceKey>:<line>`; gap/availability drift uses
`script evidence not reproducible`. Retained mapped scripts also become unknown
and lose their file execution evidence. Script drift never throws, including storage branches.

#### Changed source ranges × execution

Comparison reads `styleproof-manifest.json` on each map directory and diffs those
recorded SHAs. The base is the map actually compared, including an ancestor reused
by CI; the PR merge base and current working files do not replace it. Dirty or
missing SHAs, unavailable git/revisions, and missing script coverage produce named
run-level J2 `unmeasured` gaps. Source maps that are absent/unreadable likewise
produce gaps, even when no changed script unit can be listed.

Git paths start at the git top level. Capture stores `scriptReach.projectRootPrefix`, the config/project root relative to that git top level (empty means repository root). J2 uses each side's recorded prefix, preserving package directories independently of the report working directory. The runner resolves this prefix once at worker setup and shares it with surfaces, self-checks and popups. Lookup has a ten-second timeout. Failed or timed-out lookups persist as `scriptReach.projectRootIssue` and named run-level gaps. Early-return evidence and self-check rewrites retain the prefix. Evidence with no mapped scripts cannot conflict with a measured surface. Missing, conflicting or invalid prefixes produce named run-level gaps and unmeasured units keyed by git path, with side and lines; they never filter changed lines out. A valid prefix remains usable when no captured key matches the changed files: that warning does not drop the changes, which read not loaded. A side with no scriptReach still lists its changed lines using the other side’s validated root identity, with coverage missing.
In submodule or nested-repository projects, capture and report can use different git top levels; source keys then fail to match, producing a named gap and not-loaded units.
Renames are a removal plus an addition; NUL-separated names preserve whitespace and quoted paths. Script/component files and captured source keys enter J2. Every other changed path is counted in the sorted run-level gap "changed files J2 does not judge", with a short preview and bounded `paths` detail plus its full `pathCount`, including MDX, GJS, HTML templates, extensionless files, binary/metadata-only changes and submodule bumps. No extension or absence from captures grants a non-visual exemption. Git uses one all-path raw/patch diff with fixed prefixes, output indicators, ordering and zero inter-hunk context, plus one binary-safe blob batch. It pairs sections by header path (including both sections of a type change) and counts only actual +/- body lines, never context; an unreadable blob leaves a per-file gap while healthy siblings remain judged.
Token shortening, lengthening and joining retain both token ranges. An empty insertion point expands to a containing or touching token, preferring the left neighbour. A token touched only at its left edge does not widen the opposite range into its unchanged suffix. If no token touches the point, its side retains a whole-line unit. EOF-newline-only and CRLF/LF-only changes retain line-scope unmeasured units with a line-ending reason.
Removed ranges use base evidence and added ranges use head evidence. Replacements
retain both sides. SHA-256 hashes bind each source's complete git blob bytes to
captured `sourcesContent`; absent or mismatching hashes read `unmeasured`. J2 root lookup, source diff and blob-batch Git reads have 60-second deadlines. Timeouts are named in run-level gaps or affected file reasons; complete blobs parsed before a batch timeout remain usable.

Only a related single-line replacement is trimmed to changed lexical tokens. Multi-line replacement hunks retain line scope instead of pairing unrelated lines by position; pure in-line insertions/removals first select touching tokens for empty sides, then use whole-line units if none touches. Operator-only changes without lexical tokens use line scope. Full numeric literals (hex/octal/binary, exponents, separators, bigint and leading decimals), private identifiers, regex literals in unambiguous expression positions and delimited JSX text runs retain lexical starts. Slash expressions in division contexts remain ordinary code. Actual added/deleted empty lines remain zero-width line units, unmeasured with "no anchors on an empty line". Git LF line numbers are converted through blob offsets to JavaScript CRLF/CR/LF/U+2028/U+2029 line numbers and UTF-16 columns.
This keeps a change to `a` in `x = a ?? b` separate from the unexecuted `b` fallback.
Templates with substitutions are split: the head chunk through `${` is a token, expressions inside substitutions are lexed normally, and middle/tail chunks are delimiter syntax supplying negative evidence only. A substitution-free template stays atomic. A removed substitution expression stays unmeasured even when the template head ran. Nested templates, expression braces, quoted strings, regex literals and comments preserve substitution boundaries.

Delimited JSX text is consumed before JavaScript comments or templates. Opening tags track expression braces and skip quoted strings/templates, so `=>` inside an attribute does not end the tag. Uncertain tag boundaries and comment-like tails reached through an unrecognized escaped-slash regex carry negative-only lexical evidence; their live starts cannot prove the rest of the line ran. Quoted or slash-prefixed tails after JSX child expressions or closing tags also use negative-only evidence when full element context is unavailable, including paired backticks across siblings.

It does not parse values or infer rendering. Only an anchor at a script token's start can prove that token ran. Every token-bearing part of the range is judged; punctuation anchors, including closing delimiters and JSX closing tags, supply negative evidence only. A token without a start uses negative-only preceding evidence, even after another token or delimiter that ran. Starts inside the changed range judge it first; spans are never extended to flag an unrelated operand that has its own anchor. If no start lies inside the range, J2 uses the nearest anchor at or before its start in the same source, including on an earlier line: the standard source-map lookup. This fallback supplies only negative evidence: an unexecuted start means never-ran and a mixed start means partly-ran. An executed preceding start stays unmeasured, with the reason that it cannot prove this code ran and the bundler may have removed it. Only starts inside the changed range can prove ran. If leading text before the first in-range start contains a script token, its preceding evidence is combined under this same negative-only rule; later executed starts cannot hide idle template text or callback bodies. The fallback names `executionScope: 'preceding-anchor'` and the reason. It never uses a future anchor or another source. The producer retains mixed evidence when a mapped extent hides a different V8 state without a same-source, same-line anchor, so preceding lookup cannot clear an idle nullish fallback. Lines whose only evidence is one column-zero anchor still name `executionScope: 'line'`. Across captures the same original start can witness a previously idle expression; execution can clear mixed evidence only when both came from the same script URL. A different chunk cannot clear it. A readable map whose nonempty sources all resolve to non-app identities records `nonAppSourcesOnly: true`; that entry adds no join gap. An empty app mapping, absent/failed map or older unmarked "no mapped app sources" entry still names a gap.

`report.json.reach.scripts` retains bounded J2 detail, sorted by code point of source
key, side, then numeric source positions. `scriptCounts` counts all original source units, including omitted detail,
separately from J1's existing `counts`. Each unit names its `sourceKey`, `range`,
base/head `side`, `execution`, unit `status`, `why`, optional `executionScope` (`line` or `preceding-anchor`), optional `changeScope: 'line'` for whole changed lines, and fixed `level: 'warn'`. Missing coverage on some captures reads unmeasured, never "not loaded". Residual naming is skipped above 128 UTF-16 code units to bound backtracking and says so; the unit remains unknown. Markdown/HTML coalesce only adjacent equal whole-line units and cap tables at 100 rows. Token ranges always retain their exact columns. JSON also coalesces only whole-line units, recording their original-unit `count`; `scriptCounts` still counts every original unit. It reserves only short count/preview notices, allocates diff findings first, then shares at most 64 KB across J2/J3 units, gap records and full path detail within the remaining JSON byte budget. A named `J2 units truncated: N more` gap in JSON and Markdown/HTML discloses omitted units. Named `J2 gaps truncated: N more` and `J2 gap paths truncated: N more` gaps disclose omitted gap records and paths. Markdown/HTML bound gap records and path detail independently, with counts for anything omitted. Chrome, gallery and content details receive their display budget before advisory reach detail. Truncation wording says details are omitted from the named artifact; `scriptGapCount` retains the real evidence-gap count, excluding presentation notices. For older reports without that count, summaries add the omitted-record count from `J2 gaps truncated: N` to the listed real gaps; unit and path notices add nothing. The report API assessment retains full units and the serialization gaps; reach-complete remains false.
Markdown/HTML group them by status and name file:line:column and side:

| Execution evidence                                                                 | Unit status                            |
| ---------------------------------------------------------------------------------- | -------------------------------------- |
| `never-ran`, `partly-ran`                                                          | `never-rendered`                       |
| `not-loaded` (no captured source on that side), missing maps/hash or hash mismatch | `unmeasured`                           |
| `ran`                                                                              | `unknown`: value; rendering not proved |

J2 treats uncertain values as uncorroborated. The block-entry and source-map attribution residuals above
are never proved by execution; recognizable spellings name the residual in the
reason, and the capture notes retain the full limits for every source. Every ran/unknown unit also names the general throwing-expression continuation limit, even when the throwing call is on an earlier line; report JSON, Markdown and HTML retain that reason. Recognizable, fully delimited function, arrow, method and constructor parameter defaults name their residual only when the changed range is inside the initializer. Return expressions, arrow bodies and later assignments do not inherit that label; a supplied argument still gives no proof the default evaluated. A bounded four-line context on either side (128 UTF-16 code units each) names multiline parameter defaults, including destructured props. Balanced scanning permits arbitrary parenthesis depth within that context; uncertain or truncated headers retain the general notes. TypeScript `.ts`, `.mts`, `.cts` sources and embedded `lang="ts"`, `lang="typescript"` or `type="text/typescript"` blocks bypass JSX-text lexing; Astro script blocks default to TypeScript. Type-parameter-shaped tags in JSX-capable input supply negative evidence only for the header itself; the following expression keeps its own token-start execution. Whole-line ranges can name a default initializer they overlap. A reached
J1/J3 unit can corroborate only the exact same source key, side and source range.
Another value, including one on the same line, never corroborates it. J1 currently
records served CSS without source ranges, so none supplies this proof yet. J3 is
implemented, but records no per-occurrence render provenance and cannot corroborate J2. J2 findings and run-level gaps stay advisory under **both** changeReach
levels, add to existing findings, and prevent reach-complete while unresolved.

## Optional: selective remap (advisory + CI opt-in)

On a large app, capturing every surface on every PR is the slow part. `affectedSurfaces` answers the question that lets you skip most of it: **given the files a change touched, which declared surfaces could have rendered differently?** Everything it doesn't return can reuse its restored base map.

It is **opt-in and never the default gate** — without opt-in the gate still captures every surface and lets the map be the oracle. Soft-pass HOLD: selective remap never soft-greens; compare stays fail-closed on real diffs. The engine is built to be wrong only in the safe direction: when it cannot _prove_ a surface is unaffected, it returns the sentinel `'all'` (re-capture everything). A global stylesheet or token, a vanilla (unscoped) stylesheet, a `createGlobalStyle`, a design-system config, a changed `.vue`/`.svelte`/`.astro` single-file component (its `<style>` can be global), an unbounded `import(x)`, a file it can't place, or a change that reaches a conventional wrapper before any other declared surface (also when the wrapper is itself a declared surface) — all resolve to `'all'`.

Any changed CSS Module (any `.module.*` stylesheet in any letter case: `.module.css`, `.module.scss`, `.module.sass`, `.module.less`, `.module.styl`, `.module.stylus`, `.module.pcss`, `.module.postcss`, `.module.sss`, or a custom loader suffix) re-captures every surface because its rules can style elements outside the files that import it. A stylesheet renamed away counts as changed under its old path too. The filename decides: any `.module.` file whose final extension is not JavaScript, TypeScript or JSON (so also `Card.module.css.liquid`, or a `.module.coffee` file) is treated as a CSS Module. The cost is time, not accuracy: on a project styled mostly with CSS Modules, most pull requests touch one, so selective remap saves little there; it still saves the full capture for code and colocated CSS-in-JS changes that stay local to their importers (a `createGlobalStyle` or other global rule still re-captures every surface).

Wrapper detection matches the files frameworks wrap every page in by convention: `layout`, `template`, `_app`, `_document`, `App`, `main`, `root`, `gatsby-browser` and `gatsby-ssr` with JavaScript/TypeScript extensions (including JSX/TSX); SvelteKit `+layout` files (`.svelte`, `.js`, `.ts`, including `+layout@` resets and `.server` loads); and Vue/Nuxt `App.vue`, `app.vue` and `layouts/*.vue`. A Next app with a custom `pageExtensions` (such as `['page.tsx']`) names its wrappers with extra segments, so these count too, by where Next looks for them: `_app` and `_document` in a `pages/` folder at any depth (`pages/_app.page.tsx`, `src/pages/_document.page.ts`), and `layout` and `template` in an `app/` folder or below it (`app/layout.page.tsx`, `app/shop/template.page.tsx`), each followed by any extra segments and a JavaScript, TypeScript or MDX extension (`pages/_app.mdx`). Selective remap reads no Next config, so the verdict never depends on code that runs. Outside `pages/` and `app/`, files that share a wrapper's base name stay ordinary code (`styles/layout.css.ts`, `components/App.test.tsx`, `src/layout.stories.tsx`). The cost: a vanilla-extract `layout.css.ts` inside `app/` counts as a wrapper, so a change reaching it re-captures every surface. Such a file is usually imported by the real `layout.tsx` beside it, which a change to it reaches anyway, so the cost is usually small. It stops at declared surface entries: in `main.tsx → App.tsx → routes.tsx → pages`, a page-only change still selects just that page. A separate dependency imported directly by `App` or a layout forces a full re-capture, even if tests also import the wrapper. A wrapper that is itself a surface entry still counts, since it renders around every other page too: with a `preview` surface on `pages/_app.tsx` and a `cart` surface, an edit to a `Nav.tsx` that `_app` imports re-captures every surface. When the wrapper check decides the verdict, the `reason` names the changed file and the wrapper, and the wrapper's surface when it is one. A check that runs earlier decides first: a changed CSS Module or global stylesheet gives its own reason, and an unbounded dynamic import anywhere in the graph gives `'all'` without one. The cost: in an SPA whose surface entry is `App.tsx` itself, any change reaching `App` (`App.tsx` itself, or a file it imports other than through a declared page) re-captures every surface. That is correct, since `App` wraps every route; a change that reaches only a page still selects that page and `App`'s surface. Test, spec, story, script, and undeclared-route importers do not by themselves force a full re-capture; a resolved dependency with no declared consumer selects no surfaces. The existing fallback for a changed file with no resolved source importer or declared entry remains. Custom wrappers with other names must be represented by graph edges from each surface they wrap (or selective remap must stay off); arbitrary filenames cannot reveal framework-injected rendering.

**Known limits.** Three setups can still give a scoped verdict that reuses a stale map. Turn selective remap off where they apply (`STYLEPROOF_SELECTIVE_REMAP=0` in CI, which beats the config, and do not act on a scoped `styleproof-affected --base` verdict), so every surface is captured: for the first two, while the app is set up that way; for the third, on any pull request that changes such a module.

- The capture root is inside `pages/` or `app/` (`--root pages`, or such a CI capture root) and the wrappers are named with a custom `pageExtensions` (the graph then names them `_app.page.tsx` or `shop/layout.page.tsx`, without the folder), or a `pageExtensions` entry is neither code nor MDX (`pages/_app.markdown`). Wrapper detection matches none of these names, so a change that reaches only such a wrapper re-captures only the surfaces that import it ([#1520](https://github.com/BenSheridanEdwards/StyleProof/issues/1520)).
- A wrapper imports from a page: `pages/_app.tsx` renders a banner exported by `pages/cart.tsx` around every page, and the banner imports `Nav.tsx`. The check for a wrapper stops at the page, so a change to `Nav.tsx` re-captures only `cart`, and the other pages reuse their maps although the banner renders there too ([#1521](https://github.com/BenSheridanEdwards/StyleProof/issues/1521)).
- A change to a module the Next config imports, such as a `settings.mjs` that sets `pageExtensions`. A change to `next.config.*` itself re-captures every surface, but a module it imports counts only for the surfaces that import it in the graph, although it can change which files Next treats as pages and wrappers ([#1522](https://github.com/BenSheridanEdwards/StyleProof/issues/1522)).

**CI / Action map path:** set `STYLEPROOF_SELECTIVE_REMAP=1` (or `affected.selectiveRemap: true` in config) so `styleproof-ci` plans a selective head capture when a usable base is present and the verdict is scoped. It logs selective ON/OFF, recapture/reuse counts, and the fail-closed reason when remapping all. Missing graph/surfaces/base, an unbounded verdict, or any base surface (by its authoring key) not listed in `affected.surfaces` falls back to a full remap — never silent under-capture. Requires the same `affected.surfaces` / `affected.graph` inputs as `styleproof-affected`, read from `styleproof.affected.json` or `styleproof.config.json` (not from a config that runs code), and applies the same **Inside**, **Under its own name**, **Resolved** and **Plain data** rules to the base-to-head diff, with the capture root in place of `--root`. CI checks out the head commit, so it skips the **Committed** check.

The module graph is an **input**, so StyleProof stays framework-agnostic and adds no dependency. Produce it with any tool whose output you can shape into `{ from, to }` edges — [dependency-cruiser](https://www.npmjs.com/package/dependency-cruiser)'s `modules[].dependencies[]` maps directly:

Multiple surface keys may share an entry module (for example, resting and open states). A change reaching that module selects every associated surface, including entries using equivalent `./` path spellings.

```ts
import { affectedSurfaces } from 'styleproof';
import { readFileSync } from 'node:fs';

// A dependency-cruiser run: `depcruise src --no-config --ts-config tsconfig.json --output-type json`
const cruise = JSON.parse(readFileSync('dc.json', 'utf8'));
const graph = cruise.modules.flatMap((m) =>
  (m.dependencies ?? []).map((d) => ({ from: m.source, to: d.resolved, dynamic: d.dynamic })),
);

const result = affectedSurfaces({
  changedFiles: ['src/components/PriceTable.tsx'], // changed paths; see the rename note below
  surfaces: { home: 'src/pages/Home.tsx', pricing: 'src/pages/Pricing.tsx' },
  graph,
  files: cruise.modules.map((m) => m.source),
  readFile: (p) => readFileSync(p, 'utf8'),
});
// → Set { 'pricing' }  (capture only these; reuse the base map for the rest)
// → 'all'              (some change couldn't be bounded — capture everything)
```

Renames: pass a renamed file's destination path, and also its old path when the old path was a stylesheet or a conventional wrapper (such as a Next `layout.tsx` or `pages/_app.page.tsx`, an SPA `App.tsx` or a SvelteKit `+layout.svelte`), because a stylesheet renamed away still changed the pages it styled, and a wrapper renamed away no longer wraps pages that never imported it. Passing the old path of a renamed code file makes the verdict `'all'` (the old file can no longer be read), so a wrapper renamed away re-captures every surface. This is what `styleproof-affected` and the CI planner do with `git diff --no-relative --name-status -z` (repository-root paths, so a `diff.relative` setting cannot hide changes outside the package). Pass an Array or Set for either input to read them independently. If `changedFiles` and `files` are different objects and neither is an Array or Set, the verdict is `'all'` because they may share a cursor. The same object is read once.

<!-- prettier-ignore -->
A computed `import(`../dir/${x}`)` is treated as a bundler **context module** (every file under that dir is a possible target, whatever its kind, and a prefix that stops inside a filename such as `../dir/card-${x}` covers `../dir/`, so precision there is directory-level, never a miss; a prefix whose last segment is `.` or `..`, such as `../dir/..${x}`, can leave that dir and resolves to `'all'`; context recovery may only widen a change already placed by a resolved source import or declared surface entry; a code file, stylesheet or asset placed only by a computed import resolves to `'all'`, including when its only graph importer is an ignored `node_modules` file; CSS `url()`/`@font-face` asset dependencies remain unmodelled). One **residual** stays `'scope'` by design: the CSS-in-JS global list (`createGlobalStyle`, `injectGlobal`, `globalStyle`, …) must match the libraries you use — an allowlist can't fail closed on an _unknown_ member, so an unrecognized global API in a `.tsx` can make a scoped verdict unsound. Treat an unsupported styling system as a reason to skip selective remap. Because a PR-time miss would be silent, always let `main` (or a scheduled run) capture **all** surfaces as the trust-but-verify net.

### Show the skip list, then wire it into CI

Computed-import context directories include nested folders. For example, ``import(`../components/${name}`)`` can load `components/nested/Card.tsx`; changes to that code file add the importing surface when the changed file also has a resolved source importer. Without that importer (or a declared surface entry), the verdict is `'all'`, even for code previously scoped through a computed import alone. Sibling directories such as `components-extra` remain outside that context.

Before you trust a skip, print it. `explainAffectedSurfaces(result, allSurfaceKeys)` renders the verdict as reviewer-checkable lines — which surfaces re-capture and which reuse their restored base map — and takes an optional reason string for the `'all'` case:

```ts
import { affectedSurfaces, explainAffectedSurfaces } from 'styleproof';

const result = affectedSurfaces(/* … */);
console.log(explainAffectedSurfaces(result, Object.keys(surfaces)));
```

A scoped change (only `dashboard`'s subtree touched) prints:

```
selective remap: ON → re-capture 1, reuse 2 from base
  ↻ dashboard (re-capture — a changed file reaches it)
  ✓ home (reuse base map — no changed file reaches it)
  ✓ pricing (reuse base map — no changed file reaches it)
```

A global/token change fails closed to a full re-capture:

```
selective remap: OFF → re-capture all 3 surface(s) — src/tokens.css is a global (unscoped) stylesheet
  ↻ dashboard (re-capture)
  ↻ home (re-capture)
  ↻ pricing (re-capture)
```

The whole recipe is packaged as the **`styleproof-affected`** CLI — it maps a dependency-cruiser JSON into edges, derives the changed files from git (or takes them explicitly), calls `affectedSurfaces`, and prints `explainAffectedSurfaces`. Declare the key → entry-module map, graph path, and base ref once in the `affected` block of `styleproof.config.json` and the command runs bare; exit `0` is a scoped verdict, exit `3` means unbounded (re-capture everything):

```sh
# A CI step before capture (opt-in; the default gate captures every surface)
# --ts-config lets path aliases resolve; leave it out when the project has no tsconfig.json
npx dependency-cruiser src --no-config --ts-config tsconfig.json --output-type json > dc.json
if npx styleproof-affected --graph dc.json --surfaces styleproof.surfaces.json --base origin/main --json > verdict.json; then
  : # capture only .recapture from verdict.json; copy each .reuse surface's restored base map forward
else
  npx styleproof-map   # unbounded change (or usage error): capture everything
fi
```

With `--base`, the verdict is scoped only when everything it reads can be compared with the base. Otherwise it is `all`, and its `reason` says why in one line:

- **Committed.** The working tree must match `HEAD`: an uncommitted edit, an untracked file or a file removed only from the index makes the verdict `all`. Two files are allowed: the `--graph` file, which the recipe regenerates (unless a page imports it, it is a symlink, or it also holds the surfaces map or StyleProof settings), and the file the verdict is written into (`> verdict.json`). Run it on a clean checkout, as CI does, and list generated files in `.gitignore`. Files Git ignores are not seen ([#1477](https://github.com/BenSheridanEdwards/StyleProof/issues/1477)), so keep every file a page reads tracked.
- **Inside `--root`.** A committed change outside the package, or a `--root` outside the worktree Git reports, makes it `all`.
- **Under its own name.** A symlink that changed, or a graph path that is not the one plain path from `--root` to its file, makes it `all`: an absolute path, a backslash (Windows reads it as a separator), a `:` (Windows can read `C:src/x.js` as `src/x.js` on drive C:, so every name with a `:` counts, a POSIX file name such as `src/a:b.js` included), a `..` or `.` segment (so `../app/src/x.js` and `../shared/x.js` count), a symlink anywhere on it (including links a package manager makes under `node_modules`), or a spelling that differs from the name on disk, such as its case. Each graph path is checked as the graph spells it, so `link/../x` counts. A graph that names its files by resolved, relative paths (dependency-cruiser's default) is not affected. `--root`, `--graph`, `--surfaces` and the `affected.graph` and `affected.surfaces` paths are resolved as the operating system resolves them, so `link/..` climbs from where `link` points.
- **Resolved.** Every import in the graph must be resolved. An import dependency-cruiser could not resolve (`couldNotResolve`) makes it `all`, and the `reason` names the import and the file that has it: a path alias such as `@/lib/x` that dependency-cruiser was not told about, a relative import of a missing file such as `./missing.js`, or a bundler's virtual module such as `virtual:pwa-register`. Through an unresolved import a page can reach a file the graph does not connect it to, and a scoped verdict would reuse that page's old map. Pass your `tsconfig.json` (`--ts-config`, as in the recipe above; leave it out when the project has none, since dependency-cruiser stops on a missing file) or your webpack config (`--webpack-config`) so aliases resolve. `--ts-config` reads the file you name and what it `extends`, not the files it lists under `references`: when the aliases live in a referenced file such as `tsconfig.app.json`, name that file instead. Do not leave an unresolved import out of the graph (`--exclude`) to get a scoped verdict: the verdict does not follow an edge the graph leaves out, and an import that names no file, such as a virtual module, can still load files from the repository. A page that imports a virtual module therefore re-captures every surface on every run ([#1511](https://github.com/BenSheridanEdwards/StyleProof/issues/1511)). The `reason` names the first unresolved import only and does not guess what it is (`virtual:theme` can be a virtual module or a tsconfig alias): it says every surface is re-captured while the import stays unresolved, suggests passing the tsconfig or webpack config that declares it if it is a path alias, and says a virtual module or a URL never resolves. Fix what it names and run again to see the rest. Node built-ins (`node:fs`, written `fs`) and resolved packages are not affected.
- **Plain data.** No input comes from a config that runs code. `surfaces`, `graph` and `base` are read, in this order of precedence, from the flags, from `styleproof.affected.json` in the config file's folder (the same keys as the `affected` block), and from `styleproof.config.json`. When `styleproof.config.ts`, `.mjs` or `.js` supplies one of them and nothing plainer overrides it, the verdict is `all`; move the affected block from that file to `styleproof.affected.json`. Such a config may still set `affected.selectiveRemap`. `styleproof.affected.json`, `styleproof.config.json` when an input in effect comes from it (`affected.selectiveRemap` included, in CI), and the surfaces map (the `--surfaces` file, the file `affected.surfaces` names, or the file holding the map inline) must be tracked, inside `--root`, not symlinks and unchanged since the base. A change to any `styleproof.config.*` file or to `styleproof.affected.json` also makes it `all`.

When the graph cannot place a changed file and that alone makes the verdict `all`, the `reason` names the file.

The capture-the-subset step stays yours (it depends on your map layout), but the graph mapping, diffing, verdict, and skip-list printing no longer are. `main` re-captures everything, so a PR-time miss is still caught at merge. The programmatic `affectedSurfaces` API above remains for custom pipelines.

## Forced-state capture resource limits

Forced hover, focus and active capture reads the whole unignored document for
each control, including sibling and ancestor effects. It defaults to 2,000
elements per read and 32,000 legacy element reads. Form states have their own
32,000-read allowance; they never spend the legacy allowance. In document scope, a static page with `E` elements
and `T` controls needs `4 * E * T` reads: one resting read and three forced reads
per control. Legacy truncation persists `statesSkipped: true` and prevents state
certification. Form allowance/shared-baseline omissions are recorded in
`stateLayerOmissions`: matching omissions on both sides preserve legacy certification.
One-sided layers, read failures, and resting drift remain uncertified. See
[forced-state capture](forced-state-capture.md) for the full contract.

Set `maxForcedStateElements`, `maxForcedStateScanWork`, and `maxFormStateScanWork` on
`captureStyleMap`, `defineStyleMapCapture`, or `defineCrawlCapture` to choose an
explicit allowance. All three must be positive safe integers. For example:

```ts
defineStyleMapCapture({
  dir: process.env.STYLEPROOF_DIR,
  maxForcedStateScanWork: 80_000,
  maxFormStateScanWork: 80_000,
  surfaces: [
    {
      key: 'home',
      widths: [1280],
      go: async (page) => {
        await page.goto('/');
      },
    },
  ],
});
```

Surfaces can override any of these values. Variants and live states inherit their
surface's values and can override them independently. State recipes and popup
captures inherit their surface's values. Each primary capture and self-check
gets the same resolved limits and a fresh allowance.

Increasing a limit does not make capture faster or extend `surfaceTimeoutMs`.
Measure complete capture and self-check time before increasing allowances for
large pages. Raising `maxInteractive` alone does not change either scan limit.
These options do not disable states, sample controls, or certify truncated maps.
CLI URL/crawl commands do not expose these options.

Form work adds at most two forced variations per eligible control and one baseline
charge, compared with the legacy sweep's three variations and baseline. Shared
baselines/counts and resolved nodes are reused, reset waits overlap, and the
resting baseline is checked after the sweep. Drift discards form evidence. All
six forced screenshot layers are written, even when a form layer has no eligible
owners, adding three screenshot layers while keeping pixel pairs complete.
See [form applicability and owner comparability](forced-state-capture.md).

### Stylesheet-derived read scope

Whole-document reads keep `4 * E * T` growing with both the page and its controls,
so a populated board (thousands of elements, hundreds of controls) can need
millions of reads. Set `forcedStateScope: 'stylesheet'` to let each read compare
only the elements the page's own state selectors can reach from the forced
control:

- **subtree** (the control and its descendants) when every `:hover`, `:focus`,
  `:focus-visible` and `:active` selector reaches only descendants, for example
  `.btn:hover`, `.btn:hover .label` or Tailwind `group-hover:`;
- **parent subtree** when a state selector contains a sibling combinator
  (`.btn:hover ~ .panel`, Tailwind `peer-hover:`);
- **document**, with a warning naming the rule, when any state selector uses
  `:has()`, `:focus-within`, `:host`/`::slotted`/`::part`, an `:nth-*(… of S)`
  list or an `@scope` prelude, or when a stylesheet cannot be read.

The scope is chosen once per capture from `document.styleSheets` and adopted
sheets; the user-agent stylesheet's state rules only restyle the control itself.
The default stays `'document'`. Layout ripple is the one thing the narrower read
does not record on neighbours: if a forced state resizes the control, its own
delta (for example `border-width`) is captured, but another element's resolved
`width` that moved because of it is not. Budgets, truncation and `statesSkipped`
work exactly as above, and surfaces, variants and live states inherit and
override `forcedStateScope` like the two limits.

```ts
defineStyleMapCapture({
  dir: process.env.STYLEPROOF_DIR,
  forcedStateScope: 'stylesheet',
  surfaces: [{ key: 'board', widths: [1280], go: async (page) => page.goto('/board') }],
});
```

## Reference

**Action `BenSheridanEdwards/StyleProof@v10`** — inputs (every input declared in [`action.yml`](https://github.com/BenSheridanEdwards/StyleProof/blob/main/action.yml)):

| Input                    | Default                      | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseline-dir`           | _required_                   | Base-branch captures dir (`.json.gz` + `.png`) restored from `styleproof-maps` or freshly captured in CI.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `fresh-dir`              | _required_                   | PR-head captures restored from `styleproof-maps` or freshly captured in CI.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `capture-outcome`        | `success`                    | Capture step outcome or `workflow_run` conclusion. Only `success` processes maps; `cancelled`/`timed_out` request a re-run as cancelled, and other non-success outcomes fail capture. Set the calling Action step to `if: always()` so it can replace an earlier status on capture failure. No PR comment is changed for a failed capture.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `mode`                   | `certify`                    | `certify`, `review-gate`, `migration`, or `advisory`; any other value fails the run (exit 2). `certify` fails the job on any reviewable diff (subject to `fail-on-diff`). `review-gate` sets the `status-context` commit status instead of failing and shows the approval box. `migration` uses review-gate semantics and passes `--migration` to `styleproof-diff` and `styleproof-report`, so added/removed elements are reviewable alongside style changes and the report shows Changed styles, New surfaces, and New/removed elements. `advisory` posts the comment and report, sets an always-green status (except fork-PR captures, which stay `pending` until a maintainer approves), shows no approval box for same-repo PRs, and never fails the job on style changes. With `mode: advisory` only (not the config-only `blocking: 'advisory'`), a spec with no `expected` page list is flagged in one plain line instead of failing the job, when nothing else stops certification. See the mode notes below. |
| `fail-on-diff`           | `true`                       | Certify mode: fail the job when `changed` is true. Read only when `mode` is `certify` and `require-approval` is not `true`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `require-approval`       | `false`                      | Review-gate switch: with `mode: certify`, `true` behaves like `mode: review-gate` (commit status instead of failure; `fail-on-diff` is ignored). No effect in `advisory` mode, which stays non-blocking.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `status-context`         | `StyleProof`                 | Commit-status name set in review-gate, migration, and advisory modes, and in certify mode run from `workflow_run`. Must match the approve workflow and branch protection.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `require-state-identity` | `false`                      | Require explicit, matching product-state identity on every paired capture (passes `--require-state-identity` to diff and report). Missing, malformed, or mismatched identity is non-certifying and cannot be approved. Must be `true` or `false`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `base-capture-failed`    | `false`                      | Mark a bare baseline caused by a capture failure with zero maps; the report and comment say the base could not be captured (no page listed as new), the job fails and the status is red as `DEGRADED_BASELINE`. Keep `false` for partial baselines with tolerated per-surface failures.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `policy-dir`             | none                         | Report job without a checkout (the two-job layout): the folder holding the project's StyleProof settings as `styleproof-policy` recorded them in the capture job. Read as data only (one bounded JSON file of an exact shape, never run); the acknowledgement files go back into the empty workspace and the config's gate-policy keys replace config discovery. A missing, malformed or refused snapshot writes nothing and uses the built-in defaults, and the comment and job output say so in one line.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `include-content`        | `false`                      | Render advisory content and DOM-structure evidence in the durable report; never changes the style verdict.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `comment-marker`         | `<!-- styleproof-report -->` | HTML comment used to upsert the PR report. Set a distinct value when more than one Action runs on the same PR; in artifact mode the marker also names the report artifact so instances cannot collide. Only the canonical marker is approvable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `report-storage`         | `artifact`                   | Report delivery: `artifact` uploads the report as a bounded-retention workflow artifact — nothing enters git history; `release` uploads it the same way and also keeps the images the comment shows on the shared **StyleProof report images** pre-release (tag `styleproof-images`), so the comment shows each change's before, after and Where map on public and private repositories (needs `contents: write`; without it, or when a rule or upload stops it, the comment is artifact's plus one line saying why — the job never fails for it). In the one-job layout that `contents: write` token is given to the job that runs the pull request's code; `--workflow split` keeps it in the report stage, which never checks out or runs that code, so use split with `release`. `branch` publishes it to the `report-branch` orphan branch for an in-browser rendered report. `styleproof-init --storage release` writes `release`. Any other value fails.                                                        |
| `report-upload`          | `on-change`                  | `on-change` skips artifact and branch publication for a trusted `NO_REVIEWABLE_STYLE_CHANGES` verdict with no included advisory content changes. Style-review and failure verdicts, untrusted fork captures, and included content changes still publish. `always` keeps clean-run publication. Any other value fails.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `report-max-bytes`       | `2000000`                    | Positive integer byte ceiling for `report.html`; Markdown and JSON receipts are excluded; no `crops/`. Images are embedded by priority; omitted images have captions and a notice. Publication fails with an input-specific error if HTML text cannot fit. Branch storage is unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `report-retention-days`  | `14`                         | Days the report artifact is kept when `report-storage` is `artifact`. Must be a positive integer in either storage mode; `0` is rejected. GitHub caps retention at 90 days unless repository settings allow more.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `report-branch`          | `styleproof-reports`         | Orphan branch that stores reports (created on first run), one `pr-<n>/` folder per PR or `run-<run_id>/` per run without a resolved PR. Used only when `report-storage` is `branch`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `github-token`           | `${{ github.token }}`        | Token used to push the report branch, post the PR comment, and set the commit status.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

**Baseline selection:** the additional Action input `comparison-base` defaults to
`pull-request-base` (trusted PR base tip B, no comparison API call). Its only other
accepted value is `merge-base`, deriving A from the immutable trusted B...H GitHub
comparison in the base repository. It requires `contents: read` for private
repositories, exact returned `base_commit.sha === B`, and a full lowercase
`merge_base_commit.sha`. Invalid input, API failure or invalid provenance fails
closed with no base-tip, branch-ref or artifact-identity fallback.

The Action outputs record which base it used: `base-sha` (the expected "before"
commit), `comparison-base` (`pull-request-base` or `merge-base`) and
`base-tip-sha` (the trusted PR base tip B). Under `pull-request-base`,
`base-tip-sha` equals `base-sha`; under `merge-base`, `base-sha` is A and
`base-tip-sha` is B, so the two differ once the base branch has moved. All three
are empty when no PR context resolves.

The capture producer must actually capture A/H using the same immutable tuple and
canonical GitHub comparison as the verifier. The input does not change capture
workflows. Diff, report and source-binding receipts all use the same selected A/H;
fork/manual approval, required state identity and certification gates are unchanged.
Captured `workflow_run.head_sha` remains the status target. Later target history
and multiple-best-ancestor ambiguity can prevent agreement with an older/local-Git
capture and must not be repaired from artifacts. See
[setup and limitations](setup.md#merge-base-comparison).

Mode notes, from the step conditions in `action.yml`:

- The fail-on-diff step runs only when `mode` is `certify`, `fail-on-diff` is `true`, and `require-approval` is not `true`. No other mode reads `fail-on-diff`.
- The commit status is set when `require-approval` is `true` or `mode` is `review-gate`, `migration`, or `advisory`. In advisory mode (or when the config sets `blocking: 'advisory'`) the status is `success`, except for a fork PR whose maps came from the untrusted capture job: that status is `pending` until a maintainer approves. A same-repo advisory status never asks for a tick, since its comment has no approval box: with changes to review it reads "StyleProof found changes to review — advisory, the check stays green", or "Approved by …" when an approval already stands for the commit.
- Setup failures recover the PR head from trusted event data without the built runtime and write an unapprovable failure requesting a re-run. Failed captures and cancelled/timed-out runs replace pending or earlier verdicts with `failure` and a re-run description. Cancellation or timeout during setup without a composite failure writes no terminal status, so concurrency cancellation cannot overwrite a newer verdict. Before a failure write, a newer status target or trusted report receipt for the same head can prove that a later run already took over; unknown order fails closed. A later attempt receipt still suppresses an older attempt. Late reports read the current PR head from the API and skip only the comment when that head moved, while still writing the status on their own commit. A later report receipt for the same head skips both comment and status. A superseded review-pending result also suppresses all later comment and status delivery. Cross-run comment receipts trust only `github-actions[bot]`; same-run attempt receipts retain bot or verified writer checks. With a personal-access or App token, cross-run ordering relies on the status receipt. For non-success capture outcomes, terminal failure writes check the live PR via the API and skip only proven closed PRs or moved heads; lookup errors warn and still write failure. `action_required` reports "StyleProof capture awaits workflow approval — approve, then re-run" as an unapprovable failure.
- Generated single and split capture jobs use per-PR job concurrency; split report jobs use head repository plus branch concurrency. Each cancels its superseded job. Branch storage's publish-base and pruning jobs remain independent. Refresh existing scaffolds with `npx styleproof-init --upgrade`.
- Certify mode also sets the commit status when the Action runs from `workflow_run` (the `--workflow split` report job), with `fail-on-diff: true` and `require-approval` not `true`. That job runs on the default branch, so its own failure never shows on the PR. The status is `pending` while the report runs, then `failure` on any reviewable diff or evidence failure and is never approvable, `success` when clean, and `pending` for a fork PR's clean capture. A failed publish, comment or status write sets it to `failure`, so an earlier `success` on the same commit cannot stand. A report already superseded by a newer successful capture run or attempt for the same head commit skips its status write. A newer failed, cancelled, unfinished or unknown capture instead triggers `failure`, since it cannot be relied on to deliver a replacement verdict. Successful writes recheck that order: if superseded during the write, or if order cannot be proved, the status turns red so a delayed API response cannot leave stale green. A failed status request also triggers corrective `failure` even when superseded, since a lost response may hide an applied `success`. This conservatively fails even if the newer capture is also clean. From `pull_request`, certify sets no status: the failing job is the gate.
- Approval is revalidated before comment and status writes, then checked again after ticked comments and approval-dependent success statuses. Validated re-ticks use their current receipt and attribution; withdrawals require sign-off again (pending for forks). Only proven supersession suppresses delivery: unreadable ownership or a missing report comment instead ends with a terminal non-green status. A failed permission lookup gives a user-authored later receipt no ownership authority. Bounded re-check exhaustion requires fresh sign-off and clears the checkbox without preserving an older approval. Reconciliation reads the live receipt-checked comment and replaces only the existing approval line and matching guidance, using small environment values rather than full comment bodies. GitHub's API cannot close the remaining read-to-write window.
- Starting in **10.0.0**, review-gate semantics (`require-approval: true`, `mode: review-gate`, or `mode: migration`) leave a completed job green when `STYLE_REVIEW_REQUIRED` awaits approval. The `StyleProof` commit status alone gates review: require the `status-context` name in branch protection or a ruleset. Boolean config `blocking` values remain accepted and no longer affect the job conclusion.
- Advisory mode never fails the job on style changes or Change Reach findings, but the evidence hard gates still run in every mode: `base-capture-failed: true`, `PARTIAL_BASELINE`, unacknowledged navigable removals (unless `gateInventoryRemovals: false`), and `CERTIFICATION_FAILED` / `DATA_RESIDUE_UNACKNOWLEDGED` each fail the job. A base that could not be captured (`base-capture-failed: true`) also turns the `StyleProof` status red, as a failed capture does; the other evidence failures keep the advisory status as it was.
- One exception, with `mode: advisory` only (a config-only `blocking: 'advisory'` does not get it): a spec with no `expected` page list (the default crawl scaffold declares none). The Action passes `--allow-unasserted-completeness` to `styleproof-diff` and `styleproof-report`, and the shared verdict re-checks the run with coverage counted as complete. When nothing else stops certification, the trust state is `STYLE_REVIEW_REQUIRED` or `NO_REVIEWABLE_STYLE_CHANGES` and the job passes. The comment ends with one plain line, the run summary and the report (when one is published) open with it, and the `StyleProof` status carries a matching sentence. The line names the pages compared (found from the site's own links when the crawl marked its capture, otherwise the pages captured), says that without a declared list StyleProof cannot tell whether those are all of the pages (a page gone from the base is still reported), and gives the exact `expected: [...]` to add to the spec. Past 12 pages the line names the count and a folded "All N page keys" block under it, in the comment and the run summary, lists every key. A page the run removed is named and left out of the list. `report.json` records `pageList`, `pageListUndeclared` and `certifiesFully: false`. Any second gap (unknown or unproven determinism, a declared page not captured, report/diff disagreement, a held Change Reach gate, a partial or degraded baseline, inventory removals, data residue) keeps `CERTIFICATION_FAILED` or its own state and fails the job as before. Certify, review-gate and migration modes never pass the flag.
- A pull request whose only news is pages, stories or popups that are wholly new, with any wholly gone (no style, DOM or state change, no added or removed element, no inventory change) is `STYLE_REVIEW_REQUIRED`: a page or story the base never had is captured twice on the head (see [Deterministic by default](#deterministic-by-default)), so it no longer makes determinism unproven. A page is new only when the base has no capture of it at any width, and gone only when the head has none; a width added or dropped on a page both sides have is never named, and a pull request that only removes pages keeps the comment it had. A popup is a surface of its own: a new popup is named as new, also when its page is on both sides and replays, and a new popup on a new page is named next to its page. So the comment and `report.json` change only when the head has a page, story or popup the base has no capture of at any width; a pull request that only removes pages, or only adds or drops a width of a page both sides have, keeps them exactly as before. Advisory mode passes and shows the pages for review. Certify mode fails the job, and the comment's last line names the pages and says that certify accepts no difference: in every generated layout the base is the pull request's base commit, so nothing done inside the pull request lets the change through (rebuilding the map does not), the change becomes part of the base once the pull request is merged, and review-gate or advisory mode is the way to let it through inside a pull request. Review-gate mode keeps the status red until **Approve all changes** is ticked, and the last line names the pages and the tick. The verdict step records the pages and popups in `report.json` as `surfaceNews` (`{ added, removed }`), only on such a run.

Outputs are `changed`, `content-changes`, `report-url`, `trust-state`, `data-residue-keys` (JSON array of unacknowledged `<surface>·<endpoint>` residue keys), `audit-json` (absolute path to the durable audit-trail file `styleproof-audit.json`), and the baseline-selection outputs `base-sha`, `comparison-base`, and `base-tip-sha` (see Baseline selection above). `trust-state` distinguishes a clean style comparison (`NO_REVIEWABLE_STYLE_CHANGES`), style review (`STYLE_REVIEW_REQUIRED`), unapprovable evidence failures, `PARTIAL_BASELINE` (named surface+SHA failed on the base bundle — not a recapture failure; approval cannot clear), `DEGRADED_BASELINE` (the base capture failed with zero maps, so the receipt is head-only evidence rather than a comparison), and publication failure. `content-changes` is the advisory count rendered when `include-content` is enabled; it never changes `changed` or the gate status. `styleproof-diff --json` carries `explainedMissingBaselineSurfaces` and `partialBaseline` so consumers need not reimplement `@auto` width matching. The action **self-verifies** the publish before exposing `report-url`: under `report-storage: branch` it reads the report back at the exact commit it advertises and requires the embedded receipt to name this run's head SHA, run id, and attempt — a dead or mismatched report fails the action rather than shipping a green run with an untrustworthy URL, so consumers don't need their own read-back check. Under `report-storage: artifact` (and `release`) the report is the run's own immutable upload and `report-url` is its artifact entry, so the approval workflow reads the same evidence back out of the artifact before a tick can turn the gate green. When `report-upload: on-change` skips clean-run publication, `report-url` is empty; the verdict stays in the comment and run summary, with no report link, digest marker, or expiry footer.

Config discovery checks `styleproof.config.ts`, `styleproof.config.mjs`, `styleproof.config.js`, then `styleproof.config.json`, nearest first. The start folder and its config are always accepted. Trusted parent folders on POSIX are owned by you or root and are not world-writable; a parent whose metadata cannot be read is also unsafe. Group-write is allowed, so members of that group can plant a config. The first unsafe ancestor ends discovery; if a config exists there or above it, a stat-only `styleproof: warning:` names the skipped config, unsafe folder and reason once per process without reading or evaluating the file. It says the file was not loaded, built-in defaults apply, and to run from the folder that holds the config; on POSIX, alternatively fix ownership or remove world-write permission. A config file found in a parent folder must pass the same owner and world-write checks as its folder; otherwise that warning names it as an unsafe config file and discovery ends there. A symlinked config is checked at its target file, not the target's folder. Any `.git` file or directory in an accepted folder ends discovery. macOS ACLs are not considered. A discovered `.ts`, `.mjs` or `.js` config is evaluated and runs with your permissions; a `.json` config is parsed. On Windows, no owner or write check applies to parent folders or their config files. The nearest folder at or above the start folder that holds any `.git` file or directory counts as the repository root, and every folder from the start folder up to it is searched. Outside a repository only the start folder is searched, with the same warning if a parent config is skipped, naming the Windows rule. Missing-config and missing-spec errors name the skipped file instead of claiming no config was found. The `.git` entry is not validated, so anyone who can create a `.git` in a shared ancestor (for example `C:\Users\Public` or `D:\`) and a `styleproof.config.*` in that folder or any folder between it and the start folder can get that config loaded, without the skipped-config warning, by StyleProof started in a non-git folder below it. On Windows, keep a config in the folder you run from (the nearest config wins, so no ancestor config is read), run inside the project's own git repository (its `.git` ends discovery), and avoid running from below folders other users can write to. These Windows rules have unit tests that set `process.platform` to `win32` on macOS or Linux: the outside-a-repository skip, the `.git` boundary walk up from a nested folder, the stop at the nearest `.git`, and the planted-`.git` case, including the missing owner and write checks. None of these Windows rules is verified natively, including Windows ACLs and upward discovery across drive-letter or UNC paths; the Windows CI smoke job loads only a config in the start folder. Run from the folder that holds the config to preserve loading in Windows non-git projects, root container jobs below runner-owned checkouts, world-writable checkouts, or parents owned by another non-root user.

**Config file `styleproof.config.ts`** (optional, at the repo root) — the one place a project declares its facts. CLIs discover it by walking upward from the current working directory to the git root (`styleproof.config.ts` / `.mjs` / `.js` / `.json`), so a package-subdirectory cwd (for example `working-directory: hud`) still finds the repo-root file (subject to the trusted-parent rule above). Relative file-path fields (`spec`, `crawl.setup`, `crawl.authBoundaryExclude`, `crawl.incompleteUiExclude`, `crawl.out`, `coverage.manifest`, `affected.graph`, and `affected.surfaces` when it is a path) resolve from the config file's directory, not from `process.cwd()`. When a discovered `.ts` is evaluated, `styleproof` and peer packages resolve from that file's directory and the nearest package root walking up from it — not only `process.cwd()`. Linked git worktrees (`styleproof-ci` probes without their own `node_modules`) also search the main working tree's matching package roots so a host install stays visible. If the package still cannot be resolved, StyleProof fails closed and names those searched roots. A missing spec after that walk fails closed and lists every config path that was searched, naming any skipped config. A parent config rejected by the trust rules is not loaded and built-in defaults apply, with the warning described above. The Action reads the gate-policy keys; every CLI reads the project-default keys as its lowest-precedence layer (explicit flag > environment variable > this file > built-in default). A malformed file or wrongly-typed key fails loudly — config you wrote is never silently dropped:

```ts
// styleproof.config.ts
import { defineConfig } from 'styleproof';

export default defineConfig({
  spec: 'e2e/styleproof.spec.ts',
  roots: ['hud'],
});
```

`styleproof.config.ts` is the supported format with full IDE autocomplete. A JS-shaped `.ts` (no type syntax) is evaluated directly. Files that need type stripping load on every supported Node (natively from 22.18, through `--experimental-strip-types` before that) but need a resolvable `styleproof` package from the config file's directory, nearest package root, or — for a linked probe worktree — the main working tree's matching package root. If that file is found but cannot be evaluated, StyleProof fails closed and names the path, the reason, and the package roots it searched — it does not invent `{}` or `e2e/styleproof.spec.ts`, and a sibling `styleproof.config.json` does not override the discovered `.ts` for policy or spec. When no `.ts` is present, `.mjs` / `.js` load in both synchronous consumers (capture specs, diff/report, and Action policy) and asynchronous CLIs, ahead of sibling JSON. JavaScript is imported at its original path, so relative imports, `import.meta.url`, top-level await, and the package module format for `.js` retain their Node behavior. Dynamic module code sees the caller's working directory; declared file-path fields still resolve from the config directory. Config logging does not corrupt policy loading, and background handles opened during a successful import do not hold up capture or comparison. Module errors or invalid known fields fail closed instead of falling back to JSON; policy is validated before serialization so function values or `toJSON` cannot hide an invalid field. Legacy `styleproof.config.json` remains supported with a deprecation warning directing migration to the typed config:

| Key                       | Default                  | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `blocking`                | `true`                   | Starting in **10.0.0**, `true` and `false` remain accepted but no longer affect the job conclusion: a completed review-gate run passes while its commit status awaits approval. `'advisory'` keeps style findings advisory (status green for trusted captures). Require the `StyleProof` status check to block merges. See below.                                                                                                                                                                                                       |
| `gateInventoryRemovals`   | `true`                   | Fail the Action on an **unacknowledged navigable removal** (see [What a green certifies](../README.md#what-a-green-certifies)). Set `false` to make inventory advisory.                                                                                                                                                                                                                                                                                                                                                                 |
| `changeReach`             | `'warn'`                 | `'warn'` keeps reach findings advisory. `'gate'` holds never-rendered or blind-channel J1 CSS changes and J1 ledger gaps: certify fails, review-gate/migration need approval, advisory remains non-blocking. J2/J3 and the not-yet-built changed-stylesheet join stay warn-only. See [Change Reach](#optional-served-rule-ledger-change-reach-opt-in).                                                                                                                                                                                  |
| `spec`                    | `e2e/styleproof.spec.ts` | Capture spec path, used by `styleproof-map`/`-ci` when no `--spec` is passed. Resolved from the config file's directory, so a repo-root value like `hud/tests/e2e/styleproof.spec.ts` stays valid when the CLI runs from `hud`.                                                                                                                                                                                                                                                                                                         |
| `dirtyAllow`              | `[]`                     | Tracked files/dirs a dev tool rewrites on every run (e.g. a regenerated `tsconfig.json`) that must never mark a capture dirty. Accumulates with `--dirty-allow` flags and `STYLEPROOF_DIRTY_ALLOW`.                                                                                                                                                                                                                                                                                                                                     |
| `cacheBranch`             | `styleproof-maps`        | Map store branch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `remote`                  | `origin`                 | Git remote for the map store.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `affected`                | —                        | `{ "surfaces": "styleproof.surfaces.json", "graph": "dc.json", "base": "origin/main", "selectiveRemap": false }` — pins `styleproof-affected`'s inputs so a configured repo runs it bare; `selectiveRemap: true` (or `STYLEPROOF_SELECTIVE_REMAP=1`) opts `styleproof-ci` into fail-closed selective head remap. `surfaces` is a JSON file's path or the map inline. Selective remap reads `surfaces`, `graph` and `base` only from plain data: put this block in `styleproof.affected.json` beside a `.ts`, `.mjs` or `.js` config.    |
| `crawl`                   | —                        | One-config crawl/auth defaults for `styleproof-capture`: `{ "baseUrl", "routes", "setup", "authBoundaryExclude", "strict", "out", "maxActions", "width", "height" }`. `setup` and `authBoundaryExclude` are repo-relative JSON files; setup values use `${ENV_VAR}` interpolation so secrets never enter config. `styleproof-map` refuses these auth knobs because its Playwright spec path cannot execute them.                                                                                                                        |
| `mapStore`                | —                        | Map store config: `{ "gitTimeoutMs": 120000, "pruneRetentionDays": 14, "pruneBudgetBytes": 1500000000 }`. `gitTimeoutMs` bounds each networked map-store git call; env `STYLEPROOF_MAP_STORE_GIT_TIMEOUT_MS` overrides it. CLI flags override prune defaults.                                                                                                                                                                                                                                                                           |
| `reportStore`             | —                        | Report store prune config: `{ "pruneRetentionDays": 30, "pruneBudgetBytes": 2000000000 }`. CLI flags override.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `ancestorBaseline`        | `{ enabled: true }`      | Ancestor baseline reuse config: `{ "enabled": true, "roots": ["src"] }`. When enabled (the default), CI falls back to the nearest compatible ancestor bundle on a base cache miss. Set `enabled: false` to disable. `roots` controls which directories or files count as capture-relevant; paths are relative to the config file. With no roots declared, every changed path is capture-relevant, so reuse fires only when nothing changed. `styleproof-init` writes detected roots; none in a monorepo, subdir or unclassified layout. |
| `suppressPlatformWarning` | `true`                   | Suppress the compatibility-key mismatch warning when local and CI browsers differ. Set `false` to see the warning. The exit-code behavior is unchanged.                                                                                                                                                                                                                                                                                                                                                                                 |

Example for a protected app:

```json
{
  "crawl": {
    "baseUrl": "http://127.0.0.1:3000",
    "routes": ["/", "account=/account"],
    "setup": "styleproof.setup.json",
    "authBoundaryExclude": "styleproof.auth-boundary-exclude.json",
    "strict": true
  }
}
```

### Require the review status check

Starting in **10.0.0**, require the `StyleProof` status check (or the name configured
with `status-context`) in branch protection or a ruleset to block merges until
approval. A completed review-gate, migration, or `require-approval: true` run
passes the job even when its verdict is `STYLE_REVIEW_REQUIRED` and unapproved.
Repositories without branch protection, including free private plans, no longer
get a red job for unapproved changes. Capture/setup failures, invalid inputs,
crashes, and the evidence hard gates still fail the job.

Config `blocking: true` and `blocking: false` remain accepted and no longer change
the job conclusion. Set `blocking: 'advisory'` to keep style findings advisory;
its existing status semantics are unchanged.

In both the reusable and example approval workflows, a re-run of an approve run by anyone other than the original ticker is refused; tick the approval box again.

Approval is a checkbox tick handled by a separate workflow: tick **Approve all changes** to turn the **StyleProof** status green without re-running the completed job. A later re-run verifies the sign-off receipt for the same commit, reviewable diff and trust state. A changed diff needs a new tick. Approvals recorded before upgrading do not carry forward to a re-run; tick again once. Repositories that copied `example/styleproof-approve.yml` or pin the reusable approve workflow separately from the Action must update it with the Action, or re-runs after a tick will not keep the approval.

**Capture spec `defineStyleMapCapture({ surfaces, … })`** — determinism is on by default; you rarely set more than `surfaces` and `dir`:

| Option              | Default                     | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `surfaces`          | _required_                  | Page states to certify — each `{ key, go, widths?, ignore?, height?, liveStates?, variants?, popups?, mediaStates? }`. `go(page)` drives to a settled state. Omit `widths` to auto-detect the app's `@media` breakpoints and sweep one width per band.                                                                                                                                                                                                                 |
| `liveStates`        | _none_                      | Optional pinned live product states. Each `{ key, setup?, go?, widths?, height?, ignore? }` becomes `<surface>-<state>` and is labeled as a live state in reports.                                                                                                                                                                                                                                                                                                     |
| `mediaStates`       | _none_                      | Extra browser media environments for the base and explicit variants. Each `{ key, colorScheme?, media?, forcedColors? }` becomes `<surface>-<key>`; surface declarations replace the global list. See [media environments](#media-environments).                                                                                                                                                                                                                       |
| `variants`          | _none_                      | Optional non-live deterministic states under a surface. The base surface still captures; each variant becomes `<surface>-<variant>` so base/head compare matching states.                                                                                                                                                                                                                                                                                              |
| `popups`            | `false`                     | Optional automatic popup capture. Set `true` or `{ max, triggers, overlays, timeoutMs }` to click visible safe triggers and save each opened overlay state as `<surface>-popup-XX`; maps include `overlays` proof metadata for captured semantic roots.                                                                                                                                                                                                                |
| `expected`          | _none_                      | Your route/view/state/component universe. Emits a coverage-guard test (runs without a capture dir) that fails when a required key has no surface and isn't excluded.                                                                                                                                                                                                                                                                                                   |
| `exclude`           | `{}`                        | `key → reason` for routes deliberately not captured. Keeps the guard green for known gaps; a key absent from `expected` fails the guard, so the ledger can't go stale.                                                                                                                                                                                                                                                                                                 |
| `dir`               | `STYLEMAP_DIR`              | Output label (`base`/`head`); the spec is **inert until set**, so it sits safely beside your other specs.                                                                                                                                                                                                                                                                                                                                                              |
| `replayFrom`        | `STYLEPROOF_REPLAY_FROM`    | Baseline dir whose recorded responses to replay. Unset → this run **records** its HAR for the comparison to use.                                                                                                                                                                                                                                                                                                                                                       |
| `replayUrl`         | `**/api/**` (`…REPLAY_URL`) | URL glob for the data boundary to record/replay, matched as Playwright's `page.route` matches it: a relative glob (`/api/**`) resolves against `baseURL` and errors without one. Everything else (JS/CSS/fonts) loads live so the code runs.                                                                                                                                                                                                                           |
| `dataResidue`       | `'gate'`                    | Name data-boundary (`replayUrl`) requests that **fail** during capture (network error / 4xx/5xx — the fallback branch got captured). Always warned + recorded; `'gate'` (the default) also blocks the diff on an unacknowledged one, `'warn'` is the opt-out that records + warns without gating. See [Data residue](#failed-data-request-a-failed-api-call-is-named-not-swallowed).                                                                                   |
| `freezeClock`       | `true`                      | Pin `Date.now()`/`new Date()` so time-derived styling can't drift; timers keep running so settling still works. Covers the browser clock and (via `STYLEPROOF_FREEZE_SPEC_CLOCK=1`, set by `styleproof-map`) the spec process's own clock, so module-level fixture stamps are identical across runs. `false` also restores the real spec-process clock.                                                                                                                |
| `captureText`       | `true`                      | Record each element's own text for own-text identity pairing (#753) and the advisory content layer. Explicit `false` is the privacy / storage opt-out. Does **not** enable `--include-content`. Old maps without text stay positional until both sides are re-captured. (#772)                                                                                                                                                                                         |
| `liveText`          | _off_                       | Declare live/age/clock text (`true` or `{ freeze?, selectors? }`). Age-only drift stays advisory and is not `STYLE_REVIEW_REQUIRED`. `{ freeze: true }` fail-closes if captured ages still change. Requires `captureText` (default `true`; fails if explicitly `false`). See [Deterministic by default](#deterministic-by-default).                                                                                                                                    |
| `clockTime`         | `2025-01-01T00:00:00Z`      | The frozen instant. Set `STYLEPROOF_CLOCK_TIME` to the same value on the capture command so spec-process fixture stamps (frozen at import time, before options are read) agree with it.                                                                                                                                                                                                                                                                                |
| `parallel`          | `true`                      | Run the generated capture tests across Playwright workers, even when the project config pins `fullyParallel: false` — every capture test is independent, so a multi-surface spec speeds up ~workers×. Set `false` only for a spec file whose own sibling tests read the captured maps in file order.                                                                                                                                                                   |
| `selfCheck`         | on while recording          | Capture each surface twice and fail on any difference — proves the capture is deterministic. Off on the replay run; `STYLEPROOF_SELFCHECK=1` forces both.                                                                                                                                                                                                                                                                                                              |
| `surfaceTimeoutMs`  | `300000` (5 min)            | Per-surface capture ceiling, ms (`STYLEPROOF_SURFACE_TIMEOUT_MS` overrides when unset). On breach the capture fails loudly, naming the surface and the phase in flight (navigate / settle / capture / self-check), so one stuck surface can't silently consume the job budget. Each completed surface also logs a heartbeat line — `styleproof: surface 17/41 (factory@1280) captured in 42.1s (self-check 12.3s)` — so a slow run is distinguishable from a hung one. |
| `navigateTimeoutMs` | `60000` (1 min)             | Navigate-phase budget under the overall ceiling, ms (`STYLEPROOF_NAVIGATE_TIMEOUT_MS` overrides when unset; never exceeds `surfaceTimeoutMs`). A stuck navigate fails the surface with phase `navigate` named without burning the full ceiling; settle / capture / self-check keep the remaining overall budget.                                                                                                                                                       |
| `screenshots`       | `true`                      | Save full-page screenshots (including nested `overflow: auto                                                                                                                                                                                                                                                                                                                                                                                                           | scroll` regions) for the report's before/after crops. |
| `baseDir`           | `__stylemaps__`             | Output root directory.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

**Soft-pass HOLD (maps wall-clock):** navigate budgets and head partial publish keep the job red — no soft-green, no weaker evidence gates.

Non-visual and framework-injected elements (`<meta>`/`<title>`/`<script>`/`<style>`/… and `next-route-announcer`) are skipped automatically; a surface's `ignore` adds to that default, it doesn't replace it.

**Capture env vars** (wire CI without editing the spec):

| Env                                    | Purpose                                                                                                                                                                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STYLEMAP_DIR`                         | Output label; the capture is skipped entirely when unset.                                                                                                                                                                                                                 |
| `STYLEPROOF_BASEDIR`                   | Output root dir (runner default `__stylemaps__`; `styleproof-map` CLI default `.styleproof/maps`).                                                                                                                                                                        |
| `STYLEPROOF_SCREENSHOTS`               | `0` to skip full-page screenshots. The CLI keeps screenshots by default so reports can crop maps restored from cache.                                                                                                                                                     |
| `STYLEPROOF_REPLAY_FROM`               | Baseline dir to replay recorded data from — set this on the **head** capture.                                                                                                                                                                                             |
| `STYLEPROOF_REPLAY_URL`                | Override the `**/api/**` data-boundary glob. An empty value counts as unset.                                                                                                                                                                                              |
| `STYLEPROOF_SELFCHECK`                 | `1` to capture each surface twice and fail if the two differ.                                                                                                                                                                                                             |
| `STYLEPROOF_SURFACE_TIMEOUT_MS`        | Per-surface capture ceiling in ms (default `300000`); a breach fails loudly naming the surface and phase in flight.                                                                                                                                                       |
| `STYLEPROOF_NAVIGATE_TIMEOUT_MS`       | Navigate-phase budget in ms (default `60000`, capped by the overall surface ceiling); a stuck navigate fails that surface early with phase `navigate` named.                                                                                                              |
| `STYLEPROOF_STALL_TIMEOUT_MS`          | `styleproof-capture` only: no-progress deadline in ms (default `300000`). When the browser answers no call for this long (a frozen renderer, a page script that never yields), the run fails with exit 3. It is not a budget; a long crawl keeps answering.               |
| `STYLEPROOF_UPLOAD`                    | `1` to publish the capture to the map store. Unset or `0` keeps the capture local.                                                                                                                                                                                        |
| `STYLEPROOF_CACHE_BRANCH`              | Map store branch (default `styleproof-maps`).                                                                                                                                                                                                                             |
| `STYLEPROOF_DIRTY_ALLOW`               | Comma-separated tracked paths whose changes never mark a capture dirty (same as repeated `--dirty-allow`).                                                                                                                                                                |
| `STYLEPROOF_CRAWL_BASE_URL`            | App URL for the optional pre-map `styleproof-variants` crawl.                                                                                                                                                                                                             |
| `STYLEPROOF_CRAWL_ROUTES`              | Comma-separated routes for the optional pre-map crawl, e.g. `/,settings=/settings`.                                                                                                                                                                                       |
| `STYLEPROOF_CRAWL_STRICT`              | `1` to fail the optional pre-map crawl on live-state fixtures or skipped candidates.                                                                                                                                                                                      |
| `STYLEPROOF_ANCESTOR_BASELINE`         | `0` to disable ancestor baseline reuse. On by default: `styleproof-ci` reuses the nearest first-parent ancestor's stored bundle on a base cache miss when nothing capture-relevant changed since it. Set `ancestorBaseline.enabled: false` in config for the same effect. |
| `STYLEPROOF_ANCESTOR_BASELINE_ROOTS`   | Comma-separated repo-relative app source directories (e.g. `src,styles`) whose changes are capture-relevant to the ancestor-reuse gate. The Playwright capture config is always relevant. Unset: `ancestorBaseline.roots`, else none, and every changed path is relevant. |
| `STYLEPROOF_SELECTIVE_REMAP`           | `1`/`true` to opt `styleproof-ci` into selective head remap (fail-closed to full remap when base/graph/surfaces/verdict are missing or unbounded). Default off. Config: `affected.selectiveRemap`. Soft-pass HOLD.                                                        |
| `STYLEPROOF_SKIP_BROWSER_PREFLIGHT`    | `1` to skip `styleproof-ci`'s pre-capture browser-build verification and always run the unconditional `playwright install`.                                                                                                                                               |
| `STYLEPROOF_SUPPRESS_PLATFORM_WARNING` | `0` to show the compatibility-key mismatch warning when local and CI browsers differ. Suppressed by default (`suppressPlatformWarning: true`); the exit-code behavior is unchanged.                                                                                       |

**CLIs** (every flag accepts `--flag value` and `--flag=value`; `--help` lists all):

- `styleproof-init` — scaffold the gate along three independent axes: `--workflow two-job|single|split` (a read-only capture job plus a report job that never checks out the repository, in one `pull_request` workflow — the default for a new install, see [The two-job layout](#the-two-job-layout) — or one in-job capture+report workflow, or the read-only capture job for fork/Dependabot PRs plus trusted `workflow_run` report job), `--storage artifact|release|branch` (maps as workflow artifacts — the default with `--workflow single` or `split` — or, with `release`, the default for a new two-job install, the same plus the images the comment shows kept on the project's **StyleProof report images** pre-release so the comment shows them; `release` asks for `contents: write`, which the one-job layout gives to the job that runs the pull request's code, so pair it with the two-job or split layout; or the SHA-keyed `styleproof-maps` store branch), and `--mode advisory|certify|review-gate` (advisory reporting — the default — a blocking diff, or the reviewer-approval gate that also emits the `styleproof-approve.yml` handler). Every scaffold writes the capture spec (inventory guard on; Next.js repos get route discovery + the coverage guard, others a crawl-by-default spec), a dedicated `playwright.styleproof.config.ts` (production-build `webServer`, parallel capture), `styleproof.config.ts` (typed config; an unloadable `.ts` fails closed instead of falling through a spec-less sibling JSON), `.gitignore` cache entries, and the lint-artifacts guard; `split` adds the report workflow, `review-gate` adds the approval workflow, and `branch` storage adds the `publish-base` job (a push to the default branch publishes that commit's map). A `# styleproof-scaffold:` marker in the generated workflow records the chosen axes so `--check` and `--upgrade` verify that mode's file set; unmarked pre-v7 scaffolds are inferred from their files (`split`+`branch`+`review-gate` keeps the pre-v7 file set). StyleProof runs in CI; init writes only workflow, spec, and config files plus `.gitignore` entries. In branch-storage mode the CI hot path restores exact-SHA maps and runs no browser; a compatible base hit plus head miss captures only the head; a base miss captures the pair; every fallback is published for reuse. On the first adoption PR, if the base commit lacks either the capture spec or dedicated Playwright config, packaged `styleproof-ci` temporarily sources the complete harness from the PR head while still rendering the base application's code and dependencies. It does the same when a pull request changes the capture spec: two maps made by different specs can never be compared (the spec's bytes are part of the capture compatibility key), so both sides are captured with the pull request's spec and the files beside it, and the report opens with one sentence saying so (see `--spec-ref-if-missing`). Generated commands prefer a supported `packageManager` declaration, otherwise follow an unambiguous repo lockfile (`bun.lock`/`bun.lockb`, `pnpm-lock.yaml`, `yarn.lock`, or npm by default), respect pnpm/Corepack version pins, and detect Vite/Next production preview commands instead of assuming every repo has `start`. Generated files carrying StyleProof's ownership marker are **machine-owned** thin wrappers over packaged commands: after upgrading styleproof, `styleproof-init --check` reports whether they drifted from the release's templates (exit 1 — wire it into CI), and `styleproof-init --upgrade` refreshes them in place without touching your spec or playwright config. A pre-push hook an earlier release generated shows as `obsolete` in `--check`, and `--upgrade` removes it along with an empty `.githooks/` and the `core.hooksPath` that pointed there; a repository-owned hook that runs StyleProof keeps its bytes, and both commands ask you to delete its StyleProof lines. Custom spec paths are canonical-base64 data decoded and repository-bound by packaged Node code; generated YAML and shell remain fixed source. The generated workflow performs its freshness check immediately after dependency installation.
- `styleproof-map` — capture the current commit's computed-style map through Playwright. By default it writes `.styleproof/maps/current`, keeps screenshots for reports, and writes a manifest. The capture stays local unless `--upload` or `STYLEPROOF_UPLOAD=1` publishes it to `styleproof-maps`, which needs a clean working tree and a git remote. The manifest preserves the complete application lockfile hash as provenance, while the compatibility key includes only the lockfile's Playwright runtime descriptor; application dependency migrations therefore remain comparable without allowing Playwright-runtime mismatches. Diff and report JSON expose matching or changed lockfile provenance as `sourceBinding.applicationDependencyProvenance`. Pass `--crawl-base-url` plus repeated `--crawl-route` to run `styleproof-variants` before capture, `--upload`, `--restore --sha <commit>`, `--spec`, `--dir`, `--base-dir`, `--no-screenshots`, or repeated `--dirty-allow <path>` (a tracked file a dev tool rewrites on every run — e.g. `next dev` regenerating a `tsconfig.json` — that must not mark the capture dirty) for custom flows. When the config's `webServer` sets no `stdout`, the capture sends the server command's standard output (which Playwright ignores by default) to a temporary file instead, so none of it reaches the log of a run whose server starts, under any reporter. A server stops exactly as it does without the wrap: Playwright kills a server with no `gracefulShutdown` outright, and a server whose config sets `gracefulShutdown` is not wrapped (the `gracefulShutdown` StyleProof's own server coverage adds to a single `node`, `tsx`, `next` or `vite` program does not count: that program holds Playwright's pipes itself). If the server does not start, the capture prints that command's last 50 lines (each cut at 500 characters, with escape sequences and other control characters removed), then `styleproof-map: the server command did not start; its own error is in its output above.`; when it was not ready before its `timeout`, the last line says `was not ready before its timeout` instead. The output is left to Playwright, exactly as before, when a server's config sets `gracefulShutdown`, `stdout` or `wait.stdout`, when `DEBUG` turns on `pw:webserver` (Playwright then prints it), and on Windows, where the command is not wrapped; there a passing run's log reads as in 10.2.1 and a failed start shows only what Playwright shows, plus one line when a server's config sets `gracefulShutdown`, at least one server has no `stdout` of its own, and `DEBUG` does not turn on `pw:webserver` (with it, Playwright prints the output and there is no line): ``styleproof-map: this config has a server that sets `gracefulShutdown`, so its servers run exactly as configured and their standard output is not shown here. To see it, add `stdout: 'pipe'` to the `webServer` entry that did not start or was not ready in time, and run again with a reporter that prints to the terminal (`list`, `line` or `dot`) and without `quiet: true`: Playwright then prints that output.`` (The output of such a server is not kept: that would mean wrapping the command, which changes how it stops, or filtering Playwright's own output, which can change a run whose server starts.)

  Capture and CI browser installation run the project's `@playwright/test/cli` with Node whenever it resolves from the project directory, so a global Playwright on PATH never overrides the project's copy. They fall back to Playwright on PATH only when the project CLI cannot be resolved. On Windows, batch shims cannot be spawned directly, so that fallback fails and the error names both places it looked.

- `styleproof-diff` — the certify gate. With no args, it restores cached maps for the current commit and inferred base (`GITHUB_BASE_REF`, `branch.<name>.gh-merge-base`, `gh pr view`, then main/master fallbacks); `styleproof-diff main` / `styleproof-diff master` pins the base; `styleproof-diff <beforeDir> <afterDir>` keeps the manual two-directory form for CI fallback captures. Exits `0` when identical — **certified only when source-bound** (`--expected-before-sha` + `--expected-after-sha`, as the Action passes); an unbound run (the no-args local form, or a two-directory compare such as design-vs-build) still exits `0` but prints `UNVERIFIED DIAGNOSTIC (not certified: unbound)`, writes `certifiesFully: false`, and records `not certified: unbound` in the audit trail (`styleproof-report` treats the same unbound run as exit `1`); `1` on a reviewable diff — matched-element computed-style/state differences, and equally an unacknowledged inventory removal, an unacknowledged failing data endpoint under an armed `dataResidue: 'gate'`, an incomplete coverage registry, an unproven-determinism capture, a subtree volatile only on the head or only on the base (the latter reviewable and approvable), or any other blocker in the shared certification verdict; `2` on a usage/capture error (including a **manifest-less side** — since **v4**, a two-directory compare where a side ships maps but no `styleproof-manifest.json` is refused loudly, naming the bare side(s), because the same-environment guard can't be enforced without one; re-capture with current StyleProof; **and** a **missing map** — a bundle that claims to exist yet holds zero captures, i.e. a `styleproof-manifest.json` present with no maps, on either side, or a head capture that produced nothing; refused loudly rather than mislabelled as all-new — **and** the no-args case where the cached base map can't be restored at all: no map-store remote, no cached bundle, nothing to compare. A "nothing was compared" outcome always exits `2`, never a soft `0` that would read as certified; the error names the two ways forward — run in CI where the base is restorable, or use the two-directory form); `3` when only new surfaces are present — surfaces captured only on the **head** side (a surface present only on the **base** side is a **removed** surface, a reviewable change: exit `1`) — (no baseline for _those_ surfaces to diff against — new surfaces against an existing baseline, or a base dir with no maps at all (and hence no manifest), meaning no baseline was ever captured: the first-adoption review path; approval policy decides whether to gate). Element additions, removals, and retags inside a paired surface usually belong to the advisory content layer; **navigable Global chrome additions** elevate to reviewable and affect exit `1` (#766). Other structure does not. A clean run prints `0 changed surfaces across N captured surface(s)`, and `--json` includes `compared`. The human output **groups the same way the report does**: surfaces that changed identically collapse into one finding (with the per-surface count on its header), longhands fold into shorthands, and size/position-derived longhands fold behind a `(+N derived longhands)` count — so one real change reads as one entry, not dozens of raw lines. A change whose affected element changed on every surface base that renders it, in one change spanning more than one base, is promoted to a "🧱 Global chrome change" callout up top that names how many captured surface bases it spans ("across 2 of 5", or "across all 5" only when it reached every base); it says "inside a nav, header or footer" only when every affected path sits under one of those tags. `--json` stays the complete, unchanged machine contract — every surface and every raw longhand — regardless of the human grouping.
- `styleproof-report` — render the diff to a Markdown report with before/after crops, plus a self-contained `report.html` rendering of the same report (open it for the in-browser review surface under artifact storage or local output). With no args, it reports cached maps for the current commit against the inferred base; `styleproof-report main` / `styleproof-report master` pins the base; `styleproof-report <beforeDir> <afterDir> --out <dir>` keeps the manual two-directory form. Use `--html-max-bytes <positive integer>` to cap HTML (default 2,000,000 bytes). Add `--include-content` for the opt-in, advisory content and structure section (see above). Shares the same comparison truth as `styleproof-diff` (`reviewableCounts` / `reportConsistency` in `report.json`): raw-only style evidence never claims “all surfaces identical.” Content/structure evidence remains separate and never affects the verdict. Its output folder holds `report.md`, `report.json`, `report.html` and `crops/`; when a visual-first report folds identical sections across pages and `report.md` and `report.html` stay folded (and only then), it also holds `report.unfolded.md`, byte for byte the `report.md` the report would be without folding. It is never written where a directory or link has that name, and then nothing folds. Only the Action's fallbacks read it (its `report.html` re-render and the PR comment); it is not uploaded, published or linked. When `report.md` also folds the same change on different elements and stays so, the folder also holds `report.identical-folded.md`, byte for byte the `report.md` with only identical sections folded, when that version folds something and its Markdown budget cuts nothing from it (and only then); the fallbacks try it before `report.unfolded.md`. Where a directory or link has its name, `report.md` is that version instead. With no different-elements fold, the folder's files and bytes are the same as without it.
- `styleproof-capture` — one-shot capture of any URL (no spec): `styleproof-capture <url> --key <name> --out <dir>`, with `--widths` (omit to auto-detect `@media` bands), `--wait <selector>`, `--ignore <selector>`, `--no-screenshots`, and the crawler flags (`--crawl`, `--setup <file>`, `--require-full-coverage` → exit 4 on residue, `--until-covered`, `--workers <n>`, `--no-data-states`) described in [Match a design pixel-for-pixel](#match-a-design-pixel-for-pixel).
- `styleproof-variants` — crawl a running app for one-step state variants and write `styleproof.variants.generated.json`. Pass `--base-url`, repeat `--route`, and use `--strict` when unresolved skipped/live candidates should fail automation.
- `compare --capture-base`: during base install/capture, compare ignores SIGINT/SIGTERM and follows the child; Ctrl-C (process-group SIGINT/SIGTERM) exits 130/143 after cleanup. SIGTERM sent only to compare is ignored, so container/systemd stops that signal only PID 1 wait for the child or escalate to SIGKILL. Interrupts at other moments, SIGHUP, SIGKILL or a crash can leave `<repo>/.worktrees/styleproof-base-*` behind; the next `--capture-base` run removes only hour-old, current-user scratch dirs with confirmed dead owners. The base checkout is nested under the repository: Node module resolution, postcss/browserslist config and pnpm workspace detection can pick up head root files when the base lacks its own.
- `styleproof-ci`: the whole cache-first CI flow as one command: `--base <sha> --head <sha>` restores both exact-SHA bundles from `styleproof-maps` (failing loudly on a map-store/network fault, exit codes 0 hit / 4 miss / other fault come from `styleproof-map --restore`), or with `--no-store` — the flag the default single-workflow scaffold emits — skips every restore probe and ancestor-baseline reuse, captures base and head in the same job, and implies `--no-upload` (no map-store branch exists or is touched); restore probes and cold base capture run in detached ephemeral worktrees so the consumer checkout never visits `--base`; on a head-only miss captures just the head in the consumer (replaying the base's recorded data when HAR files are present); on a base miss rebuilds the pair under the head's exact StyleProof release, detecting the package manager independently at each checkout. Head `styleproof` tarballs and Git specs are reused; local tarball paths resolve against the head package directory. Git branch and tag refs are resolved again and may change; use a full commit SHA to pin the build. Directory artifacts, `link:` specs, and missing consumer manifests fall back to the running CLI’s exact version. Before installation it logs `styleproof-ci: cold base runtime: <spec>` with the installed spec. Registry versions, ranges, and tags still use the running CLI’s exact version. For npm adopters, that exact StyleProof runtime is installed under the ephemeral session directory and linked into the base worktree without altering the dependency tree produced by `npm ci`. Pass `--spec-ref <ref>` to source the spec and its colocated harness from that ref for both base and head; when the checkout lacks `playwright.styleproof.config.ts`, the overlay sources that dedicated config from the ref as well. The product commits do not need to track the harness; each overlay is removed after the restore probe or capture while app code and lockfiles remain pinned to `--base` or `--head`. `--spec-ref-if-missing <ref>` applies the same overlay only when the base commit lacks the spec or that config (first adoption), or when the selected spec differs between `--base` and `<ref>` (see [A pull request that changes the capture spec](#a-pull-request-that-changes-the-capture-spec)). If base capture fails it replaces partial output with a bare baseline, captures the head, and emits `base-capture-failed=true`; the Action then says the base could not be captured instead of listing the head's pages or stories as new (see `DEGRADED_BASELINE`). Head capture remains fail-closed. Writes `base-hit`/`head-hit`/`capture-needed`/`base-capture-failed` to `$GITHUB_OUTPUT`. Before each capture it verifies the pinned Playwright browser build exists on the host (resolving the executable through the playwright-core the consumer's `@playwright/test` loads, the copy that installs browsers and captures, so another package's older top-level `playwright-core` does not decide; without `@playwright/test` it reads the top-level `playwright-core` — for Chromium the `chromium_headless_shell-<rev>` build a headless capture launches on Playwright 1.49 and later, or the full `chromium-<rev>` build on earlier releases or when the capture config sets `headless: false` or `channel: 'chromium'`; webkit too when the capture config mentions it): a healthy host logs one `verified` line per browser and skips the install; a missing build (e.g. a re-provisioned runner with an empty ms-playwright cache) self-heals with one `playwright install`, and if that fails or leaves the executable missing the run exits non-zero immediately, naming the missing revision and a `Next:` step for that case instead of dying minutes later at `browserType.launch`: a failed install points at its own output and, for a system the project's Playwright does not support, at updating `@playwright/test`; a build still missing after an install the check could not tie to `@playwright/test` says to add `@playwright/test` when it is not installed, or, when it is installed but the `playwright-core` it loads cannot be loaded, says so and to reinstall the project's packages. When the check reads a copy other than the one `@playwright/test` loads, it logs one `browser preflight: checked <package> <version> from the project, because …` line; `STYLEPROOF_SKIP_BROWSER_PREFLIGHT=1` skips the verification and always runs `playwright install`. It may `git checkout --force` the consumer to `--head` only; it refuses to run without `CI=1` unless `--force` is passed. The init-generated workflow step is a single invocation of this command and passes the degraded signal into the Action. **Nearest-ancestor baseline reuse** (default-on; disable with `STYLEPROOF_ANCESTOR_BASELINE=0` or `ancestorBaseline.enabled: false`): on a base miss it walks up to 50 first-parent ancestors of `--base` for the nearest commit with a stored bundle and, only when **no** path changed since it is capture-relevant (the capture spec's directory, the Playwright capture config, any supported `styleproof.config.ts` / `.mjs` / `.js` / `.json` at any depth, package manifests/lockfiles, or an app source root from `STYLEPROOF_ANCESTOR_BASELINE_ROOTS`, else `ancestorBaseline.roots`; with no roots declared every changed path is relevant and the run logs `ancestor baseline reuse: no source roots declared` once — compared as repository paths, so a package-subdirectory consumer sees its own changes), restores that bundle **byte-for-byte** as the baseline; Git paths retain their actual Unicode and control characters, and renames check both old and new locations so moving a file out of a source root still forces capture; its manifest keeps naming the ancestor it was verified at, so reuse never relabels a map to a SHA it never rendered. Any error or doubt falls back to the ordinary capture path. Reuse is never silent: the run emits a greppable `styleproof: map-restore … base_hit=…` line (see [Map-restore hit observability](#map-restore-hit-observability-soft-pass-hold)), appends `base-restored-from-ancestor=<sha>` to `$GITHUB_OUTPUT`, records a `styleproof-baseline-provenance.json` sidecar, and the report and `styleproof-diff --json` state whether the baseline was restored from the exact SHA, reused from an ancestor (with the changed-path-count proof), or captured fresh.
- `styleproof-affected` — the selective-remap verdict as a command: `--graph dc.json --surfaces styleproof.surfaces.json --base origin/main` answers "which declared surfaces could this change have restyled?" from a dependency-cruiser graph and the git diff, printing the reviewer-checkable skip list and (with `--json`) a machine verdict of `recapture` vs `reuse` keys. Exit `0` = scoped, `3` = unbounded (`'all'` — re-capture everything), `2` = usage error. Any changed CSS Module yields exit `3` because its rules can style elements outside its importers. Advisory: it never captures or gates by itself (see **Optional: selective remap**).
- `node node_modules/styleproof/bin/styleproof-policy.mjs --out <dir>` (a script run by its path, as the generated workflow does; it is not a package command, so `npx styleproof-policy` does not run it) — record the checkout's StyleProof settings for a report job that does not check out the repository (the two-job layout's capture job runs it after capture): writes `<dir>/styleproof-policy.json` with the resolved gate-policy keys of `styleproof.config` and the text of each acknowledgement file. Loading a `.ts`, `.mjs` or `.js` config runs it, so run this only where the pull request's code already runs. A config that cannot load exits 1, and so do settings it cannot carry (a `productState` path outside the repository or at a name a settings file must never have, a settings file that is not a regular file, more than 1 MiB): the message names the setting and its path, or the file, nothing is written, and the capture job fails, so the report says the capture failed instead of using the built-in defaults.
- `styleproof-prune-maps` — bound the sha-keyed map store branch: prune bundles older than `--retention-days` (default 14) and beyond a `--max-bundles` cap (default 40), then squash the branch to a **single orphan commit** holding only the retained bundle trees. The map store is a cache — bundles for commits the base branch moved past can never be restored again, and nothing links into the branch's history — so unlike `styleproof-prune-reports` (fast-forward only, history preserved for pinned report links) the rewrite is total. Git-data APIs only, never a clone; retained bundles keep their existing tree SHAs so nothing re-uploads. The final GraphQL `updateRefs` mutation atomically requires the exact tip used for retention selection. A concurrent publication triggers a bounded retry from its new tip; errors never fall back to an unconditional force update. Bundle ages come from the publish commit log merged over a `styleproof-map-store-prune.json` sidecar that carries dates across squashes; undated legacy bundles prune first. A quiet, already-compact branch (`--history-limit`, default 30 commits) is left untouched. Requires `GH_TOKEN` with `contents: write`; run it on a schedule next to the report prune.
- `styleproof-prune-reports` — only relevant when `report-storage` is `branch` (artifact reports expire on their own `report-retention-days`); delete `pr-<n>/` and `run-<run_id>/` report folders from the report branch through the git-data API (never a clone): `--pull-request <n>` on PR close, or a scheduled sweep with `--retention-days` and `--budget-bytes` (one oldest-first order using PR close time or last publish time; open PRs and undated folders are never touched). Legacy `pr-<run_id>/` folders are eligible only after both paginated PR lists exclude the number and an individual PR lookup returns 404. Run dates come from up to 30 pages of 100 report-branch commits, using the latest publish committer date; missing dates are logged and kept even over budget. A failed PR or commit listing, or a lookup failure other than 404, aborts the sweep. Adopters who have since moved to `report-storage: artifact` can retire the branch entirely — nothing reads `styleproof-reports` in artifact mode, so after the last artifact-mode PR supersedes the branch-published comments you can delete it with `git push origin --delete styleproof-reports` (and drop the prune/sweep jobs from your workflow if it still has them).

**Flag reference.** Every flag each command accepts, taken from its `--help`. Each `styleproof-*` bin is also a subcommand of the unified `styleproof` CLI (`styleproof capture` = `styleproof-map`, `styleproof crawl` = `styleproof-capture`, `styleproof compare` = `styleproof-diff`; the rest keep their names, e.g. `styleproof report`, `styleproof ci`). `styleproof setup` exists only as a subcommand; there is no `styleproof-setup` bin. Every command also accepts `-h` / `--help`.

`styleproof setup` — detect the package manager, install `styleproof` and `@playwright/test`, install Chromium, run `styleproof-init`, then run `styleproof-init --check`. It first runs `styleproof-init --validate-server` with the server flags, even under `--dry-run`, and stops if that fails.

| Flag                                    | Default                  | Purpose                                                                                                        |
| --------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `--project-dir <path>`                  | `.`                      | Consumer project root; must contain `package.json`.                                                            |
| `--dir <path>`                          | `e2e/styleproof.spec.ts` | Capture spec path inside the project.                                                                          |
| `--base-url <url>`                      | `http://localhost:3000`  | Application URL.                                                                                               |
| `--server-command <command>`            | inferred                 | Explicit production build/serve command.                                                                       |
| `--external-server`                     | off                      | Do not manage a server; `BASE_URL` must already be available.                                                  |
| `--force`                               | off                      | Overwrite the existing capture spec.                                                                           |
| `--workflow single\|split`              | `single`                 | One in-job workflow, or the two-stage layout for fork/Dependabot PRs (fork verdicts need maintainer approval). |
| `--storage artifact\|release\|branch`   | `artifact`               | No map-store branch (`release`: images in the comment), or the `styleproof-maps` cache CI publishes.           |
| `--mode advisory\|certify\|review-gate` | `advisory`               | Gate mode for the scaffold.                                                                                    |
| `--skip-install`                        | off                      | Skip adding `styleproof` and `@playwright/test` to the project.                                                |
| `--skip-browser`                        | off                      | Skip `playwright install chromium`.                                                                            |
| `--dry-run`                             | off                      | Print the exact plan without running commands or writing files.                                                |

`styleproof-init`

| Flag                                    | Default                  | Purpose                                                                                                                                                                                                                                                                        |
| --------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--dir <path>`                          | `e2e/styleproof.spec.ts` | Spec output path. Pass the same value to `--check` / `--upgrade` when the spec is not at the default.                                                                                                                                                                          |
| `--base-url <url>`                      | `http://localhost:3000`  | Application URL.                                                                                                                                                                                                                                                               |
| `--server-command <command>`            | inferred                 | Explicit production build/serve command.                                                                                                                                                                                                                                       |
| `--external-server`                     | off                      | Do not manage a server; `BASE_URL` must already be available.                                                                                                                                                                                                                  |
| `--validate-server`                     | off                      | Only validate the server contract, then exit `0` without writing files. It fails (exit `2`) when no production server command can be inferred from Next.js, Vite, or `package.json` `start`/`preview` scripts and neither `--server-command` nor `--external-server` is given. |
| `--manifest <path>`                     | none                     | Write a typed starter component manifest.                                                                                                                                                                                                                                      |
| `--component-roots <dirs>`              | none                     | Comma-separated component roots for `--manifest`. Repeatable.                                                                                                                                                                                                                  |
| `--force`                               | off                      | Overwrite the spec if it already exists.                                                                                                                                                                                                                                       |
| `--workflow single\|split`              | `single`                 | See the `styleproof-init` bullet above.                                                                                                                                                                                                                                        |
| `--storage artifact\|release\|branch`   | `artifact`               | See the `styleproof-init` bullet above.                                                                                                                                                                                                                                        |
| `--mode advisory\|certify\|review-gate` | `advisory`               | See the `styleproof-init` bullet above.                                                                                                                                                                                                                                        |
| `--upgrade`                             | off                      | Refresh every machine-owned generated file; never touches the spec or Playwright config.                                                                                                                                                                                       |
| `--check`                               | off                      | Report drift between machine-owned files and this release; exit `1` if any differ.                                                                                                                                                                                             |

`styleproof-map` (`styleproof capture`) — flags after `--` pass through to Playwright. When `playwright.styleproof.config.ts` exists it is passed to Playwright by default; override with `styleproof-map -- --config playwright.config.ts`.

Capture loads the selected config through Playwright and disables `webServer` reuse for that run.
If a URL already responds, capture exits non-zero before writing maps: this commit's build
would not be the one captured. Stop that server or pass `--external-server` to capture it
deliberately. Set `BASE_URL` for `styleproof ci` or the Action; those paths do not forward
`--external-server`. These opt-ins
allow Playwright to reuse the server for this run, including when the config sets
`reuseExistingServer: false`. A free URL still lets Playwright start the configured command.
New scaffolds set `reuseExistingServer: false`. Existing Playwright configs remain
consumer-owned and are not rewritten; capture still enforces the refusal policy.
`styleproof-init --check` does not report them as drifted. The busy-server message omits URL credentials and query data.

| Flag                                 | Default                              | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------ | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--external-server`                  | off                                  | Deliberately allow an already running Playwright server. Also enabled by `BASE_URL`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `--spec <path>`                      | `e2e/styleproof.spec.ts`             | StyleProof spec that must exist.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `--dir <label>`                      | `current`                            | Output label under `--base-dir`; an absolute path is used directly. A restore or a discarded capture clears every top-level `.json`/`.json.gz`, `.png` and `.har` file or symlink, in any letter case, whoever wrote it, plus StyleProof-owned names (including the failure-ledger folder); other files and subfolders are kept. A symlinked `--dir` is restored into its target. A `..` is read by name, as every later step reads it. A target that is or contains the working directory or `--base-dir`, or is within or contains a Git directory, exits 2; folders are compared on disk, so symlinked or differently cased spellings are refused too. |
| `--base-dir <path>`                  | `.styleproof/maps`                   | Output root directory.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `--screenshots` / `--no-screenshots` | on                                   | Keep screenshots for reports; `--no-screenshots` writes lean `.json.gz` maps only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `--keep-har`                         | off                                  | Keep the recorded HAR files for advanced replay workflows. By default they are removed after a successful capture.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `--sha <commit>`                     | current `HEAD`                       | Commit this map belongs to: a full lowercase 40-hex SHA or `uncommitted`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `--upload` / `--no-upload`           | off                                  | `--upload` publishes the capture to the map store and fails when the upload fails; `--no-upload` keeps it local.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `--restore`                          | off                                  | Restore a map from the map store instead of capturing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `--cache-branch <b>`                 | `styleproof-maps`                    | Map store branch. Config key `cacheBranch`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `--remote <name>`                    | `origin`                             | Git remote for the map store. Config key `remote`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `--dirty-allow <path>`               | none                                 | Tracked path whose changes never mark the capture dirty. Repeatable; accumulates with config `dirtyAllow` and `STYLEPROOF_DIRTY_ALLOW`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `--prove-determinism`                | off                                  | Run the capture 5 times in fresh contexts and require every canonical map hash to match; records `determinism: oracle-proven` and writes `styleproof-determinism.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `--tolerate-surface-failures`        | off                                  | Baseline captures only, never the head. Record per-surface capture failures and continue when at least one map succeeded; the partial baseline is published only when every failure is ledgered, and self-check failures still fail. Also `STYLEPROOF_TOLERATE_SURFACE_FAILURES=1`.                                                                                                                                                                                                                                                                                                                                                                       |
| `--crawl-base-url <url>`             | none                                 | Run `styleproof-variants` against this app URL before capture. Also `STYLEPROOF_CRAWL_BASE_URL`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `--crawl-route <r>`                  | none                                 | Route path, absolute URL, or `key=path` (same parsing as `styleproof-variants --route`) for the pre-map crawl. Repeatable. Also `STYLEPROOF_CRAWL_ROUTES` (comma-separated).                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `--crawl-out <file>`                 | `styleproof.variants.generated.json` | Variant crawl manifest. Config `crawl.out`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `--crawl-max-actions <n>`            | `40`                                 | Max attempted variant actions per route. Also `STYLEPROOF_CRAWL_MAX_ACTIONS`, config `crawl.maxActions`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `--crawl-width <px>`                 | `1280`                               | Pre-map crawl viewport width. Also `STYLEPROOF_CRAWL_WIDTH`, config `crawl.width`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `--crawl-height <px>`                | `800`                                | Pre-map crawl viewport height. Also `STYLEPROOF_CRAWL_HEIGHT`, config `crawl.height`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `--crawl-strict`                     | off                                  | Fail if live-state fixtures or skipped candidates remain after the pre-map crawl. Also `STYLEPROOF_CRAWL_STRICT=1`, config `crawl.strict`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

`styleproof-diff` (`styleproof compare`) and `styleproof-report` share the first block of flags below.

| Flag                          | Default                  | Purpose                                                                                                                                                                                                                                                                                                                             |
| ----------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--spec <path>`               | `e2e/styleproof.spec.ts` | Spec used to select compatible cached maps.                                                                                                                                                                                                                                                                                         |
| `--cache-branch <b>`          | `styleproof-maps`        | Map store branch for cached-map mode.                                                                                                                                                                                                                                                                                               |
| `--remote <name>`             | `origin`                 | Git remote for the map store.                                                                                                                                                                                                                                                                                                       |
| `--require-state-identity`    | off                      | Require explicit, matching `productState {id, revision}` on every paired capture; undeclared pairs are non-certifying.                                                                                                                                                                                                              |
| `--legacy-pairs <file>`       | none                     | Declare pairs with no product-state declared (`{"<surface>":"<why>"}`); undeclared unproven pairs fail closed, declared pairs stay advisory. The flag and `STYLEPROOF_PRODUCT_STATE` override config; an empty env value drops the config path, but a default file in cwd still arms the gate.                                      |
| `--critical-states <file>`    | none                     | Declare obligations that must produce certifying evidence (`{"<surface>":{"owner":"...","reason":"..."}}`); unproven, unresolved, or coverage-excluded obligations fail closed. The flag and `STYLEPROOF_CRITICAL_STATES` override config; an empty env value drops the config path, but a default file in cwd still arms the gate. |
| `--policy-config <file>`      | none                     | Read the gate-policy keys from this JSON file (data only) instead of discovering a config; paths in it resolve from the working directory. The Action passes it with `policy-dir`.                                                                                                                                                  |
| `--expected-before-sha <sha>` | none                     | Trusted full base commit SHA; pair with `--expected-after-sha`.                                                                                                                                                                                                                                                                     |
| `--expected-after-sha <sha>`  | none                     | Trusted full head commit SHA; pair with `--expected-before-sha`.                                                                                                                                                                                                                                                                    |
| `--migration`                 | off                      | Structure changes (added/removed elements) become reviewable instead of advisory.                                                                                                                                                                                                                                                   |

`styleproof-diff` only:

| Flag                              | Default                                          | Purpose                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--max <n>`                       | `40`                                             | Max lines printed per surface before truncating.                                                                                                                                                                                                                                                                                                                                                                      |
| `--json <file>`                   | none                                             | Also write the full structured diff to `<file>`.                                                                                                                                                                                                                                                                                                                                                                      |
| `--audit-json <file>`             | next to `--json`, else `./styleproof-audit.json` | Write the durable audit-trail JSON to `<file>`. Without the flag the trail goes beside the `--json` file when one is given, otherwise to `styleproof-audit.json` in the working directory.                                                                                                                                                                                                                            |
| `--allow-unasserted`              | off                                              | Diagnostic mode: unasserted completeness or unknown determinism does not exit `1`; the JSON marks `certifiesFully: false`.                                                                                                                                                                                                                                                                                            |
| `--allow-unasserted-completeness` | off                                              | `mode: advisory` (the Action passes it): a missing `expected` page list alone does not exit `1`; unknown determinism and every other gate still do. The JSON keeps `certifiesFully: false` and records the pages to declare as `pageList`.                                                                                                                                                                            |
| `--spec-change-advisory`          | off                                              | When the maps say the capture spec differs between the base and the pull request (one side carries the marked compatibility key), report it without holding. By default such a pair exits `1` and records `specChange.held: true` and `certifiesFully: false`. The Action passes it only when the run is advisory. See [A pull request that changes the capture spec](#a-pull-request-that-changes-the-capture-spec). |
| `--pixels`                        | off                                              | Arm the pixel gate (see [Optional: pixel gate](#optional-pixel-gate)).                                                                                                                                                                                                                                                                                                                                                |

`styleproof-report` only:

| Flag                              | Default             | Purpose                                                                                                                                                                                                                                                                                |
| --------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--out <dir>`                     | `styleproof-report` | Output directory.                                                                                                                                                                                                                                                                      |
| `--image-base-url <url>`          | relative            | Prefix for image URLs in `report.md`.                                                                                                                                                                                                                                                  |
| `--pad <px>`                      | `12`                | Padding around changed rects when cropping.                                                                                                                                                                                                                                            |
| `--layout <layout>`               | `visual-first`      | Report layout, either `visual-first` or `legacy`.                                                                                                                                                                                                                                      |
| `--max-crops <n>`                 | `8`                 | Max crop regions per surface. With more style regions than this: legacy collapses all of them into one union crop; visual-first keeps every section and marks the crops past it `cropOmitted: 'max-crops'`. Content and structure changes past it stay listed without a crop.          |
| `--max-crop-files <n>`            | `60`                | Whole-report crop file ceiling; non-negative safe integer, `0` disables crops. Budget omissions are named; findings stay listed and counted.                                                                                                                                           |
| `--max-crop-bytes <bytes>`        | `900000`            | Hard whole-report crop byte ceiling; non-negative safe integer, `0` disables crops.                                                                                                                                                                                                    |
| `--fold-details-at <n>`           | `0`                 | Legacy layout only. Row count at which a crop's property tables fold under a `<details>` toggle; `0` always folds, `Infinity` never folds.                                                                                                                                             |
| `--min-width <px>`                | `320`               | Crop width to start from, for context: the minimum in the legacy layout. In the visual-first layout the crop's edges then move to plain background (below), so a crop can end narrower or wider.                                                                                       |
| `--min-height <px>`               | `180`               | Crop height to start from, for context: the minimum in the legacy layout. In the visual-first layout the crop's edges then move to plain background (below), so a crop can end shorter or taller.                                                                                      |
| `--include-layout-noise`          | off                 | Keep size/position-derived longhands (`height`, `width`, `transform-origin`, `top`, …) that a reflow changes up the whole ancestor chain.                                                                                                                                              |
| `--include-content`               | off                 | Render the advisory content layer; needs captures taken with `captureText` on (the default); never affects the check.                                                                                                                                                                  |
| `--allow-unasserted-completeness` | off                 | `mode: advisory` (the Action passes it): when the spec declares no `expected` page list, open the report with one plain line naming the pages to declare (all of them in a folded block below the report when there are more than 12), and record them in `report.json` as `pageList`. |
| `--spec-change-approval`          | off                 | Where approval is the action and the run is not advisory (the Action passes it): when the report opens with the capture-spec sentence, it also says that a reviewer's approval is needed for the change.                                                                               |

In the visual-first report, a crop's edges then move to plain background, so the crop does not cut through the text or component next to the change. Each edge moves to the nearest row or column, in or out, where it and the five lines inside it are one colour on both screenshots, or to the page's own edge. Moving in, an edge stops at the changed element's box on each screenshot, with its padding (where it is after, and where it was before), and at any pixel inside the starting crop that differs between the two screenshots, so neither where the element is nor where it was is cut out, as far as the starting crop held them; it also leaves the crop at least 12px on each side, and when the changed element lies outside the starting crop (an element off the page on one side), no edge moves in. Moving out, an edge goes at most 30% of the crop's size (at least 48px), and never past the crop size limits (1280px wide, 1600px tall by default, 1,024,000 pixels). A crop can therefore end much smaller than `--min-width` × `--min-height`, down to the changed element with its padding, or larger. Once every edge has moved, an edge that runs through content another edge's move uncovered goes back to where it started. An edge with no plain background in reach (a photo or a gradient behind the element) stays where it was. A plain line only has to be one colour, so an edge can rest inside a solid band, such as a dark header, and show a strip of it. A crop's "Also in view" line names only what the crop holds, so it can drop an element the starting crop held, or name one a larger crop now holds. A crop that grows past the 300,000-byte per-image limit is halved, as any crop past that limit is, and the report says so, though the starting crop would have fitted at full size. A group whose snapped crop now holds every member is shown whole, with "the first …" in its image text and no "Showing one changed …" line, where the starting crop showed one member. When a member of a group sits at a different place on each screenshot, both crops are snapped as one window, each screenshot read at its own place, so they keep one size and show the member at the same offset. `report.html` shows each crop at its captured size, never stretched, and the Markdown pair shows a crop narrower than 340px at its own width. The Where map's top and bottom edges move to plain background by the same rule, so the map does not cut a line of text either; a section with two Where maps shows both at one size.

A grouped crop that shows every member uses more of the crop budget than one member's crop, so a report near the budget may omit a later crop (the report says so); raise `--max-crop-bytes` (`maxCropBytes`) to show it.

Known limits of the one-member frame: a member's outline or outer shadow counts toward its frame, but two unusual setups can still hide it, giving the whole group's crop instead. A mirrored sibling (`scaleX(-1)`) with a large offset shadow can mask an outline change on the side its shadow does not reach (#1547), and an outline under a 3D `rotate` property with an axis (`rotate: x 60deg`) is searched where an unrotated one would paint (#1548).

`styleproof-report` exits `0` when there are no changes, `1` when a report was generated, and `2` on a usage error.

`styleproof-capture` (`styleproof crawl`) — see the bullet above and [Match a design pixel-for-pixel](#match-a-design-pixel-for-pixel).

| Flag                                   | Default              | Purpose                                                                                                                                                                                |
| -------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--key <name>`                         | `page`               | Capture file prefix (`<key>@<width>.json.gz`).                                                                                                                                         |
| `--wait <selector>`                    | none                 | Wait for this selector to be visible before capturing.                                                                                                                                 |
| `--widths <csv>`                       | auto-detect          | Viewport widths, e.g. `1440,1024,768`. Omit to detect the page's `@media` breakpoints.                                                                                                 |
| `--out <dir>`                          | `styleproof-capture` | Output directory.                                                                                                                                                                      |
| `--ignore <sel>`                       | none                 | Skip a nondeterministic region. Repeatable.                                                                                                                                            |
| `--height <px>`                        | `800`                | Viewport height.                                                                                                                                                                       |
| `--screenshots` / `--no-screenshots`   | on                   | `--no-screenshots` writes lean `.json.gz` maps only.                                                                                                                                   |
| `--crawl`                              | off                  | Exhaustive crawl of every non-destructive control.                                                                                                                                     |
| `--require-full-coverage`              | off                  | Exit `4` unless every stylesheet class was rendered in a captured surface.                                                                                                             |
| `--until-covered`                      | off                  | Stop the crawl as soon as every stylesheet class has rendered.                                                                                                                         |
| `--setup <file>`                       | none                 | JSON steps run after every fresh navigation. Also `STYLEPROOF_SETUP` / `STYLEPROOF_CRAWL_SETUP`, config `crawl.setup`.                                                                 |
| `--auth-boundary-exclude <file>`       | none                 | Acknowledge auth walls outside certification scope. Also `STYLEPROOF_AUTH_BOUNDARY_EXCLUDE` / `STYLEPROOF_CRAWL_AUTH_BOUNDARY_EXCLUDE`, config `crawl.authBoundaryExclude`.            |
| `--incomplete-ui-exclude <file>`       | none                 | Acknowledge blocked continuations outside certification scope. Also `STYLEPROOF_INCOMPLETE_UI_EXCLUDE` / `STYLEPROOF_CRAWL_INCOMPLETE_UI_EXCLUDE`, config `crawl.incompleteUiExclude`. |
| `--data-states` / `--no-data-states`   | on                   | Capture the entry page's automatic loading (stalled requests) and error (500 responses) states. `--no-data-states` skips them.                                                         |
| `--follow-links` / `--no-follow-links` | on                   | Also crawl every same-origin page the entry page links to, keyed by route. `--no-follow-links` crawls the entry page only.                                                             |
| `--no-reset-storage`                   | storage is reset     | Keep `localStorage` between crawl steps instead of clearing it.                                                                                                                        |
| `--workers <n>`                        | `4`                  | Concurrent sweep workers; pass `1` for byte-stable key attribution.                                                                                                                    |
| `--max-depth <n>`                      | `16`                 | Recursion depth limit.                                                                                                                                                                 |
| `--max-actions <n>`                    | unbounded            | Controls tried per state.                                                                                                                                                              |
| `--max-states <n>`                     | unbounded            | Total surfaces.                                                                                                                                                                        |

`styleproof-ci`

| Flag                          | Default                                                    | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--base <sha>`                | _required_                                                 | Base commit.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `--head <sha>`                | _required_                                                 | Head commit.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `--spec <path>`               | `e2e/styleproof.spec.ts`                                   | StyleProof spec.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `--spec-ref <ref>`            | none                                                       | Source the spec and its colocated harness from `<ref>` for both base and head.                                                                                                                                                                                                                                                                                                                                                                                          |
| `--spec-ref-if-missing <ref>` | none                                                       | Source the harness from `<ref>` only when the base commit lacks the selected spec or `playwright.styleproof.config.ts` (first adoption), or when the selected spec's bytes differ between the base commit and `<ref>` (a pull request that edits the spec); otherwise behave as if no ref was given. Needs a non-empty ref and cannot be combined with `--spec-ref`. See [A pull request that changes the capture spec](#a-pull-request-that-changes-the-capture-spec). |
| `--base-dir <path>`           | `$RUNNER_TEMP/styleproof-maps`, else `.styleproof/ci-maps` | Map root; `base/` and `head/` land under it. A run clears only those and `styleproof-ci-outputs.json`, never the root itself; a root that is or contains the checkout or the worktree temp folder exits 2.                                                                                                                                                                                                                                                              |
| `--upload` / `--no-upload`    | on                                                         | `--no-upload` captures without publishing to the map store (required for untrusted PR jobs).                                                                                                                                                                                                                                                                                                                                                                            |
| `--store` / `--no-store`      | on                                                         | `--no-store` skips every restore probe, captures both sides in the job, and implies `--no-upload`.                                                                                                                                                                                                                                                                                                                                                                      |
| `--force`                     | off                                                        | Run outside CI.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

`styleproof-variants`

| Flag                      | Default                              | Purpose                                                                                                                                                                       |
| ------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--base-url <url>`        | none                                 | Running app origin.                                                                                                                                                           |
| `--route <route>`         | none                                 | Route path, absolute URL, or `key=path`. `key=path` applies only when the text before the first `=` has no `/`, `?`, `#` or `:`, so `/?tab=reports` is one route. Repeatable. |
| `--out <file>`            | `styleproof.variants.generated.json` | Manifest output.                                                                                                                                                              |
| `--max-actions <n>`       | `40`                                 | Max attempted actions per route.                                                                                                                                              |
| `--max-state-actions <n>` | `40`                                 | Max attempted hover/focus candidates per route.                                                                                                                               |
| `--width <px>`            | `1280`                               | Viewport width.                                                                                                                                                               |
| `--height <px>`           | `800`                                | Viewport height.                                                                                                                                                              |
| `--strict`                | off                                  | Exit `1` if live-state fixtures or skipped candidates remain.                                                                                                                 |

`styleproof-components`

| Flag                     | Default    | Purpose                                                    |
| ------------------------ | ---------- | ---------------------------------------------------------- |
| `--manifest <file>`      | _required_ | Component manifest JSON.                                   |
| `--component-root <dir>` | _required_ | Component root to scan. Repeatable.                        |
| `--uncovered-ok`         | off        | Exit `0` while keeping uncovered files in the JSON output. |

`styleproof-affected` — each input falls back to the `affected` block of the config.

| Flag                 | Default                    | Purpose                                                                                                                                                                                                                                                             |
| -------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--graph <json>`     | config `affected.graph`    | dependency-cruiser JSON for the source tree.                                                                                                                                                                                                                        |
| `--surfaces <json>`  | config `affected.surfaces` | File mapping capture key to surface entry module.                                                                                                                                                                                                                   |
| `--surface <k=path>` | none                       | One mapping entry inline; merges over the rest. Repeatable.                                                                                                                                                                                                         |
| `--base <ref>`       | config `affected.base`     | Derive changed files from `git diff --name-status <ref>...HEAD`. The verdict is `all` unless the working tree matches `HEAD`, every change is inside `--root`, no symlink is involved and the surfaces map is tracked, unchanged plain data (see the recipe above). |
| `--changed <path>`   | none                       | A changed file, repo-relative as in the graph; replaces the git derivation. Repeatable.                                                                                                                                                                             |
| `--root <dir>`       | current directory          | Package the verdict is about; inputs resolve against it.                                                                                                                                                                                                            |
| `--json`             | off                        | Print the machine verdict to stdout.                                                                                                                                                                                                                                |

`styleproof-publish-report` — publishes a generated report folder to the report branch through the git-data API (requires `GH_TOKEN`), verifies the receipt at the published commit, and writes `sha`, `url`, and `raw-base` to `$GITHUB_OUTPUT` (printed when unset). The Action runs it when `report-storage` is `branch`. All flags are required.

| Flag                        | Purpose                                              |
| --------------------------- | ---------------------------------------------------- |
| `--repository <owner/repo>` | GitHub repository.                                   |
| `--branch <name>`           | Report branch.                                       |
| `--report-path <path>`      | Destination folder on the report branch.             |
| `--report-dir <dir>`        | Generated report directory.                          |
| `--head-sha <sha>`          | Pull request head commit; embedded in the receipt.   |
| `--run-id <id>`             | GitHub Actions run id; embedded in the receipt.      |
| `--run-attempt <n>`         | GitHub Actions run attempt; embedded in the receipt. |

`styleproof-prune-maps` / `styleproof-prune-reports`

| Command       | Flag                        | Default                                  | Purpose                                                                                 |
| ------------- | --------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------- |
| both          | `--repository <owner/repo>` | _required_                               | GitHub repository.                                                                      |
| prune-maps    | `--branch <name>`           | `styleproof-maps`                        | Map store branch.                                                                       |
| prune-maps    | `--retention-days <days>`   | `mapStore.pruneRetentionDays` or `14`    | Bundles newer than this survive.                                                        |
| prune-maps    | `--max-bundles <count>`     | `40`                                     | At most this many bundles survive.                                                      |
| prune-maps    | `--budget-bytes <bytes>`    | `mapStore.pruneBudgetBytes` or 1.5GB     | Prune oldest bundles over this size budget.                                             |
| prune-maps    | `--history-limit <count>`   | `30`                                     | Skip the rewrite when nothing is prunable and the branch has no more commits than this. |
| prune-reports | `--pull-request <n>`        | none                                     | Delete this pull request's report folder.                                               |
| prune-reports | `--retention-days <days>`   | `reportStore.pruneRetentionDays` or `30` | Sweep: PRs closed or runs last published longer ago than this.                          |
| prune-reports | `--budget-bytes <bytes>`    | `reportStore.pruneBudgetBytes` or 2GB    | Sweep: branch size budget.                                                              |
| prune-reports | `--branch <name>`           | `styleproof-reports`                     | Report branch.                                                                          |

A programmatic API is also exported — `captureStyleMap`, `diffStyleMaps`, `generateStyleMapReport`, and the breakpoint helpers `detectViewportWidths` / `widthsFromBoundaries`, among others. For the capture internals, the approve-workflow trust model, and how to contribute, see [CONTRIBUTING](https://github.com/BenSheridanEdwards/StyleProof/blob/main/CONTRIBUTING.md) and the [`example/`](https://github.com/BenSheridanEdwards/StyleProof/tree/main/example) workflows.

Unchecked stylesheet guidance appears under **Not checked**, separate from held Reach evidence gaps, and includes the capture remedy.

#### Class-token occurrences × class-list deltas (J3)

J3 reuses the J2 Git adapter and comparison SHAs: added occurrences are judged on
head, removed occurrences on base. Class vocabulary comes from either side's J1
served-rule ledger. Strings/templates are class sources only when all static words
are known class tokens, or they are in a class attribute/assignment or helper
(`className`, `class`, `classList.*`, `clsx`, `cx`, `classnames`, `cva`, `twMerge`,
`twJoin`, `cn`). Only vocabulary tokens enter the join; a sentence with one matching
word is skipped. Comments, regex bodies and dynamic word fragments are excluded.
The full git blobs and literal text are transient, never report fields. Raw changed
columns limit changed candidates in single-line replacements. Pure additions/deletions
never use an opposite-blob exclusion. Within a replacement hunk, ordered token
sequences are matched across **all** base/head lines, by decoded token value,
positive role and local argument/branch/array slot, with multiplicity. Unchanged
words may shift columns or lines, including when an extracted constant precedes
or follows a call with blank lines between. A token moved to a different positive
role or slot remains changed. Reordered words still yield units. Each hunk's match
is cached once per side. Words outside the hunk bounds cannot participate, even
when their multiline literal overlaps the hunk. Textual alignment never supplies
render provenance.

CSS vocabulary is read as selector identifiers: escapes inside an ID cannot create
class delimiters; attribute values and strings cannot contribute classes. Escaped
class names are decoded (`.a\:b` → `a:b`, `.w-1\/2` → `w-1/2`), including inside
selector functions such as `:not(.x)`.

For each changed class-token occurrence (file, side, exact UTF-16 source span):

- `never-rendered` is allowed **only if no captured element on the occurrence's own
  side carries the token, and every map on that side has complete omission facts**:
  head for additions, base for removals. The presence check includes unpaired elements.
  Any volatile elements, configured ignore list, untraversed author shadow roots,
  embedded documents, omitted head content or direct children of html outside head/body leave absence
  unproven (`unknown`). Capture keys on both sides must exactly match the explicit
  paired set; an unmatched surface also prevents absence proof on either side.
  Version-1 maps and maps without complete facts remain conservative.

  Only `captureReach: true` captures collect and persist optional `classPresence` version 2: `ignored` (without selector
  text), `shadowHosts`, `frames`, `outsideBody`, `documentBoundsVerified` and `shadowRootsVerified`.
  Older version-2 maps without document-boundary verification also keep absence
  unknown; their counts predate the head/announcer-light-DOM scan.
  Frames include iframe/frame/object/embed elements throughout the main document,
  including cross-origin frames. `outsideBody` counts html children other than head
  and body, non-framework head descendants other than metadata/resource tags
  (meta/link/script/style/title/base/noscript/template), every head element whose
  computed display is not `none`, and omitted light-DOM children of route announcers.
  These regions are counted rather than traversed. With `captureReach`, `DOM.getDocument({depth:-1, pierce:true})` verifies open and
  closed author roots;
  user-agent roots are excluded. An unsupported/failed probe omits verification,
  never invents a verified zero. With Change Reach off the probe is skipped,
  preserving the default capture's output shape and CDP round-trip contract;
  no `classPresence` field is written.
  Only verified zero counts can support absence.
  FRAMEWORK_IGNORE is shared by capture and omission checks, including Next route
  announcer hosts and their shadow trees, the hover sink and other deliberately
  excluded framework regions. Announcer light-DOM author children are not exempt:
  they count as omissions, and CDP still inspects them for author roots.
  The temporary UA-default iframe is removed before frame counts are recorded.

  Omission facts can vary between captures, for example as ad frames mount. They
  supply no positive render proof. Self-check compares `classPresence`; differences
  mark the retained first map `unstable: true` and keep absence unknown, in either
  direction, even if a later read has zero omissions. An existing unknown is never
  cleared by the cleaner read. Independent later runs can have different facts;
  absence is bounded to the captures and paired keys of that run.

- Presence is a capture-time snapshot. A class added and then removed before
  capture reads `never-rendered` when absence is otherwise proved; transient
  class application is not retained as rendering provenance.
- If any element on that side carries it: `unknown` — "token present on a captured
  element; not tied to this occurrence". Neither unchanged class lists during a
  refactor nor a newly added element nor a changed element tag proves absence.
- Captures pair by filename key and use certification path correspondence to
  describe token-name deltas. Unpaired head/base elements count as gained/lost;
  tag replacements supply both. Volatile paths do not supply reliable deltas.
  Delta presence or absence never ties a token to its source occurrence.
- Missing/partial ledgers, class vocabulary, source ranges or pairing produce named
  J3 `unmeasured` gaps. Gaps affect only their named side/file and source range when
  available; a broken file does not downgrade healthy siblings or the other side.

The reader supports string/template literals, object keys within class helpers,
nested templates, Solid `classList` object keys, Vue `:class`/`v-bind:class` with simple object/array bindings,
Svelte `class:name` directives, and whitespace-bounded Svelte class interpolations.
In `cva`, base class strings and variant values are class contexts; option/variant
keys (bare or quoted) and default variant selections are excluded. Compound variant
conditions are excluded; literal `class`/`className` values can still be read.
Template nesting is capped at 128 levels. Exceeding the cap **always** records a
named extraction gap, including outside a class context. The gap covers the capped
template through the end of that side/file, including later changed lines that the
reader cannot inspect; a partially read template supplies no negative evidence.
Substitution literals adjoining static text are dynamic fragments, not whole tokens:
`` `${flag ? 'old' : 'keep'}-suffix` `` never contributes the token `old`.
String concatenation such as `className={'card card--' + tone}` emits a named
concatenation-fragment gap, including when only the dynamic suffix changes.
A changed explicit class context with no extractable served-vocabulary token emits
a gap naming the file, side and range instead of disappearing.

Residuals include computed object keys, spreads, aliased/custom helpers, arbitrary
calls or identifiers whose returned strings require data flow, nested/complex Svelte
interpolations and assembled class fragments. Known static candidates can still be
listed, but they never prove a dynamic portion rendered. Nested prose inside a
recognised helper is deliberately conservative: `cn('btn', t('old thing'))` can name
`old` if it is in the CSS vocabulary, but the non-helper call makes it J3-only.
Literals inside an unrelated call cannot inherit positive class evidence, including
inside template substitutions. Ordinary prose outside class contexts is skipped.
A remaining token-alignment residual can exclude a newly introduced occurrence:
base `const A='tone'` → head `const B='tone'` plus `const A='tone2'` can align the
identical token/role/slot and exclude `tone`, even though its binding changed.
This reader does not establish binding or receiver identity. Two further pinned
alignment residuals lose negative evidence:

- `el1.className='card'` → `el2.className='card'` can exclude both occurrences:
  token/role/slot equality does not track the changed receiver.
- Base `el.className='old'; other.className='old new';` → head
  `el.className='new'; other.className='old new';` can match the changed words to
  the unchanged neighbour's words. With both elements detached, J3 emits zero
  units and zero gaps; J2 stays unknown. The ordered matcher does not track
  assignment identity within the line.

Shadow content and embedded
documents remain untraversed; their omission facts prevent false absence proof.
Line starts are precomputed for binary position lookup, and substitution token scans
are restricted to their own template ranges; the regression suite bounds 1 MB string
and template inputs below one second on the development machine. Scoped gaps and
J3 negatives are indexed by source key and side with merged, sorted intervals and
binary overlap lookup; a separate regression bounds 16,000 changed lines below one
second for classification and combination individually.

No capture records per-occurrence render provenance today. The type hook is reserved
for it; **no J3 unit can currently be reached**, including unique tokens and
collisions. J2 execution never upgrades J3, and J3 never upgrades J2. An overlapping
J3 negative from an **explicit class context** can lower a J2 range that ran to
`never-rendered`, retaining its execution. Vocabulary-only candidates never lower
J2, even when every word is a CSS class name. Older class units lacking explicit
context evidence also cannot lower J2.
Explicit evidence uses a **positive syntax allow-list** over the existing J2
lexer. An in-repo bracket forest and bounded work stack skip comments and retain
source offsets without a framework parser or new runtime dependency. A class
frame grants a positive role only to:

- direct arguments of a bare, statically named class helper (`clsx`, `cx`, `cn`,
  `classnames`, `classNames`, `twMerge`, `twJoin`, or the `cva` base argument);
- elements of arrays and non-computed object keys in those helper value positions
  (recursively through supported containers);
- ternary result branches, and right-hand results of `&&`, `||` and `??`,
  recursively inside an already positive value;
- exact `class`/`className` attribute values, `.className =` assignment values,
  `classList.add` arguments and the second `classList.replace` argument;
- supported Vue/Svelte class bindings and Solid `classList` object keys, plus the
  known `cva` variant-value / compound `class` and `className` value positions.

Parentheses and JSX expression containers preserve a positive role. An unrelated
expression does not pass its role to descendants: non-helper calls (including
optional, non-null and generic calls), tagged templates, all binary/relational
operands (including equality, `in` and `instanceof`), lookup keys and lookup
containers, case labels, arrow bodies, unary/`void` expressions, and ordinary
assignments are J3-only. This includes `styles?.['active']`, receiver arrays used by
`.includes`, indexed objects behind optional access or type assertions, and
`cn(s => 'x')`, `cn(void 'x')`, `cn(s += 'x')`. Logical left operands and ternary
tests are J3-only. A ternary inside a non-helper call cannot regain explicit status.
Tagged text and template substitutions adjoining static text never qualify as
whole positive class tokens. `remove`, `contains`, the first/extra `replace`
arguments and both forms of `toggle` stay J3-only. `data-class` and
`dataset.class` / `dataset['class']` assignments stay J3-only. Bare `className`
variables and `.class` / `.classList` expando assignments are not class setters.

This is syntax evidence, not type or binding analysis. Aliased/member/optional,
non-null or generic helper invocations and TypeScript assertion wrappers do not
supply positive roles. Plain `{ class: 'economy' }` (also `className`/`classList`)
properties remain explicit to support Vue `h()` props; unrelated data objects with
this spelling remain an ambiguity. Helper names and `.className` receivers are
not type-checked. Known `cva` configuration values are supported; arbitrary
configuration data is excluded. Framework scripts and simple bindings are parsed
separately; complex directives/frontmatter, custom syntax, spreads and data flow
remain residuals. This is a conservative expression reader, not a full JS/TS
parser: function/method parameters and type-only bodies supply no positive roles,
and ambiguous call/declaration forms stay J3-only. Inline type annotations after
binding/parameter names (including optional `?:`) and return types start an
inherited type mode. Type aliases, interfaces, implements clauses, assertions
(`as`/`satisfies`) and balanced type arguments/parameters (including extends and
defaults) also enter type mode. Nested object, tuple, parenthesized, generic,
union/intersection and conditional types keep that mode; their class-shaped
properties cannot lower J2. Initializers, parameter separators, semicolons,
recognized statement ends and function bodies resume runtime discovery.
Property-value and runtime ternary colons retain class values; case/default and
statement labels (including Svelte `$:`) retain runtime blocks. ASI declaration
starters include abstract/declare/enum/namespace when followed by a word. Compact type closers (`>=`, `>>=`, `>>>=`) separate the closer from the initializer only when the matching angle has a type root (an annotation, alias, declaration or generic parameter position). Runtime comparisons such as `n<lo?'a':n>=hi?'b':'c'` remain operators. Extraction, capture traversal and report assembly use iteration instead of unbounded function-argument spreads, including large templates and backtick-heavy Markdown values. Balanced angles are bounded
by statement ends, runtime operators and declarator
commas. Parenthesized arrow return annotations resume their runtime body at the
final arrow; ASI boundaries and parenthesized/call case labels retain runtime
values. Generic `<Ident extends` prefixes are re-lexed with the existing TS lexer
for J3 and never enter markup mode; J2 token evidence is unchanged.
Residual lexical ambiguities still exist: a balanced comparison that resembles
type arguments, opaque JSX text, unsupported syntax or receiver/data-flow
ambiguities can omit a candidate and its gap. No gap is guaranteed for every
unsupported expression, and absence from the J3 list does not prove the line was
checked. Pre-existing J2 lexer limits include TSX `/>` read as a regex after `}`,
plain `<G>(e...) =>` read as markup in SFCs, and template-literal types interacting
with template extraction. The slash/regex ambiguity is deferred to a follow-up;
this change only makes its token accumulation safe for large inputs. Recognized depth limits and recognized unresolved/fragment contexts
produce named gaps; untouched J2 evidence remains conservative. The reader does
not type-check bindings or promise full JS/TS grammar coverage. Malformed brackets produce a
named extraction gap; unknown expressions never inherit explicit evidence.
Bracket and expression nesting are capped at 128 only when role analysis runs:
files with recognized class syntax, or explicit class-binding expressions. Files
without class syntax do not guarantee a bracket-depth gap. Completed statements before
a bracket cap keep their roles; the unfinished statement is dropped back to the
previous top-level semicolon and covered through EOF. With implicit semicolons,
that conservative gap can include earlier statements (the entire unread expression within a template substitution). Flat else-if
ternary chains are walked iteratively without increasing depth per alternate or
building an unbounded role path. Template depth always produces its named gap,
including outside class contexts. JSX literal escapes/entities use
decoded values. Encoded component markup and escaped dynamic-template text produce
named conservative gaps rather than guessing a runtime token.
A class occurrence never corroborates a different style value on the same line.

`report.json.reach.classes` lists `sourceKey`, base/head `side`, literal `range`,
`token`, `explicit` (positive class value versus J3-only candidate), optional token-name `delta` (`gained`/`lost`), `status`, `why`, and `level: 'warn'`, sorted by source code point, side,
numeric range and token. `classCounts` retains unit counts; `classGapCount` counts run-level gap records before presentation truncation. Explicit expressions with no served class tokens produce one unresolved gap per source file and side, with `occurrenceCount` for distinct unresolved ranges and `sampleRanges` containing the first ten ranges in numeric source order. Exact ranges remain internal for classification, so aggregation does not broaden the gap to unrelated units. Recognized fragment/depth gaps remain separately named. Samples and summaries share the existing detail budget; a truncation notice names any omitted gap records.
J2/J3 share at most 64 KB of detail after style findings; J3 omissions get a named
count notice. Markdown/HTML cap J3 at 100 unit rows and 100 bounded gap rows.
All J3 findings and gaps remain advisory under both changeReach levels and keep
reach incomplete. The changed-stylesheet join remains separately not checked.
