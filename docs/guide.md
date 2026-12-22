# Guide

The [README](../README.md) gets you to a first result. This page has the detail behind it: what the report tells you,
setup options, the CLI, the gate modes and what a green result proves. The full config, flag and Action tables are in
the [reference](REFERENCE.md).

## What the report tells you

- **The headline** says how many changes need review and where: here two changes, on the `demo-button` page at
  900px wide.
- **Each section is one change.** Its heading names the element (Docs link, Save button) and a sentence says what
  changed in plain words, with the old and new values.
- **The Where map** is a small picture of the page with the changed element ringed, so you can find it.
- **The before/after crops** show the element on the base branch and on the pull request, side by side and
  unedited. A change that only shows on interaction gets a pair for each state: the Docs link has one pair
  while hovered, one while focused and one while pressed. When a group is too tall for one crop, the pair
  frames one visible changed element and says so, and the Where map marks all group members.
- **Show the CSS** opens the exact computed values, old and new. Properties that follow `currentColor` say
  which colour they follow.
- **Warnings appear only when something is wrong**, such as a page that was not captured or captures that may not
  show the same product state. A fully certified run keeps that evidence collapsed.
- **Approve all changes** turns the `StyleProof` check green once a reviewer with write access, other than the PR
  author, ticks it. A later push that changes styles or surfaces reopens it.

The check compares the browser's computed CSS, not pixels. The crops are there so a person can see the change. The
pass or fail decision runs on the exact values in the table. Surface-key vocabulary (`@width`, live-state and popup
variants) is in [docs/REFERENCE.md](REFERENCE.md). Declare `mediaStates` to add dark-theme,
print, or forced-colors captures; see [media environments](REFERENCE.md#media-environments).

**Where the report lives.** A new install (`npx styleproof setup` or `styleproof-init` with no flags) uses
`report-storage: release`: the pull request comment shows each change's before and after crops and Where map, on public
and private repositories. The full report uploads as a workflow artifact on the run. Only the images the comment shows
are kept, on one shared pre-release of the project named **StyleProof report images** (tag `styleproof-images`, on an
empty commit that is on no branch, never marked latest). On a private repository GitHub serves them only to a signed-in
reader who can read the repository. Release storage needs `contents: write`. A new install's workflow gives that
token, and `pull-requests: write` and `statuses: write`, only to its report job, which never checks out, installs or
runs the repository's code; the capture job that installs and runs the pull request's code may only read. Existing
installs keep their storage; switch one with `styleproof-init --upgrade --storage release`. In the one-job layout
(`--workflow single`) that token is given to the job that runs the pull request's code, including dependency install
scripts and the build, so prefer the default two-job layout or `--workflow split` with release storage. A pull
request's images are kept while it is open; they are removed at the next StyleProof run after it
closes, so a closed pull request's comment then shows no images. A new run on a pull request also removes its older
images once the comment shows the new ones. If the images cannot be stored (a read-only token, a tag or release rule, a
failed upload), the comment is the artifact one plus a line saying why and what fixes it; the job never fails for it.
For a fork's or Dependabot's pull request, whose token is read-only whatever the workflow asks for, that line names
`--workflow split` instead of a permission.
Deleting the pre-release is safe: it only removes images from older comments.

With `report-storage: artifact` the PR comment is the same linked summary for public and private repositories: it links
the report artifact on the run, nothing is written to repository git history, and the images travel inside the
self-contained HTML.

Report artifacts contain only `report.html`, `report.md` and `report.json`. Open `report.html` to see the images: it embeds them. `report.md` in the artifact is the text only, so its image links do not resolve. Set `report-max-bytes` (default `2000000`) to cap their combined size; HTML gets what Markdown (400 KB cap) and JSON (450 KB findings cap) leave. For pre-existing receipts that exhaust the combined budget, the library, CLI and Action retain them and apply the cap to HTML when the remaining bytes cannot hold report text; HTML explicitly announces this combined-budget overrun. Crops may be downscaled to fit the 300 KB per-image limit. Full findings remain in the original diff input, which is not included in the report artifact; preserve that input separately. Omissions are named; capped JSON adds `findingsBudget` and positive per-surface `findingsOmitted` counts. Local reports support `--report-max-bytes` and `--html-max-bytes`. Branch storage keeps crop files.

Reports cap crops at 60 files and 900,000 bytes across all surfaces. Crops over 300 KB are downscaled, then omitted if they still exceed the per-file cap. Local reports support `--max-crop-files` and `--max-crop-bytes` (`0` disables crops); omissions are named, and every change remains listed and counted.

Every report viewer needs an authenticated GitHub session, because artifact downloads are never anonymous.
`report-storage: branch` opts into the `styleproof-reports` orphan branch for an in-browser rendered report, with
anonymous access on public repositories only. With branch storage the PR comment shows each change's before and
after crops and Where map, on private repositories too, to anyone who can read the repository. PR reports use
`pr-<n>/`; runs without a resolved PR use `run-<run_id>/`. Branch sweeps prune closed PR reports and dated run reports oldest first, protecting open PRs
and folders whose age is unknown. If publication or receipt verification fails, StyleProof posts no delivery claim for that run.

## What it catches

- a button recoloured by a token, utility class, CSS module, inline style, or
  design-system change;
- a layout shift at one breakpoint but not another;
- a dropped `:hover`, `:focus`, or `:active` style, plus `:checked`, `:disabled`,
  and `:placeholder-shown` changes on applicable form controls (with an independent
  `maxFormStateScanWork` capture allowance);
- a modal, menu, listbox, popover, sheet, or toast whose open state changed;
- a supposedly no-op refactor, such as CSS-to-Tailwind, that changed rendered
  output;
- a restyle on an element the PR also re-nested (a wrapper added or removed),
  paired back by geometry so the structural churn cannot hide it;
- a required route, component, or UI state that exists but has no capture.

[What StyleProof catches](what-it-catches.md) has the full contract and the test for each line.

## How it works

1. A **surface** is one UI state to certify: a route, tab, modal-open state,
   dropdown-open state, toast-visible state, loading state, etc.
2. You list or auto-discover surfaces in a Playwright-style spec.
3. StyleProof opens each surface at real breakpoint widths and records computed
   styles for every captured element.
4. On a PR, it compares base vs head and reports exactly which rendered styles
   changed.
5. The PR gets a `StyleProof` status: green when nothing changed, red until
   someone approves intentional changes, or failing when certification mode is
   configured.

[Selective remap](REFERENCE.md#optional-selective-remap-advisory--ci-opt-in)
is opt-in. A changed file reached only through a computed import re-captures
every surface; recovered imports can widen a resolved dependency, but cannot
make an unplaced change selective. Changes reaching a conventional framework
wrapper (Next `layout`/`_app`, SPA `App`/`main`, Remix `root`, SvelteKit
`+layout`, Nuxt `app.vue`/`layouts/`, Gatsby `gatsby-browser`) before a declared
surface also re-capture everything. SPA page changes stay selective, and test, story,
script, or undeclared-route importers alone do not force a full re-capture.

A changed CSS Module re-captures every surface, including non-importers, because its rules can style elements outside the files that import it.

StyleProof is not a screenshot diff. Screenshots appear in the report so humans
can see the change, but the gate compares browser-computed CSS: resolved
longhands, pseudo-elements, layout boxes, motion longhands, and forced
`:hover`/`:focus`/`:active` deltas.

Forced-state reads share a browser round trip with their liveness check and
style flush. Each reset still flushes before the next state or target; captures
remain serial, with the same coverage and resource limits.

Nested overflow scrollers are expanded for full-page report screenshots. `<body>`
is a candidate only when it scrolls itself: the root's computed `overflow-y` must
not be `visible`, which would propagate body overflow to the viewport. Capture
keeps `rect` in the driven page's document coordinates for correspondence and layout
comparisons; optional `screenshotRect` locates the element in the expanded image.
Crops and pixel attribution prefer `screenshotRect`, falling back to `rect`.
Recapture nested-scroller baselines for aligned evidence.

When a surface scrolls the document, capture also records the viewport's scroll
origin, the driven document's scroll height, and `viewport.screenshotHeight` measured
with screenshot scrollers expanded. A non-hidden element addition or removal requires
review if either its non-zero driven `rect` intersects the original driven bounds,
or its non-zero `screenshotRect ?? rect` intersects the screenshot bounds. Both use
horizontal bounds `scrollX` to `scrollX + width` and vertical top `min(0, scrollY)`.
The driven bottom remains `max(scrollY + height, documentHeight ?? Infinity)`;
the screenshot bottom is `screenshotHeight`. The gate is never laxer than before:
more additions/removals can become reviewable after expansion.
When any scroller is expanded, elements inside unexpanded scrollers can also get
`screenshotRect`; the gate does not infer per-ancestor clipping. Missing or invalid
(non-finite or non-positive) `screenshotHeight` fails closed with an unbounded
bottom, even with `documentHeight`. Hidden and zero-opacity additions stay advisory;
zero-size additions stay advisory when neither box has non-zero size.
Horizontal-scrolled changes retain report crops.
Older maps lack the origin and assume zero; recapture affected scrolled baselines
after upgrading.

## Requirements

StyleProof requires Node 22.13 or later, locally and in CI.

Capture and CI browser installation run the project's `@playwright/test/cli` with Node when it resolves from the project directory. They fall back to Playwright on PATH only when the project CLI cannot be resolved. On Windows that fallback cannot run batch shims, so install `@playwright/test` in the project.

Capture refuses an already running Playwright `webServer` before writing maps.
Stop that server so this commit's build runs, or use `styleproof capture --external-server`
to capture it deliberately. Set `BASE_URL` for `styleproof ci` or the Action.
These opt-ins override `reuseExistingServer: false` for that run. New scaffolds disable reuse.
Existing Playwright config files stay consumer-owned; capture enforces the same refusal policy for them.
Validation errors name your selected Playwright config.

## Set up everything

```bash
npx styleproof setup
```

That one command detects npm, pnpm, Yarn, or Bun; installs StyleProof and
Playwright; installs Chromium; scaffolds the capture spec, a dedicated
production-build Playwright config, and **one GitHub workflow**; then verifies
every machine-owned file against the installed release. The default scaffold is
one `pull_request` workflow with two jobs. `capture` checks out, installs and
runs the pull request's code to capture base and head in the same run, under a
read-only token, and uploads the maps and the project's StyleProof settings as
an artifact. `report` holds the write permissions and never checks out or
installs the repository's code: it downloads that artifact, diffs, comments
with each change's before and after images (`report-storage: release`) and sets
the status. The report appears on same-repository pull requests with no second
workflow and no `workflow_run` wait. It runs **advisory**: it reports evidence on
every PR without blocking. Preview the exact operations without writing with
`npx styleproof setup --dry-run`. In a monorepo, target the consumer
application explicitly:

```bash
styleproof setup --project-dir apps/web
```

The scaffolded spec turns on Change Reach collection (`captureReach: true`), so
the first report's summary counts the changed CSS rules, for example `… 12
elements, 3 changed CSS rules.` The count appears only when the record of served
CSS is complete on both sides. A stylesheet StyleProof cannot read (cross-origin
without CORS, for example), or served CSS that differs between the capture's two
self-check reads of a page leaves it out, because the number of changed rules is
then unknown; report.json names the reason. Served CSS differs between the reads
when a rule is added or removed under a per-load selector (CSS-in-JS with
generated class names), when a rule's declarations change on each load (a
timestamp in the CSS), or when rules are reordered within one stylesheet.
Stylesheets served in a different order do not count: StyleProof sorts them
before it compares. Under the default `changeReach`, reach
never fails a capture and never changes a verdict; only `changeReach: 'gate'` in
`styleproof.config.ts` makes those evidence gaps hold a run. To turn collection
off, set `captureReach: false` in the spec. A spec scaffolded before this
release is yours: `styleproof-init --upgrade` leaves it as it is, so add
`captureReach: true` to it yourself to get the count.

`--project-dir` changes where dependencies are installed and all setup commands
run. Inside a Git workspace declared with `workspaces` or `pnpm-workspace.yaml`,
setup puts the workflow at the repository root. CI installs from the root
lockfile and runs the capture inside the package. Choose one package per generated
workflow. Pin pnpm with `packageManager` in the root manifest. Without a pin,
the pnpm workflow uses 11.7.0. Commit the lockfile before opening a pull request.

New Storybook configs use one worker per available CPU on GitHub Actions.
For memory-constrained builds set `STYLEPROOF_WORKERS=1`. For Angular, use
`--server-command` if the project needs the Angular CLI to build and serve Storybook.

`--dir` remains the capture-spec path inside that project, for example
`--project-dir apps/web --dir e2e/styleproof.custom.spec.ts`.

Opt-in flags select the other architectures:

- `--workflow single` — the one-job layout: one job captures, diffs and reports,
  so its write permissions sit beside the pull request's code. With no
  `--storage` it keeps artifact storage.
- `--workflow split` — a read-only `pull_request` capture job plus a trusted
  `workflow_run` report job. Required when the repository accepts **fork or
  Dependabot PRs**, whose tokens are read-only for the whole run (so the default
  layout's report job cannot post for them, and says so). Fork verdicts are advisory: the
  fork's code produces both map sets, so a fork PR's `StyleProof` status stays
  `pending` until a maintainer ticks **Approve all changes** — never green
  automatically.
- `--storage branch` — the SHA-keyed `styleproof-maps` store branch, a CI job
  that publishes each default-branch commit's map, so CI restores maps instead
  of recapturing them.
- `--mode certify` / `--mode review-gate` — fail on any diff, or hold the
  `StyleProof` status red until a reviewer approves (scaffolds the approval
  workflow). Under `--workflow split`, the failing report job runs on the
  default branch, so certify also sets the PR's `StyleProof` status red on any
  diff; certify approves nothing, so a fork PR's status stays `pending`.
  `split + branch + review-gate` reproduces the pre-v7 scaffold exactly.

Generated workflows cancel superseded capture/report jobs for the same PR or head
repository and branch. Failed captures and cancelled runs end with a failure
status requesting a re-run, without rewriting the report comment. Late reports
preserve the comment for the current PR head and a proven later run's status on
the same commit. Run `npx styleproof-init --upgrade` to adopt this scheduling and
capture-failure handling in existing workflows. Failed captures write a status
only while the PR is open at the captured head. Captures awaiting workflow
approval report that approval is needed before a re-run. Cross-run comment
receipts must come from `github-actions[bot]`; same-run attempt receipts retain
their existing bot or verified writer checks.

Existing scaffolds keep their architecture: a marker in the generated workflow
records the chosen mode, and `styleproof-init --check` / `--upgrade` verify
that mode's file set instead of rewriting it. To switch an existing scaffold,
pass the new flag to `--upgrade`, for example
`styleproof-init --upgrade --mode review-gate`. A plain re-run with a different
flag stops before writing anything.

In cache-first CI, ancestor baseline reuse requires no capture-relevant changes.
Every supported `styleproof.config.ts` / `.mjs` / `.js` / `.json` is relevant,
including package configs; source paths retain Unicode and control characters,
and renames check both locations. A relevant change forces a fresh base capture.

After a cold base capture, CI can reuse head npm dependencies when the consumer started at head,
package metadata is unchanged, and npm's hidden lockfile matches (allowing platform-excluded optional packages).
This does not verify install scripts ran; cached or `--ignore-scripts` installs are used as-is.
Parallel head captures run largest base maps first; `parallel: false` and report ordering stay unchanged.

The TypeScript config file itself supports ESM syntax regardless of package type;
local ESM `.ts` helper imports still require a module project.
Once the config body starts, a loading error is reported without retrying it with
type stripping or suggesting a different Node version.

The map CLI evaluates JavaScript and TypeScript config in a separate process, so
cold-base npm checkouts can use their own Playwright installation without
conflicting with the head CLI. JSON config loads without an extra process. Config
errors retain concise messages without a Node stack trace.
For CommonJS projects, config-loading children suppress Node's module-type warnings
for the generated configs and its type-stripping warning. The filter travels in
`NODE_OPTIONS`, so it also reaches the Playwright run and any `webServer` command it
starts; there it hides the type-stripping warning and, on early Node 22.x, Node's
file-less "To load an ES module" hint. Other warnings and your `NODE_OPTIONS` remain
in effect, and a config's own warnings now print instead of being hidden.

JavaScript config (`styleproof.config.mjs` or `.js`) also supplies coverage and
product-state policy to capture specs, diff, and report. It takes precedence over
sibling JSON; evaluation errors and invalid policy fail closed. A `.js` file
follows its package's Node module format, and dynamic policy sees the caller's
working directory.

## Storybook

If your interface lives in a Storybook (a component library, a design system),
set StyleProof up for the stories instead of app pages:

```bash
npx styleproof setup --storybook   # or, with StyleProof installed: npx styleproof-init --storybook
```

- **No story list to write.** The capture spec calls `storybookSurfaces()`, which
  reads `storybook-static/index.json` of the static build and captures every
  story as its own surface, keyed by its story id. Docs pages are left out. A
  story you add is a new surface in the next report; a story you remove is
  reported as removed.
- **A server command that builds the Storybook.** The Playwright config runs
  `npx storybook build --output-dir storybook-static && npx styleproof serve storybook-static --port 3000`
  (with your package manager), and `.gitignore` gains `storybook-static/`. The
  workflow is the one every install gets.
- **A broken story fails.** A story Storybook cannot find, a story that shows
  Storybook's error page and a story whose play function throws each fail the
  capture with a message that names the story.
- **Only the story.** Each map holds the story's own elements, including dialogs
  and menus it mounts on `body`, and none of Storybook's. Upgrading Storybook
  with no change to your components reports no change.
- **One width.** Every story is captured at 1280px wide; pass a non-empty
  `widths` to `storybookSurfaces()` for more. Leave a story out with
  `exclude: { 'example-button--large': 'why' }`.

StyleProof's Storybook mode has been run against Storybook 8.6.19, 10.6.10 and
11.0.4 (React, Vite builder); Storybook before 8.5 is not supported. StyleProof
has no dependency on Storybook. The full contract and its limits are in
[the reference](REFERENCE.md#storybook-every-story-from-storybooks-own-list).
Without the flag, a `.storybook` folder only earns a one-line hint from
`styleproof-init`; with the flag on an existing install whose capture file is not
a Storybook one, `styleproof-init` writes nothing and says how to switch.

## Configuration

Config discovery checks `styleproof.config.ts`, `styleproof.config.mjs`, `styleproof.config.js`, then `styleproof.config.json`, nearest first. The start folder and its config are always accepted. Trusted parent folders on POSIX are owned by you or root and are not world-writable; a parent whose metadata cannot be read is also unsafe. Group-write is allowed, so members of that group can plant a config. The first unsafe ancestor ends discovery; if a config exists there or above it, a stat-only `styleproof: warning:` names the skipped config, unsafe folder and reason once per process without reading or evaluating the file. It says the file was not loaded, built-in defaults apply, and to run from the folder that holds the config; on POSIX, alternatively fix ownership or remove world-write permission. A config file found in a parent folder must pass the same owner and world-write checks as its folder; otherwise that warning names it as an unsafe config file and discovery ends there. A symlinked config is checked at its target file, not the target's folder. Any `.git` file or directory in an accepted folder ends discovery. macOS ACLs are not considered. A discovered `.ts`, `.mjs` or `.js` config is evaluated and runs with your permissions; a `.json` config is parsed. On Windows, no owner or write check applies to parent folders or their config files. The nearest folder at or above the start folder that holds any `.git` file or directory counts as the repository root, and every folder from the start folder up to it is searched. Outside a repository only the start folder is searched, with the same warning if a parent config is skipped, naming the Windows rule. Missing-config and missing-spec errors name the skipped file instead of claiming no config was found. The `.git` entry is not validated, so anyone who can create a `.git` in a shared ancestor (for example `C:\Users\Public` or `D:\`) and a `styleproof.config.*` in that folder or any folder between it and the start folder can get that config loaded, without the skipped-config warning, by StyleProof started in a non-git folder below it. On Windows, keep a config in the folder you run from (the nearest config wins, so no ancestor config is read), run inside the project's own git repository (its `.git` ends discovery), and avoid running from below folders other users can write to. These Windows rules have unit tests that set `process.platform` to `win32` on macOS or Linux: the outside-a-repository skip, the `.git` boundary walk up from a nested folder, the stop at the nearest `.git`, and the planted-`.git` case, including the missing owner and write checks. None of these Windows rules is verified natively, including Windows ACLs and upward discovery across drive-letter or UNC paths; the Windows CI smoke job loads only a config in the start folder. Run from the folder that holds the config to preserve loading in Windows non-git projects, root container jobs below runner-owned checkouts, world-writable checkouts, or parents owned by another non-root user.

See the [config key table](REFERENCE.md) for project defaults.

## The one CLI

```bash
styleproof capture          # capture this commit from the generated spec
styleproof crawl <url>       # direct URL or rendered-nav crawl
styleproof compare [base]    # fail-closed base/head comparison
styleproof report [base]     # generate the review report on command
styleproof variants          # inspect surface/state variants
styleproof affected          # resolve surfaces affected by source changes
styleproof ci                # CI orchestration: restore probes, cold capture
```

Capture workers default to `max(ceil(cpus / 2), cpus - 2)`, using Node's
`os.availableParallelism()` (12 CPUs → 10 workers; 4 → 2; 2 or 1 → 1).
Set `STYLEPROOF_WORKERS` to a positive integer to override this. Explicit
Playwright `--workers` / `-j` arguments take precedence over the environment;
otherwise the environment overrides top-level `workers` in the Playwright config.
Without an environment override, config workers are preserved, and an unloadable
config also keeps Playwright's own worker selection.

Cold-base CI captures reuse the head’s StyleProof tarball or Git spec (local tarball paths resolve against the head package directory). Git branch and tag refs are resolved again and may change; use a full commit SHA to pin the build. Registry declarations, directory artifacts, `link:` specs, and missing consumer manifests use the running CLI’s exact version.

If the map capture process is terminated by a signal, CI stops and cleans up its temporary worktrees. An interrupted baseline does not start a head dependency install or capture; the command exits with the signal's conventional exit code (130 for SIGINT, 143 for SIGTERM).

Diff and report operations reuse parsed maps across their audits, including catalogues larger than the 128-map process cache. The operation cache is released on success or failure.

Run `styleproof --help` for the whole journey or `styleproof <command> --help`
for command-specific options. The existing `styleproof-*` binaries remain as
backwards-compatible aliases for one major version.

## Capture, then compare

Capture directories recognize only `<key>@<width>.json` and `<key>@<width>.json.gz`
map filenames (a nonempty key and integer width). Other JSON files are ignored.
Writing diff or audit JSON beside captures changes the directory's evidence digest
for later diff or report runs; keep outputs outside capture folders when matching evidence receipts.

```bash
npx styleproof capture    # capture this commit's computed styles
npx styleproof compare    # compare against the base branch
```

`capture` writes the current commit's map under `.styleproof/maps/current`
with a manifest; `compare` restores base and head and fails closed when the
evidence cannot certify. Maps travel as **workflow artifacts** by default —
never committed to the PR branch — or via the opt-in `styleproof-maps` store
branch. Nothing under `.styleproof/` belongs in a commit.

`compare --capture-base` opts into capturing missing maps locally, installing dependencies in a temporary detached base worktree under `<repo>/.worktrees/` and removing it before processing the head. Without a stored head bundle for HEAD, head is captured in the current checkout, preserving uncommitted edits; otherwise the stored bundle wins. Stop any app server first so both captures use their own builds. The flag is off by default and cannot be enabled through config or used with two explicit directories.
During base install/capture, compare ignores SIGINT/SIGTERM and follows the child; Ctrl-C (process-group SIGINT/SIGTERM) exits 130/143 after cleanup. SIGTERM sent only to compare is ignored: container/systemd stops that signal only PID 1 wait for the child or escalate to SIGKILL. Interrupts at other moments, SIGHUP, SIGKILL or a crash can leave `<repo>/.worktrees/styleproof-base-*` behind; the next `--capture-base` run removes only hour-old, current-user scratch dirs with confirmed dead owners. The base checkout is nested under the repository: Node module resolution, postcss/browserslist config and pnpm workspace detection can pick up head root files when the base lacks its own.

`compare` restores the base map from the map store, so on a local checkout without
one it stops and prints the local steps. Capture this checkout as head, then the
base from a clean worktree, so uncommitted changes never leak into the base
(switching branches would carry them along and hide them from the diff):

```bash
npx styleproof capture --dir head
git worktree add --detach .styleproof/base-checkout origin/main
(cd .styleproof/base-checkout && npm ci && npx styleproof capture --base-dir ../maps --dir base)
git worktree remove --force .styleproof/base-checkout
npx styleproof-diff .styleproof/maps/base .styleproof/maps/head
```

Stop any server already running on the app's port first: capture refuses it so
each capture builds and serves its own commit.

For the hand-wired Action form, the fork/Dependabot split, the map-store and
report branches, the CI base publisher, and every config key and flag, see
[docs/REFERENCE.md](REFERENCE.md).

The report Action defaults to `comparison-base: pull-request-base`: it expects
captures from the trusted PR base tip B and captured head H, without a comparison
API call. To compare the fork point instead, explicitly set
`comparison-base: merge-base` on an Action ref containing this feature. It derives
A from GitHub's immutable B...H comparison, then requires genuine A/H captures.
This does not change the capture workflow or relabel existing maps. See
[merge-base setup](setup.md#merge-base-comparison) for producer/verifier
agreement, private-repository permissions, stale-history limits and fork approval.

## Two modes: review or certify

Action jobs reaching the approval gate (review-gate, advisory, migration, require-approval)
require `actions: read` to verify the issue-comment approval run.

The scaffold's default gate is **advisory** — the evidence posts on every PR
without blocking. Evidence gates still fail an advisory job, with one exception for
`mode: advisory`: a spec with no `expected` page list (the default crawl scaffold
declares none). When nothing else stops certification, the run passes; the
comment, the run summary, the report when one is published, and the `StyleProof`
status say in plain words which pages it compared, that without the list it cannot
tell whether those are all of the pages, and the `expected: [...]` to add to the
spec; `report.json` keeps `certifiesFully: false`. These are the two gate modes you opt into:

**Review-gate mode** (`require-approval: true`) is for normal feature work:
every visual change is reported with evidence, the `StyleProof` status stays red
until a reviewer ticks **Approve all changes**, and approved changes become the
new baseline on merge. A surface that exists only on the PR head is still
reviewable: it holds the status red until approved, then becomes part of the
baseline once merged.

Starting in **10.0.0**, a completed review-gate run passes the job even while
changes await approval. Require the **StyleProof** status check (or your
`status-context` name) in branch protection or a ruleset to block merges. Ticking
**Approve all changes** turns that status green without re-running the job.
Repositories without branch protection, including free private plans, no longer
get a red job for unapproved changes. Config `blocking: true` and `false` remain
accepted and no longer affect the job conclusion; `blocking: 'advisory'` keeps
its advisory meaning. Capture/setup failures and evidence gates still fail the job,
including a spec with no `expected` page list.

In both the reusable and example approval workflows, re-running an approve run
by anyone other than the original ticker is refused;
tick the approval box again. A StyleProof re-run carries approval forward only
for the same commit, reviewable diff and trust state. Approvals recorded before
upgrading do not carry forward; tick again once. Repositories that copied `example/styleproof-approve.yml` or pin the reusable approve workflow separately from the Action must update it with the Action, or re-runs after a tick will not keep the approval.

Unticking preserves existing failure diagnostics. During an in-flight StyleProof
re-run, it writes a withdrawn status so the old approval receipt cannot carry forward.

**Certify mode** (`fail-on-diff: true`) proves a change touched _nothing_
visual: any difference at all fails the job. It's the job StyleProof was born
for — certifying a CSS-to-Tailwind migration rendered byte-for-byte identical.
Reach for it on any change whose whole promise is "the output is unchanged": a
utility-class migration, a design-system swap, a dependency or build-tooling
bump. Zero diff is the contract; one drifting longhand is a regression to
investigate, not a change to approve.

When running multiple Action instances, pass each instance's `comment-marker`
to the reusable approval workflow as well (default `<!-- styleproof-report -->`).
Approval uses it to select the matching comment and report artifact.

There's also a third, spec-less use — pointing the one-shot capture at a design
mockup and diffing your build against it until the number hits zero. See
[Match a design pixel-for-pixel](REFERENCE.md#match-a-design-pixel-for-pixel).
A mixed spec/ad-hoc pair is an unverified diagnostic; its JSON records
`sourceBinding.compatibility: "runtime-only"` (see
[Match a design pixel-for-pixel](REFERENCE.md#match-a-design-pixel-for-pixel)).

## What a green certifies

A passing check is more than "no style changed". Four gates qualify it, and the
report leads with their verdicts:

- **Coverage** — the `expected` registry travels with the captured bundle as a
  ledger, so the gate states its completeness basis: `✓ coverage complete`,
  `✗ coverage INCOMPLETE` (blocks — a registered surface wasn't captured, even
  on an empty diff), or `✗ completeness NOT asserted` (no registry / filtered
  capture — blocks certification unless `--allow-unasserted` diagnostic mode).
  With `mode: advisory` only, the Action passes `--allow-unasserted-completeness`: a
  missing `expected` list on its own is flagged in one plain line, not failed,
  and never certifies (`certifiesFully: false`). With any other gap the run
  fails as in every other mode.
- **Determinism** — the ledger records how each capture proved itself
  (`self-checked` / `replayed`); a green from an `unproven` **or unknown**
  capture blocks — including a `replayed` run where any surface had no replay
  HAR and was captured live (the map records it) without passing its own repeat
  capture — because a clean diff of two nondeterministic (or pre-ledger)
  reads could just be luck. A head capture with no recording to replay (a new
  page or story, a new width of a page, a popup of such a capture, or a page
  whose recording is missing) runs live and is captured twice, the self-check the
  recording side runs: if the two captures differ, the capture fails and names
  the page; if they match, it counts as proven (the map records
  `selfChecked: true`). A page that changes rarely or late can pass both
  captures, exactly as it can on the base side. Pass `--allow-unasserted` only for explicit
  diagnostic compares (`certifiesFully: false` in JSON).
  When stylesheet-free UA defaults differ between base and head, the CLI warns
  on stderr with the affected surface count and up to three distinct tag.property
  changes, plus an overflow count. Only tags and properties recorded on both sides
  are compared, since defaults are collected lazily. This host drift
  warning is advisory; findings remain except for proven placeholder reflow echoes.
- **Inventory** — with `inventory: true` (on in `styleproof-init` scaffolds),
  each capture harvests the surface's navigable affordances (links, tabs, menu
  items, keyed by stable identity, not label text). A removal that makes a
  feature unreachable **gates** — in the `styleproof-diff` CLI and in the
  Action, both modes — until acknowledged in `styleproof.inventory.json`
  (`{"<key>": "<why>"}`); a stale acknowledgement is flagged so the ledger
  can't rot. Details and the keying rules:
  [docs/inventory-guard.md](inventory-guard.md). Make it advisory in the
  Action with `"gateInventoryRemovals": false` in `styleproof.config.json`.
  **Without `inventory: true` the check does not run, and StyleProof says so**:
  the report reads `⚠ not checked` rather than `✓ navigable set unchanged`, and
  the Action warns that the gate could not run. An empty inventory diff is
  indistinguishable from "nothing was removed", so a ✓ there would claim a
  guarantee the run never earned.
- **Failed data request**: a data-boundary request that **failed** during capture
  means the fallback UI was captured, not the state its responses drive.
  Gating is the default (`dataResidue: 'gate'`): an unacknowledged failing
  endpoint blocks until declared in `styleproof.data-residue.json`, and a
  stale declaration also fails. Failures from the surviving document remain
  attributable after a canceled navigation or download followed by SPA navigation.
  Opt down with `dataResidue: 'warn'`. See
  [Failed data request](REFERENCE.md#failed-data-request-a-failed-api-call-is-named-not-swallowed).
- **Product-state identity** — a pair with matching `productState {id, revision}`
  is comparable and can certify (the only certifying path). Pairs with no declared product state
  stay on the visual-review path until you arm the declare gate: add
  `styleproof.product-state.json` (`{"<surface>": "<why>"}`), pass
  `--legacy-pairs`, or set `productState.requireIdentity: true` /
  `--require-state-identity`. StyleProof's own live dogfood stamps `home@*`
  with matching identity and keeps the ledger file armed but empty so new
  undeclared pairs cannot stay green. Armed and **undeclared** → fail closed
  (`CERTIFICATION_FAILED`) in the CLI, Action verdict, and PR comment. Armed
  and **declared** → explicit advisory, never a certified green. Details:
  [docs/product-state-comparability.md](product-state-comparability.md).

Those verdicts roll up into one more line the report always states: the
**confidence ledger** (`styleproof-confidence.json`, bundled next to the maps).
It assigns every surface one status — `captured`, `excluded-with-reason`,
`inaccessible` (an auth wall or blocked continuation), `unknown` (declared but
never captured), or `unproven-determinism` — and renders a completeness badge
(`✓ complete`, `⚠ limited`, `⚠ unasserted`, `⚠ unknown`) **separate from the
visual verdict**: a visual PASS and a complete capture are two claims, never one
green. Crawl captures persist the ledger themselves (auth walls travel with the
bundle); spec captures derive it from the coverage ledger; bundles from before
the ledger existed read `⚠ unknown` and are never blocked retroactively. No
coverage percentage is ever invented for surfaces that cannot be enumerated.
The same summary lands machine-readably in `report.json` (`confidence`).
This confidence strip describes capture completeness, not change reach. The
separate reach report names changed code without sufficient execution or render
evidence; a visual PASS does not clear those residuals.

## What a green does not prove

StyleProof compares the states it captured, and nothing else. A branch your capture never opened can still produce
identical maps on both sides. Every state whose styling matters needs a surface that shows it.
[Change Reach](change-reach.md) can name changed code that no captured state used.

## Settling and setup failures

If settling times out with requests in flight, capture continues with a warning and records the request
count in `metadata.settleTimedOutWithRequestsInFlight`. Settle the page in `go()` or raise
`stabilize.timeout` if the capture shows a loading state.

Route state recipes scope their one-shot network mock to that capture. Unused mocks are removed before another surface uses the shared crawl page, including after failed captures.

Failed capture setup steps report their one-based step number, action, and author-written
selector (except for `goto`). Driver URLs, field values, and original causes are omitted.

## Deeper contracts

[Component manifests](component-manifest.md) · [Inventory guard](inventory-guard.md) ·
[Product-state comparability](product-state-comparability.md) · [Report delivery](report-delivery-contract.md) ·
[Setup server contract](setup.md) · [Forced-state limits](forced-state-capture.md) ·
[Moving a pinned version](consumer-pin-bump.md)
