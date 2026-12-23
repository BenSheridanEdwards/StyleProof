# Changelog

All notable changes to **StyleProof** are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [10.4.0] - 2026-12-24

> **StyleProof 10.4.0: a clean result needs complete evidence, and a pull request that edits its capture spec gets a report**
>
> A minor release of the 10.x line. An existing install needs no migration steps to update, except a two-job or
> split install, which also runs `npx styleproof-init --upgrade` (see below).
>
> **What is new:**
>
> - **A pull request that changes its capture spec is compared, not failed.** Both sides are measured with the pull
>   request's spec, and a person must approve the run in every gating mode except certify, where it fails.
> - **Pointer focus is checked separately from keyboard focus**, so a focus cue that only mouse users lose is reported.
> - **A new install is told how to declare its pages** when a missing page list is the only thing that blocks a pass.
> - **Setup reaches a first report on more projects**, workspaces included.
> - `styleproof --version` prints the version, and `styleproof-diff` accepts `--spec-change-advisory`.
>
> **What changes without you asking:**
>
> - A missing registered page or unproven determinism now fails certification, so a run that was green can turn red.
> - Empty critical policies, duplicate JSON keys and misplaced product state options now stop a comparison with exit 2.
> - In a review-gate or migration run with config `blocking: 'advisory'`, a missing page list turns the status red.
>   It was green.
> - The commit status for a missing page list has new text. A script or rule that matches the old text needs the new one.
>
> **How you get it:** update the package and the Action together. Workflows on `@v10` get the Action once the alias
> moves; for the package run `npm install --save-dev styleproof@^10` (or `pnpm add -D styleproof@^10`, or
> `yarn add -D styleproof@^10`) and commit the lockfile. The package version is part of the capture compatibility key,
> so CI re-captures the base once. A map that you captured by hand with an older version has no pointer focus layer: a
> comparison with a new capture names that layer as not captured, so capture both sides with 10.4.0. A two-job or split
> install must also run `npx styleproof-init --upgrade`, because its workflow now uses `actions/download-artifact@v8`;
> until then the generated `styleproof-init --check` step fails.
>
> StyleProof is now in a feature freeze until 2027-06-21.

### Changed

- The README is one page and leads with one use: proving that a CSS refactor changed nothing. The detail moved to
  `docs/guide.md`, `docs/upgrading.md`, `docs/change-reach.md` and `docs/example-report.md`; links to old README
  sections need the new page. The guide, upgrade and Change Reach pages ship in the package.
- StyleProof is in a feature freeze until 2027-06-21 (ADR 0012).

### Fixed

- Setup reaches a first report on more projects
  ([#1615](https://github.com/BenSheridanEdwards/StyleProof/issues/1615)). It keeps the project's own Playwright
  version, writes workspace workflows at the Git root, and checks for an ignored npm lockfile, Histoire, Ladle and
  unsupported Storybook versions before it installs anything. New Storybook configs use every CPU on GitHub Actions.
  Certify comments no longer say to rebuild the map. In an npm workspace, the base capture uses the Playwright at the
  workspace root; it used to install the newest release and open a different browser from the head capture.
- A focus change that only pointer users see is now stated in the report's sentence, for example
  "text colour changes from black to red when focused with a pointer". It was only in the CSS table
  ([#1636](https://github.com/BenSheridanEdwards/StyleProof/issues/1636)).
- In the two-job layout, a `styleproof.critical-states.json` that links to a missing file now stops the
  capture job and says how to fix it. The report job used to read it as no policy
  ([#1638](https://github.com/BenSheridanEdwards/StyleProof/issues/1638)).
- A crop stays at full size when moving its edges to plain background would take the pair past the
  300,000-byte per-image limit. It used to come out at half size
  ([#1605](https://github.com/BenSheridanEdwards/StyleProof/issues/1605)).
- When one crop holds a whole group of changed elements, its image text says so ("Before: both changed cards") and no
  longer names only the first. The Where map keeps at least half its height, so a solid band behind the change no longer
  cuts it to a strip ([#1606](https://github.com/BenSheridanEdwards/StyleProof/issues/1606)).
- A review-gate or migration run with config `blocking: 'advisory'` whose spec declares no page list now says one thing.
  The job failed, the status was green, and the comment did not say what to do. Now the status is red too, and the
  comment opens with the list to paste ([#1631](https://github.com/BenSheridanEdwards/StyleProof/issues/1631)).
- First-run wording ([#1611](https://github.com/BenSheridanEdwards/StyleProof/issues/1611)): a deep orange such as
  `rgb(180, 83, 9)` is called orange, not red. In advisory mode with no page list, the status says when there are changes
  to review.
- A run measured with another commit's capture spec is now always held for a person. A moved spec, a spec edit in a
  project without the generated Playwright config, and an explicit `--spec-ref` used to run unmarked, so a dropped page
  could end green. A change to a helper beside the spec is compared, not applied to both sides, in projects without that
  config too. The head capture is always held to its page list
  ([#1628](https://github.com/BenSheridanEdwards/StyleProof/issues/1628)).
- A branch that is behind its base is no longer told that it changed the capture spec: the sentence says the base did
  ([#1629](https://github.com/BenSheridanEdwards/StyleProof/issues/1629)).
- On Windows, a capture whose server fails to start now says how to see the server's output for every config, and gives
  the real reason. A long output line is cut at a whole character ([#1632](https://github.com/BenSheridanEdwards/StyleProof/issues/1632)).
- In the two-job layout, the settings snapshot refuses the Action's own output names and path segments that Windows
  reads as another name ([#1619](https://github.com/BenSheridanEdwards/StyleProof/issues/1619)).
- `styleproof --version` prints the version. It used to exit 2.
- Reports now fail certification for missing registered pages or unproven determinism.
  Invalid coverage files stop comparison with instructions to recapture.
- When required evidence is missing, excluded or failing, the report names it before any
  findings. A clean comparison of the available pages no longer leads with a success tick.
  Long lists use the space left after findings and warnings. If the verdict, warnings or
  omission notices cannot fit, increase `maxReportBytes` to generate the report.
- Capture now checks CSS for pointer focus separately from keyboard focus on buttons, links,
  summary controls, checkboxes and radio buttons. It checks the current selection without clicking.
  Capture both sides again to compare this state with an older baseline.
- A capture whose config has a server that sets `gracefulShutdown` now says how to see a server's own
  output when a server fails to start or is not ready in time
  ([#1621](https://github.com/BenSheridanEdwards/StyleProof/issues/1621)). Such a config still runs
  exactly as configured, so its servers' standard output is not shown: keeping it would mean wrapping the
  command, which changes how it stops, or filtering Playwright's output, which can change a run whose
  server starts. After Playwright's own lines, the capture prints one line saying so, and that adding
  `stdout: 'pipe'` to the `webServer` entry that did not start shows its output on the next run, with a
  reporter that prints to the terminal (`list`, `line` or `dot`) and without `quiet: true`. It appears
  only when at least one server has no `stdout` of its own and `DEBUG` does not already print its
  output. A run whose server starts prints exactly what it did before.
- A blank `STYLEPROOF_CRITICAL_STATES` now keeps the configured policy in force. Remove the
  configuration to opt out. Rename unused empty policy files to `styleproof.critical-states.example.json`.
  Empty critical policies, duplicate JSON keys and unsupported or misplaced product state options now
  stop comparisons with exit 2. Previously saved results are stale until a successful rerun.
- **A pull request whose capture spec differs from the base's now gets a report, and a person's yes in
  every gating mode** ([#1624](https://github.com/BenSheridanEdwards/StyleProof/issues/1624)). Who is
  affected: any pull request that changed `e2e/styleproof.spec.ts` (or the configured spec), in every
  layout and mode, failed with "maps were captured with different capture compatibility contracts" and
  no report. That included following the report's own advice to declare `productState` or an
  `expected` page list.
  - **It needs the package and the Action from this release.** With an older Action (pinned to a commit
    or an exact version, or a `v10` alias that is behind), such a pull request still fails with the old
    error, as before.
  - When the spec differs between the base commit and the pull request, `styleproof-ci` captures both
    sides with the pull request's spec and the files beside it, the way `--spec-ref` already does. The
    base map says so itself: its compatibility key is a marked form of the head's, so a reader from an
    earlier release refuses the pair, and a current one reads it as a spec change. Only the spec's own
    bytes decide, so a change to a helper beside it alone is compared as before.
  - **Such a run is never green on its own in a gating mode**, because the changed spec can stop
    measuring something the base measured (a page, a route `match` now skips, an ignored element, a
    width), and that is then on neither side. `styleproof-diff` holds the pair by default (exit `1`,
    `specChange.held`, `certifiesFully: false`); `--spec-change-advisory` reports it without holding,
    and the Action passes it only when the run is advisory (`mode: advisory`, or config
    `blocking: "advisory"` outside certify). In review-gate and migration modes the run is
    `STYLE_REVIEW_REQUIRED` with the **Approve all changes** box even when no style changed, and the
    approval is bound to the head spec and the files taken with it. In certify mode it fails, with one
    line saying certify does not accept that and that updating the branch resolves it when the pull
    request did not change the spec. A pull request that only adds the `expected` list the report asked
    for now needs one tick in review-gate mode.
  - The capture log says so in one line, and the report, run summary and comment open with one sentence
    naming the spec and the other files taken with it (the ones the pull request changes first). The
    list comes from `styleproof-ci-outputs.json`; when that is missing or cannot be used, the run is
    still held and the sentence says the list was not available. A map captured this way is never
    uploaded to the map store.
  - A page the pull request removes from the site, while the base still links it, is reported as
    removed. A page that only leaves the spec is not compared; the hold is what covers it. On a crawled
    site with an `expected` page list, the base capture no longer fails because the base's links differ
    from the pull request's list, so a page the pull request adds is reviewed as new. The head capture
    keeps the full check.
- The two-job and split workflows that `styleproof-init` writes download the capture's artifact with
  `actions/download-artifact@v8` instead of `@v6`. Version 6 runs on Node.js 20, so every report job
  showed GitHub's Node.js 20 deprecation warning; version 8 runs on Node.js 24, as every other action
  in the generated workflows already does. Version 8 also fails a download whose hash does not match,
  where version 6 only warned. (#1619)
  - Existing two-job and split installs keep their files until `styleproof-init --upgrade`, which
    rewrites only the workflow with the download step (`styleproof.yml` in the two-job layout,
    `styleproof-report.yml` in the split one). Until then, after updating the package, the generated
    "Verify StyleProof scaffold matches the installed release" step (`styleproof-init --check`) reports
    that workflow as stale and fails, as it does for any template change. One-job installs have no
    download step and are unchanged.
  - Version 8 needs GitHub Actions runner 2.327.1 or newer; hosted runners already have it, and a
    self-hosted runner older than that must be updated before the upgrade.
- A first-time user who picks review-gate or certify on a site StyleProof crawls (any site that is
  not Next.js) is now told what to do. Such a capture spec finds its pages by following the site's
  links and declares no `expected` page list, so StyleProof cannot tell whether it compared all of
  the pages; review-gate and certify do not pass on that, and approval cannot wave it through. That
  does not change. What changes is what the user reads (#1623):
  - `styleproof-init --mode review-gate` or `--mode certify`, `--upgrade` and `--check` end with a
    "Required next step" naming the spec file, the line with the example `expected` list, and how to
    get the page keys: the first pull request's comment lists them, or, locally, `npx styleproof capture` and then `styleproof compare` on that capture with `--allow-unasserted-completeness` print them. `--check` keeps its exit code.
    In review-gate mode, when the StyleProof config has `blocking: 'advisory'` (a default install
    writes it), the step first names that file and line to remove: until then the run is advisory and
    its comment carries no list (#1631). A spec that declares `expected` as shorthand (`expected,`) or
    as a quoted key gets no step.
  - When the missing page list is the only thing keeping a pull request from a normal result, the
    comment opens with "This pull request cannot be approved yet: the capture spec declares no page
    list." (certify: "cannot pass yet") and a paste-ready `expected` list of the pages the run
    captured, and its last line says what turns the check green and, in review-gate mode, that a tick only counts once `.github/workflows/styleproof-approve.yml` is on the default branch (before that, ticking the box does nothing). Past about 4,000 characters the
    list holds only the first keys, and the comment says pasting it alone is not enough and that
    report.json has them all under `pageList.pages`. Pages the base had and this run no longer has
    are named up to ten and counted past that (report.json has them under `pageList.removed`). A key
    containing `<!--` or `-->` is shown with a space inside those, and the comment says so. Certify
    shows this comment whatever the config's `blocking` says, as its status and "Fail on diff" do.
    The findings and images are as before.
  - The `StyleProof` commit status for that case reads "Cannot be approved yet: the capture spec
    declares no page list. Add `expected` (the comment has the list)" (certify: "Cannot pass yet:
    …") instead of "Evidence incomplete on named surface+SHA — not a base recapture failure". A
    script or rule that matches the old text for this case needs the new one. Every other cause of
    incomplete evidence keeps the old sentence, and the trust state stays `CERTIFICATION_FAILED`.
  - report.json gains `pageListRequired: true` and `pageList` in that case only; every other
    report.json is unchanged.

## [10.3.0] - 2026-12-12

> **StyleProof 10.3.0: a new install shows before and after images, with no write token where pull request code runs**
>
> A minor release of the 10.x line, with no migration steps for an existing install.
>
> **What is new:**
>
> - **A new install shows images in the pull request comment by default.** `npx styleproof-init` (or
>   `npx styleproof setup`) with no flags writes one workflow with two jobs and
>   `report-storage: release`. The `capture` job checks out and runs the pull request's code with a
>   read-only token; the `report` job holds the write permissions and never checks out or runs the
>   repository's code.
>   Fork and Dependabot pull requests still need `--workflow split`.
> - **A base that cannot be built now says so plainly**: "StyleProof could not capture the base
>   commit, so nothing was compared", with a pointer to the log line
>   `styleproof-ci: base capture failed` for why.
> - **A project with two Playwright versions is checked against the right one**: the CI browser
>   check asks the copy `@playwright/test` loads, the one StyleProof installs the browser for.
> - **A server or Storybook build that fails to start shows its own error**: the job log prints the
>   last 50 lines of that command's output.
> - **Missing script source maps are explained**: the report's warnings name the Next.js or
>   Vite/webpack setting that keeps them.
>
> **What changes without you asking:**
>
> - In advisory mode, a base that could not be captured now turns the `StyleProof` status red, where
>   it was green. In the split layout, a fork's pull request (whose capture is untrusted) goes from
>   pending to red; in the one-job and two-job layouts a fork's run cannot set a status at all. The
>   status reads "StyleProof could not capture the base commit, so nothing was compared — the capture
>   log says why". If your branch protection requires the `StyleProof` status, such a pull request is
>   now blocked until the base builds.
> - A base that could not be captured now decides the result ahead of every other finding: the trust
>   state is `DEGRADED_BASELINE` even when the head also has unacknowledged data residue or an
>   unacknowledged or stale inventory acknowledgement, which used to decide it first. The head's own
>   failed data requests are still named, under the notice that the base could not be captured.
> - A `pull_request` run for a fork's or Dependabot's pull request now prints a warning in the job
>   output: GitHub gives such a run a read-only token, so StyleProof cannot post the comment or set
>   its status there, and `styleproof-init --upgrade --workflow split` is the way to report on such
>   pull requests.
> - A failed capture's status reads "StyleProof capture failed — the capture's log says why" instead
>   of "… — re-run for a verdict". A script or rule that matches the old text needs the new text.
> - An existing install keeps its layout, storage and permissions. An existing install is one with at
>   least one generated StyleProof workflow (or a hook from before 8.0.0) left; a project with only
>   the spec and config files left counts as a new install, so `styleproof-init` gives it the two
>   jobs and release storage, with `contents: write` in the report job. To switch an existing
>   install to the two jobs with images in the comment, run
>   `npx styleproof-init --upgrade --workflow two-job --storage release`. Without `--storage release`
>   the install gets the two jobs but keeps its current storage, and the comment shows no images.
> - A server whose config sets `gracefulShutdown` (or `webServer.stdout`, `wait.stdout`, a `DEBUG`
>   that turns on `pw:webserver`, or runs on Windows) gets no failed-start output: its log reads as in
>   10.2.1 (#1621).
>
> **How you get it:** the status, the report and comment wording and the source-map explanation are
> made by the `@v10` Action, so workflows on `@v10` get them once the alias moves. The new install
> layout, the browser check and a failed server's output come from the StyleProof installed in your
> project: run `npm install --save-dev styleproof@^10` (or `pnpm add -D styleproof@^10`, or
> `yarn add -D styleproof@^10`) and commit the lockfile. As at every release, the package version is
> part of the capture compatibility key, so updating it re-captures the base once.
>
> **Corrections to the 10.2.1 notes:**
>
> - A site with no declared page list in advisory mode (what `styleproof-init` writes for a site that
>   is not Next.js) keeps its page-list status sentence, "Compared N pages found from your site's
>   links; with no declared page list, StyleProof cannot tell if these are all of your pages", with
>   or without changes to review. It never showed "StyleProof found changes to review — advisory, the
>   check stays green".
> - The 10.2.1 entry's "Review-gate, migration and certify statuses read exactly as before" holds
>   only without a config `blocking: 'advisory'`. With it, review-gate and migration are advisory
>   mode and take the new advisory texts, as the 10.2.1 summary said.

- A new install from `styleproof setup` or `styleproof-init` with no flags writes one `pull_request` workflow with two jobs and `report-storage: release`, so the first pull request after the install is merged shows each change's before, after and Where images in the comment, on public and private repositories. The `capture` job checks out, installs and runs the pull request's code with a read-only token (`contents: read`, `actions: read`). The `report` job holds `pull-requests: write`, `statuses: write` and `contents: write`, never checks out or installs the repository's code, and reads what `capture` uploaded: the maps, the sidecar and a data-only snapshot of the project's StyleProof settings, written by the new `styleproof-policy` script (the generated workflow runs it by its path, `node node_modules/styleproof/bin/styleproof-policy.mjs`; it is not a package command, so `npx styleproof-policy` does not run it) and read through the Action's new `policy-dir` input and the diff and report commands' `--policy-config` flag. Acknowledgement files added in the pull request, `blocking`, `gateInventoryRemovals`, `changeReach` and the `productState` settings therefore give the same verdict, status and report as in the one-job layout. A `productState` file may be at any path inside the repository (spaces, parentheses and non-ASCII letters included); when the config loads but its settings cannot be carried (a path outside the repository or inside a dot-folder, `node_modules` or at a `styleproof.config.*` name, or more than 1 MiB), `styleproof-policy` exits 1 naming the setting and the path, so the capture job fails and the report says the capture failed: a loaded config is never replaced by the built-in defaults. When a snapshot reaches the report job missing, malformed or refused, the report job writes none of its files, and the comment and the job output say in one line that the built-in defaults were used. Fork and Dependabot pull requests get a read-only token for the whole run: as in the one-job layout the report job cannot post, and its output now says why and names `--workflow split`. Existing installs keep their layout, storage and permissions: an existing install here means one with at least one generated StyleProof workflow (or a hook from before 8.0.0) left, while a project with only the spec and config files left is a new install. `styleproof-init --check` and `--upgrade` leave an existing install's files byte for byte, and `styleproof-init --upgrade --workflow two-job --storage release` switches one to the two jobs with images in the comment; without `--storage release` it keeps its current storage and the comment shows no images. `--workflow single` and `--workflow split` keep artifact storage when no `--storage` is given.
- J2 missing-map warnings name capture-build source-map settings for Next.js and Vite/webpack, distinguish refreshable base-only gaps, and add a strip notice. J2 remains warn-only (part of #1002).
- With `report-storage: release`, when the images cannot be stored because the token is read-only and the run is a `pull_request` run for a fork's or Dependabot's pull request, the fallback line now says GitHub gives such a run a read-only token whatever the workflow asks for, and names the fix, `styleproof-init --upgrade --workflow split`. Before, it asked for `contents: write`, which such a run never gets. The line also goes to the job output as a warning, since such a run cannot post the comment either.

### Fixed

- A project where another package pins an older `playwright-core` at the top of `node_modules` (a
  second visual-testing tool that is still installed, say) no longer fails the CI browser check right
  after a successful browser install. The check now asks the `playwright-core` that `@playwright/test`
  loads, the copy StyleProof installs the browser for and captures with. When it has to read another
  copy instead (no `@playwright/test`, or one whose own `playwright-core` cannot be loaded), it logs
  one line saying which copy it checked and why. When the check does fail, its `Next:` line says what
  fixes that case instead of repeating the install that just ran: a failed `playwright install`
  points at its own output and, for a system the project's Playwright does not support, at updating
  `@playwright/test`; a build still missing says to add `@playwright/test` when it is not installed,
  or, when it is installed but its `playwright-core` cannot be loaded, says so and to reinstall the
  project's packages. (#1615)
- A base that could not be built or captured no longer reads as a result. The comment, the report
  and the job summary say "StyleProof could not capture the base commit, so nothing was compared",
  point at the log line `styleproof-ci: base capture failed` for why (naming where it is: this job's
  capture step, the run's capture job in the two-job layout, or the capture workflow's run in the
  split layout), and list no page or story as new. A failed data request on the pull
  request's own captures needs no base, so its lines stay in the log, the report and the comment
  under that notice (the comment names the first ten; the report artifact names them all). The footer says what to do, including putting a step the project's own CI runs
  first at the start of `webServer.command` in `playwright.styleproof.config.ts`. `trust-state` is
  `DEGRADED_BASELINE` whenever the base could not be captured, even when the head also has a failed
  data request or a stale inventory acknowledgement, and `report.json` keeps the head-only data. The
  job still fails in every mode. **In advisory mode the `StyleProof` status for a failed base changes
  from green (pending on a fork pull request) to red**, in every mode that sets the status, as for
  any failed capture; a branch protection rule that requires the `StyleProof` status now blocks such
  a pull request. The status reads "StyleProof could not capture the base commit, so nothing was
  compared — the capture log says why". (#1615)
- When the server or Storybook build that StyleProof starts fails, the job log shows that command's
  own output: its last 50 lines (each cut at 500 characters, without escape sequences or other
  control characters), then "styleproof-map: the server command did not start; its own error is in
  its output above." ("… was not ready before its timeout; …" when it timed out). Playwright drops a
  server's standard output by default, so before this the log showed only "Broken build, fix the
  error above." with nothing above it. The capture keeps that output in a temporary file, so a run
  whose server starts logs exactly what it did before, under any reporter and with or without `CI`
  set, and the server is stopped as before. A server whose config sets `gracefulShutdown`,
  `webServer.stdout` or `wait.stdout`, a `DEBUG` that turns on `pw:webserver`, and Windows keep
  Playwright's own handling: such a server's command is left as it is, so it stops exactly as
  without StyleProof, its passing-run log reads as in 10.2.1, and a failed start shows only what
  Playwright shows (no tail), as in 10.2.1. (#1615)
- `styleproof-init` with none of `--workflow`, `--storage` or `--mode`, on a project whose
  `.github/workflows/styleproof.yml` is the owner's own (no StyleProof header) and that has no other
  generated StyleProof workflow or hook (so it reads as a new install), leaves that workflow as it
  is and now says so under "How the gate works", instead of explaining the two-job layout it did
  not write. Every other install state prints what it did before. (#1614)
- A failed capture's `StyleProof` status reads "StyleProof capture failed — the capture's log says
  why" instead of "… — re-run for a verdict", which a re-run cannot give when the capture fails for a
  real reason. A cancelled run still says to re-run. A script or rule that matches the old status
  text needs the new text. (#1615)

## [10.2.1] - 2026-12-11

> **StyleProof 10.2.1: a new user's first advisory pull request reads true**
>
> A patch release of the 10.x line that changes words only: no breaking changes and no migration
> steps.
>
> **What you see change without asking:**
>
> - In advisory mode (`mode: advisory`, or a config `blocking: 'advisory'` outside certify mode), on
>   a pull request from the same repository, the green `StyleProof` status no longer asks for a tick
>   the comment has no box for:
>   - with changes to review, "StyleProof changes need sign-off — tick the box in the report
>     comment" becomes "StyleProof found changes to review — advisory, the check stays green";
>   - with unacknowledged data residue, "Data residue must be fixed or acknowledged — approval
>     cannot clear it" becomes "Data residue must be fixed or acknowledged";
>   - when the Action cannot confirm its own report comment (the status stays red), "StyleProof
>     changes need sign-off — tick the box in the report comment" becomes "StyleProof could not
>     confirm its report comment — re-run for a verdict".
>
>   A script or rule that matches the old advisory status text needs the new text.
>
> - Under the "🧱 N visible elements were added or removed" line, the report and the comment now name
>   each element with its pages and widths, for example "The Rows link was added on `index` at 1280px
>   wide."
> - In a comment without images (the default), a new page or story's section says in one line where
>   its image is, for example "The image of rows-html @ 1280 is in the full report.", instead of a
>   caption around an empty line.
>
> **What does not change:** every state, verdict and exit code, `report.json`, an approval already
> given ("Approved by …"), and every status on a fork pull request and in review-gate, migration and
> certify mode (unless the config sets `blocking: 'advisory'`, as above).
>
> **How you get it:** all three changes are made by the `@v10` Action itself, in its status step and
> in the report and comment code it runs from its own copy, so workflows on `@v10` get them once the
> alias moves, with no lockfile update. Only a report you run yourself (`npx styleproof report`) uses
> the StyleProof installed in your project; update it with `npm install --save-dev styleproof@^10` to
> see the new lines there. A lockfile update also re-captures the base once, as at every release,
> because the package version is part of the capture compatibility key.

### Fixed

- In advisory mode, the green `StyleProof` status no longer tells you to tick a box. The comment has
  no box, so the status now says what the comment says: with changes to review it reads "StyleProof
  found changes to review — advisory, the check stays green". With unacknowledged data residue it
  no longer mentions approval, which nobody can give there. If the Action cannot confirm its own
  report comment, the status still turns red, and now says so instead of asking for a tick. An
  approval already given for the commit still shows as "Approved by …". Review-gate, migration and
  certify statuses read exactly as before, and so does every status on a fork pull request, whose
  comment does have the box. (#1611)
- "1 visible element was added or removed" now says which one and where. The report, its HTML page
  and the pull request comment list the added or removed elements under the count, named the way a
  restyled element is named, with their pages and widths: "The Rows link was added on `index` at
  1280px wide." A name holds on every page listed; elements that read the same share one counted
  line; past three pages or widths the line counts them. The list never costs the report or the
  comment anything else they would show: when either would be cut, the list goes first. The count,
  the verdict and `report.json` are unchanged. (#1611)
- In a comment without images (the default), the section for a new page or story says where its
  image is ("The image of rows-html @ 1280 is in the full report.") instead of showing a caption
  around an empty line. (#1611)

## [10.2.0] - 2026-12-11

> **StyleProof 10.2.0: Storybook mode, and a new page no longer fails an advisory job**
>
> A minor release of the 10.x line: no breaking changes and no migration steps. Workflows on `@v10`
> get the report changes (the new wording, the crops and the image file names) once the alias moves.
> The capture changes (a new page or story proving itself, and the `styleproof-init` options for
> Storybook mode and release storage) come from the StyleProof installed in your project, so a project
> with a lockfile gets them only after updating it: run `npm install --save-dev styleproof@^10` (or
> `pnpm add -D styleproof@^10`, or `yarn add -D styleproof@^10`) and commit the lockfile.
>
> **New for you:**
>
> - **Storybook mode.** In a repository with Storybook 8.5 or later, run
>   `npx styleproof-init --storybook`. StyleProof then captures every story of the static build,
>   with no story list to write.
> - **Images in the comment, if you ask for them.** Run `npx styleproof-init --upgrade --storage release`
>   and the pull request comment shows each change's before and after crops and Where map, on public
>   and private repositories. The default stays `artifact`; read the release storage entry below
>   before you turn it on, since the workflow then asks for `contents: write`.
> - **Readable crops.** A crop's edges move to plain background where there is some in reach, so a
>   crop cuts through the text or card next to the change far less often; content that the change
>   itself moves can still be cut. `report.html` shows each crop at its real size.
> - **A new page or story no longer fails an advisory job.** It is shown for review and the job
>   stays green. Certify mode still fails it, and review-gate mode waits for **Approve all changes**.
>
> **What changes without you asking:**
>
> - Report images get new file names for any page or story whose name is not made only of lower-case
>   letters, digits and `-` (a capital, `_`, a non-ASCII letter or any other character): the file name
>   gains a short mark, so `About-1280` becomes `About-1280-h…`. Names made only of lower-case letters,
>   digits and `-` keep their file names.
> - A capture with no base recording to replay (a new page or story, a new width of a page, a popup
>   of such a capture, or a page whose recording is missing) now costs one extra capture and checks
>   itself. If the two captures differ, the capture fails and names the page.
> - A crop that grows past the 300,000-byte per-image limit comes out half size, where before it
>   could fit at full size; the report says so (#1605).
> - The report's headings and warnings use plain words, so a script that searches `report.md` for
>   "Global chrome" or "Product-state identity is unproven" needs the new wording. Verdicts, exit
>   codes, `report.json` and the `styleproof-diff` output keep their wording.
> - As at every release, the package version is part of the capture compatibility key, so a
>   baseline captured by 10.1.0 is not compared with a 10.2.0 capture: CI re-captures the base once,
>   and a local compare needs both maps from one version.

- Storybook mode (#1601). `styleproof-init --storybook` and `styleproof setup --storybook` set up a repository whose interface is a Storybook: the capture spec captures every story of the static build, read from its `index.json` by the new `storybookSurfaces()` helper, with no story list to write, and the Playwright server command runs `storybook build` and serves the build with the new `styleproof serve`. Docs pages are left out; each story is captured at 1280px wide unless `widths` says otherwise. A story Storybook cannot find, a story that shows Storybook's error page and a story whose play function throws each fail the capture with a message that names the story. Maps hold the story's own elements, including what it mounts on `body`, and none of Storybook's, and Storybook's own iframe styles stay out of the Change Reach ledger, so a Storybook upgrade alone reports no change and the changed-rule count works on Storybook 8. StyleProof's Storybook mode has been run against Storybook 8.6.19, 10.6.10 and 11.0.4 (React, Vite); Storybook before 8.5 is not supported, and a build whose `project.json` names an older version fails at the start. Story ids are used as Storybook writes them, non-ASCII letters and emoji included (and U+3000 and U+00A0); only an id that is unsafe as a file name fails, and an excluded story is never checked. Report images (`crops/`) for two surfaces with different keys now always get different files: a key with characters the old file name replaced (non-ASCII letters, `_`, capitals) gains a short mark from the SHA-256 of the whole key, so two such stories no longer share one whole-page image; a key of lower-case letters, digits, `-` and its `@width` keeps its file name. `widths: []` fails instead of falling back to widths detected from Storybook's own CSS. With `--storybook` on an existing install whose capture file is not a Storybook one, `styleproof-init` (and `--upgrade`) writes nothing and says how to switch; a plain `--upgrade` on a Storybook install keeps its Storybook server command. StyleProof gains no dependency on Storybook. Without the flag, every generated file is unchanged; a `.storybook` folder only makes `styleproof-init` print one line saying the flag exists. Surfaces gain an optional `frameCss` list (stylesheet texts left out of the Change Reach ledger) and an optional `timeoutHint` (one sentence added to the navigate-timeout message), which `storybookSurfaces()` fills; a story that never finishes now says Storybook never signalled it finished and names the likely causes. The report's inventory line for a run with no captured link or control now says either the spec does not set `inventory: true` or no captured state has one, instead of only telling you to set it; verdicts and `styleproof-diff --json` are unchanged.
- New opt-in `report-storage: release`: the pull request comment shows each change's before and after crops and Where map, on public and private repositories, instead of the sections as text with "The crops are in the full report" and a zip link. Turn it on with `styleproof-init --storage release` (or `styleproof-init --upgrade --storage release`, or `styleproof setup --storage release`). The full report still uploads as a workflow artifact; only the images the comment shows are also kept, on one shared pre-release of the project named **StyleProof report images** (tag `styleproof-images`, on an empty commit that is on no branch, never marked latest; its notes say StyleProof manages it and that deleting it is safe). On a private repository GitHub serves those images only to a signed-in reader who can read it. The generated workflow asks for `contents: write`, with a comment saying why; in the one-job layout that token is in the job that runs the pull request's code, so use `--workflow split`, which keeps it in the report stage. A pull request's images are kept while it is open and removed at the next StyleProof run after it closes; a new run removes the pull request's older images once its comment carries the new ones. The 1,000-image limit of a release never fails a run (closed pull requests' images go first, then those of the open pull request run least recently). If the images cannot be stored — a read-only token, a tag or release rule, a failed upload — the comment is the artifact one plus one line saying so and what fixes it, and the job does not fail. Nothing changes for existing or new installs that do not ask for it: the default stays `artifact` (#1592).
- The before and after crops are easier to read (#1593). A crop no longer cuts through the text or component next to the change: each edge of the crop moves to the nearest plain background (or the page's own edge), so a heading above a changed button is either whole or left out, never sliced through its letters. Moving in, an edge stops at the changed element's box on each screenshot (where it is after and where it was before, with its padding) and at any pixel that differs between the before and after screenshots, leaves the crop at least 12px on each side, and does not move in at all when the changed element lies outside the starting crop; moving out, it goes at most 30% of the crop's size (at least 48px) and stays inside the crop size limits. So a crop can end much smaller than `--min-width` × `--min-height`, down to the changed element with its padding, or larger: those two options now set the size a crop starts from. An edge with no plain background in reach stays where it was. An "Also in view" line can drop out when the element it names is no longer inside a smaller crop, or appear when a larger crop now holds one. A group whose snapped crop holds every member is shown whole (image text "the first …", and no "Showing one changed …" line) where the starting crop showed one member. `report.html` shows each crop at its captured size in a framed Before or After panel (a 320px crop was stretched to about 515px on a desktop window, which blurred it), and the PR comment shows a crop narrower than 340px at its own width. The Where map is a small labelled block of its own beside the section's title, with "Where" above the map, so it no longer reads as part of the After crop; its top and bottom edges rest on plain background too. Crops stay unedited captures, except that a crop that grows past the 300,000-byte per-image limit is halved, as any crop past it is, and the report says so, though the starting crop would have fitted at full size. Crop files for a change next to other content have different pixel sizes than before, and `report.json` records each crop's new size in `surfaces[].regions[].size`, so a crop's recorded size can now differ from `--min-width` × `--min-height`; no verdict, exit code, count or other `report.json` field changes.
- A pull request that adds a page or story no longer fails the job in advisory mode when nothing else changed (#1603). The base capture records each page's data and checks itself with a repeat capture; the head capture replays that recording without one. A head capture with no recording to replay (a new page or story, a new width of a page, a popup of such a capture, or a page whose recording is missing) ran live (`no replay HAR at … — capturing live (NON-deterministic)`), the run read as `determinism NOT proven — base self-checked, head unproven`, and the job failed with `CERTIFICATION_FAILED` in every mode. Now such a capture is captured twice, the self-check the base runs, even when `selfCheck` is off: if the two captures differ, the capture fails and names the page (`styleproof self-check failed: <page> is non-deterministic`); if they match, the map records `selfChecked: true` alongside `inputs: 'live'` and the run counts as `determinism proven`. A page that changes rarely or late can pass both captures, exactly as it can on the base side. The capture warning reads `no replay HAR at … — capturing live; a repeat capture checks it is repeatable`, and the determinism line says how many head captures ran live, for example `✓ determinism proven — base self-checked, head: 2 replayed, 1 with no recording captured live and self-checked`. Each such capture costs one extra capture. What changes, for a pull request with a new page or story: advisory mode ends with a green job and shows it for review as before; certify mode still fails the job; review-gate mode keeps the `StyleProof` status red until a reviewer ticks **Approve all changes**, where before it could not be approved and the job failed. When a pull request's only news is pages, stories or popups wholly new (with any wholly gone), the certify and review-gate comments end with a line that names them and says what to do, for example "`seasons-html` is new in this pull request: review it in the report, then tick **Approve all changes** to turn the **StyleProof** check green (write access required, and not the pull request author)." In certify mode the line says that certify accepts no difference, that the change becomes part of the base once the pull request is merged, and that review-gate or advisory mode is the way to let it through inside a pull request. A page is new only when the base has no capture of it at any width, and gone only when the head has none; a width added or dropped on a page both sides have is never named, and its comment keeps the existing wording, as does a pull request that only removes pages. A popup is a surface of its own: a new popup is named as new, also when its page exists on the base side and replays, and a new popup on a new page is named next to its page ("`seasons-html` and `seasons-html-popup-01` are new …"). `report.json` gains `surfaceNews` (`{ added, removed }`) only on such a run. A pull request whose only live captures are a new width of a page or a page whose recording is missing now gets the verdict of its changes (for example `STYLE_REVIEW_REQUIRED` for the new width, or `NO_REVIEWABLE_STYLE_CHANGES`), where before it was `CERTIFICATION_FAILED`. Unchanged: a pull request whose head has the same set of pages and popups as the base, each with a base recording (same verdict, exit code, statuses, comment and `report.json`); a pull request that only removes a page, which was already approvable in review-gate mode; a live map with no passed repeat capture (a bundle captured before this release), which still fails; and the inventory gate, which still fails a removed navigable link until it is acknowledged.
- The report says three things in plain words instead of StyleProof's own terms (#1594). The warning shown when no `productState` is declared now reads "StyleProof could not confirm that the before and after captures show the app in the same state (same data and fixtures). A change in this report could come from different content, not from this pull request, so check each one is intended. To remove this warning, declare `productState` in the capture spec on both sides." It replaces "Product-state identity is unproven — visual-only, not certified as a same-state compare". A change that is the same on several pages is headed with the pages it is the same on, such as "The same change on both captured pages" or "The same change on 2 of 3 captured pages" (was "🧱 Global chrome change — across all 2 captured surface base(s)"), and its note says it is shown once, not once per page. With several such changes, the heading gives one page count only when each change is on every captured page, and otherwise says each is the same on more than one captured page; the legacy layout's "What changed" rows name each change's own page count the same way. Elements added or removed on every page are headed "1 element added or removed on every page that shows its container", and the Evidence block's inventory line says links or controls added on every page need review (was "Global chrome navigable additions also gate via #766"). In the default layout, `report.md`, `report.html`, the PR comment and the job summary no longer say "Global chrome", "surface base" or "chrome structure". The legacy layout (`--layout legacy`) uses the new words in the same places, but its headline still counts "changed surface bases" and its warning still reads "Product-state identity unproven". The wording of `report.json`, of `styleproof compare` and `styleproof-diff` output, and every verdict and exit code are unchanged. A workflow or script that searches `report.md` for the old headings needs the new ones.

## [10.1.0] - 2026-12-10

> **StyleProof 10.1.0: a fresh install's first pull request passes in advisory mode**
>
> A minor release of the 10.x line, with no breaking changes and no migration steps. With
> `mode: advisory`, a spec with no `expected` page list, which `styleproof-init` writes for any
> project that isn't Next.js, no longer fails every pull request: the job passes and says in one
> plain line which pages to declare. A fresh setup turns `captureReach` on, so the first report
> counts the changed CSS rules. With `report-storage: branch`, the PR comment on a private
> repository shows the crops. A section folded across pages says which page each image shows, and
> the release workflow tries to publish to npm with trusted publishing first and falls back to the `NPM_TOKEN` secret. Install `styleproof@^10`; workflows
> on `@v10` get this release once the alias moves. As at every release, the package version is part
> of the capture compatibility key, so a baseline captured by 10.0.0 is not compared with a 10.1.0
> capture: CI re-captures the base once, and a local compare needs both maps from one version.

- With `mode: advisory`, a spec with no `expected` page list no longer fails the job. `styleproof-init` writes a crawl spec with no page list for any project that isn't Next.js, so after the pull request that added StyleProof, every pull request failed with `CERTIFICATION_FAILED` and the comment ended "Repair the named evidence in the report" without naming any. Now, with `mode: advisory` only (a config-only `blocking: 'advisory'` is unchanged), when nothing else stops certification, the job passes. The comment ends with one plain line, the run summary and the report (when one is published) open with it, and the `StyleProof` status carries a matching sentence, for example: "StyleProof compared the 2 pages it found by following your site's own links. Without a declared list of pages, it cannot tell whether those are all of your pages; a page that was there before and is gone now is still reported. To check that too, add `expected: ['about-html', 'index']` to `e2e/styleproof.spec.ts`." Past 12 pages the line names the count and a folded "All N page keys" block below it, in the comment and the run summary, lists every key. A page the run removed is named and left out of the suggested list. A capture with a hand-written page list and no `expected` gets the same line, saying "the pages it captured". `report.json` gains `pageList` (advisory mode, no list declared) and, in every mode, `certifiesFully` (the diff's own answer) and `pageListUndeclared`, so the run never reads as a full certification. Unchanged: certify, review-gate and migration modes still fail on it; in advisory mode any second problem (unknown or unproven determinism, a declared page not captured, report and diff disagreeing, a held Change Reach gate, a partial or degraded baseline, inventory removals, data residue, capture or setup errors) fails as before; and `styleproof-diff` and `styleproof-report` without the new `--allow-unasserted-completeness` flag behave as before. A crawl now marks its coverage file with `discovery: 'crawl'`; a capture taken with an older StyleProof gets the "pages it captured" wording (#1596).
- With `report-storage: branch`, the PR comment on a private repository now shows each change's before and after crops and Where map, as it already did on a public repository. Before, a private repository's comment carried the sections as text and said "The crops are in the full report". The images are commit-bound `github.com` blob addresses on the report branch. GitHub serves them only to a signed-in reader who can read the repository, so no one else sees them. Artifact storage is unchanged: the comment stays text with the download link (#1592).
- The release workflow publishes to npm with trusted publishing (OIDC) from `release.yml`, before npm stops 2FA-bypass tokens from publishing (expected around January 2027). The publish step runs a pinned npm 11.21.3, since trusted publishing needs npm 11.5.1 or later and Node 22 bundles an older npm, and stops before publishing if npm is older. `NPM_TOKEN` stays as the fallback until the first OIDC release has published, and the step notes which credential published (#1585).
- A fresh `styleproof setup` or `styleproof-init` writes a capture spec with `captureReach: true`, so the first report's summary counts the changed CSS rules (`… 12 elements, 3 changed CSS rules.`), as the north star's summary line asks. It is set in the generated spec, the one place capture options live, with a comment saying how to turn it off. It changes no verdict: reach findings hold a run only under `changeReach: 'gate'`, which setup does not set. Reach never fails a capture under the default either: when the capture's two self-check reads disagree on the served CSS (a rule added or removed under a per-load generated selector, as CSS-in-JS with generated class names writes it; a timestamp in a rule's declarations; rules reordered within one stylesheet — whole stylesheets in a different order do not count, as StyleProof sorts them first), the capture goes on and the map's reach is marked unknown with the difference (`not reproducible across self-check reads: …`), so the report has no rule count and report.json names the reason; `changeReach: 'gate'` holds that gap at diff and report. Before, a disagreeing ledger failed the capture. The count appears only when the served-CSS record is complete on both sides. A spec you already have is yours: `styleproof-init --upgrade` and `--check` leave it byte for byte, so add `captureReach: true` to it to get the count (#1565).
- The usage comment in `styleproof-approve-reusable.yml` names the `@v10` workflow, as the generated caller and `example/styleproof-approve.yml` already do; copying it no longer pins the 9.x approve workflow (#1551).
- In a visual-first section folded across pages, the reader can now tell which images belong to which page. Before, a section such as "Get started and Choose buttons" listed every page's Where map, then the "On" line, then every page's before/after pair with no page label, so pricing's Where map sat directly above about's pair. Now the "On" line comes first, then each page's images under a "Shown on <page> @ <width>" label: that page's Where map, its pairs and their "Also in view" entries. A section folded from identical copies names the one page its images show the same way. A page gets "Shown on" only when it shows at least one image in that output: a page with no Where map keeps its label over the pairs it has, and a page whose only content is a note keeps the note with its page on one line, such as `_On pricing @ 1280, while hovered: No :hover screenshot …_`, never under "Shown on". The PR comment applies the same rule after it removes images: without a verified image URL it shows no crop, so it has no label, and each Where caption and note names its page. `report.md`, `report.html` and the PR comment with images give the same order and labels. A section from one page, `report.json`, the crops, the budgets and `report.unfolded.md` are unchanged (#1544).
- In a section folded across pages, the PR comment without images and the Action job summary now read image-looking text the way Markdown does. An "Also in view" caption naming a class such as `` `span.![mask-type:luminance]` `` no longer counts as an image, so no "Shown on" label stays over a page whose crops were removed; `<img` and `![` inside a code span, or anywhere in a fenced code block or raw HTML block, are text too, and a fenced example holding a "Shown on" line comes out of the job summary exactly as written. The text-only comment also keeps the state on a page's "Also in view" note ("On home @ 1280, while hovered: Also in view: …"), as its other notes do. `report.md`, `report.html`, `report.json`, the crops, `report.unfolded.md` and every unfolded section are unchanged (#1568).
- The release workflow waits up to 10 minutes for npm to show a new version (10.0.0 took about 4), so a publish npm accepted no longer fails the release before its tag and GitHub Release; and a rerun now repairs a major alias (`@v10`) left behind or missing, moving only the alias and never back from a newer release (#1554, #1552).

## [10.0.0] - 2026-12-08

> **StyleProof 10.0.0: the visual-first report, and the status check as the review gate**
>
> This is the 10.0.0 major. The report now opens with the visual-first layout: one section per
> change, with unedited before/after crops, a small Where map and the CSS behind **Show the
> CSS**; `--layout legacy` keeps the 9.x report. A completed review-gate run leaves the job green
> and the `StyleProof` commit status alone gates review, so require that status in branch
> protection or a ruleset. Generated workflows move to the `@v10` Action. Config discovery
> refuses unsafe parent folders, capture refuses separately started servers unless told
> otherwise, and the destructive-action guard reads more label sources and refuses more verbs.
> Approvals bind to the reviewed diff, the trust state and the approver's run. Change Reach joins
> changed CSS, script ranges and class tokens with captured evidence, capture forces the
> `:checked`, `:disabled` and `:placeholder-shown` form states and adds opt-in media states, and
> selective remap re-captures every surface whenever it cannot prove an input unchanged. Several changes affect what an existing baseline holds: upgrade the package
> and the Action together, re-tick open approvals, and re-capture the baseline once.

### Breaking changes / migration

1. **Upgrade the package and the Action together.** Install `styleproof@^10` with your
   project's package manager (npm in a pnpm or yarn project adds a second lockfile, and init then
   stops with "multiple package-manager lockfiles found"), run `npx styleproof-init --upgrade`, then
   `npx styleproof-init --check`. Pass both commands every
   init option that only the generated workflow records, since a local run can't read it from there:
   `--dir <spec path>` whenever init would otherwise resolve a different spec (it takes `--dir`, then
   `spec` from a `styleproof.config` it can load, then `e2e/styleproof.spec.ts`), and `--external-server` or `--server-command "<command>"` if you set StyleProof up with
   one. Without `--dir`, `--upgrade` points the workflow at the default spec path and `--check` passes,
   so CI looks for the wrong spec. Without the server option, init stops when it can't infer a server
   from Next.js, Vite or a `start` or `preview` script, and where it can, it rewrites your setup to the
   inferred server. The workflow layout, storage and gate mode are read from the existing workflow. `--upgrade` moves the
   generated workflows to `@v10` and refreshes single and split scaffolds (#1266). Change any
   hand-written `uses: BenSheridanEdwards/StyleProof@v9` or `styleproof-approve-reusable.yml@v9`
   pin, and any copy of `example/styleproof-approve.yml`, in the same change: the Action runs its
   own copy of StyleProof, so an `@v9` pin keeps the 9.x gate, and the approve workflow must move
   with the Action or re-runs after a tick lose the approval (#1262). With the split workflow, the trusted `workflow_run` report job runs from your default branch, so it
   stays on `@v9` until the upgrade merges, and 9.x refuses a 10.0.0 capture's manifest, which adds
   `harnessHash`: move the default branch's report workflow to `@v10` first, as
   [docs/consumer-pin-bump.md](docs/consumer-pin-bump.md) describes ("`workflow_run` consumers:
   main-first Action bump").
2. **The report defaults to the visual-first layout.** Use `layout: 'legacy'` in
   the library or `styleproof-report --layout legacy` on the CLI to keep the
   previous layout. The GitHub Action has no layout input and uses the CLI default.
   Consumers of `styleproof-report` JSON: region crops
   now live on `images.before` / `images.after` and `stateImages[state].before` /
   `.after`; `composite`, `annotated` and `zoom` are gone and nothing is drawn on
   the crops. A region whose crop a limit left out has `cropOmitted: 'budget'` or
   `cropOmitted: 'max-crops'`; `visualEvidence: 'not-rendered'` now means only that
   the element is not visible in the capture. Read highlight boxes from `where[]`
   (`{ image, side, boxes }`, `boxes` as `[x, y, width, height]` in page pixels).
   Expect one region per change section on each surface (elements that share a
   label and the same change), not one per overlapping crop area, so counts can
   differ. A section the rendered report shows once for several pages keeps one
   region per page in report.json. For a forced
   state that restyles another element, `paths` names the restyled element; the
   driver is named in report.md. `zoomBelow` and `foldDetailsAt` are accepted and
   ignored under the default layout. Tools that parse report.md should read
   report.json instead.
   The crop files under `crops/` change to match: `<surface>-<n>-before.png` and
   `<surface>-<n>-after.png` replace `<surface>-<n>-composite.png`, `-annotated.png` and
   `-zoom.png`, each section can add a `<surface>-<n>-<m>-where.png` Where map, and the whole
   pages are written as `<surface>-page-base.png` and `<surface>-page-head.png`. `--layout legacy`
   keeps the 9.0.0 file names.
3. **Require the review status check (#1283).** The job no longer fails on
   unapproved changes under review-gate, migration, or `require-approval: true`.
   Require the `StyleProof` status check (or your `status-context` name) in branch
   protection or a ruleset for review approval to block merges. Repositories without
   branch protection, including free private plans, no longer get a red job for
   unapproved changes. Config `blocking: true` and `blocking: false` remain
   accepted but no longer affect the job conclusion; `'advisory'` keeps its meaning.
   A review-gate setup made with 9.0.0 has `blocking: 'advisory'` in its config, because 9.0.0 wrote
   it for every mode, and `--upgrade` keeps your config: remove that line, or the run stays advisory
   and does not wait for approval.
   Capture/setup failures and evidence gates still fail the job.
4. **Re-tick open approvals (#1145, #1262).** Approvals recorded before upgrading do not carry
   forward to a re-run; tick again once. The approve workflow needs `actions: read`.
5. **Config discovery trusts only safe parent folders (#1246).** Runs from a
   subfolder are affected when the parent holding the config is world-writable,
   owned by another non-root user, or a runner-owned checkout above a root
   container job. They are also affected when that parent's config file is
   itself world-writable or owned by another non-root user (#1275). Windows non-git projects run from a subfolder are also affected.
   A `styleproof: warning:` on stderr names the skipped config and the reason,
   says the file was not loaded and built-in defaults apply, and gives the next
   step (#1274). Missing-config and missing-spec errors also name the skipped file.
   Run StyleProof from the folder that holds the config; on POSIX, alternatively
   fix ownership or remove world-write permission.
   There is no config-path option or environment variable.
6. **Capture refuses separately started servers (#1300).** Capture fails when a Playwright
   `webServer` URL already responds, even if the config enables reuse. If your app server
   is started separately, pass `--external-server` or set `BASE_URL` (the only route under
   `styleproof ci` and the Action). These opt-ins override `reuseExistingServer: false`
   for that run. Config files are not rewritten. The directory containing the Playwright
   config must be writable so capture can create and remove its temporary wrapper.
7. **The destructive-action guard refuses more labels (#1143, #1206, #1208, #1212, #1215,
   #1217).** Discovery, crawls, popups and state recipes refuse submits and more side-effect verbs,
   read more label sources, and treat more characters as word separators. Rename recipe labels and
   stateKeys that now throw `StateRecipeError` to describe fixture state, and acknowledge new
   `unsafe-control` or `destructive-label` crawl skips (exit 6) with a reasoned
   `incompleteUiExclude`. The entries below list the exact labels.
8. **JSON compatibility gains `"runtime-only"` (#1273).** Update consumers of
   `sourceBinding.compatibility` in `styleproof-diff` and `styleproof-report`
   JSON to handle `"matched" | "runtime-only" | "not-applicable"`. Mixed
   spec/ad-hoc pairs now report `"runtime-only"` instead of `"matched"`; they
   remain unverified diagnostics. Two spec or two ad-hoc captures keep
   `"matched"`, and a missing capture side keeps `"not-applicable"`. Action
   receipts never carry `"runtime-only"`: the Action binds trusted SHAs, and a
   mixed pair with trusted SHAs is refused.
9. **report.json `reach` omits counts on a served-CSS gap.** Consumers of `reach` in
   `styleproof-report` JSON or the `generateStyleMapReport` result: when `reach.gaps` holds a
   `kind: 'ledger'` gap (a side's served-CSS record missing, written by an older capture, or with an
   unreadable stylesheet), `reach.counts` is absent, and `reach.rules` is absent when no rule could be
   listed. Treat a missing `counts` as "unknown", never as zero. Read `reach.ledger`,
   `reach.complete` and `reach.gaps` for the gap and its fix; recapture with `captureReach` to get
   counts back. Reports with complete records on both sides are unchanged. The `styleproof-diff --json`
   receipt's `reach.counts` is unchanged.
10. **Image sources and referenced keyframe bodies now affect the gate (#1346, #1347).**
    Builds that stamp image URLs per build (`?v=<sha>`, or hashed CDN paths that are not
    content-addressed) now produce a style finding for every affected image. Add an
    `ignore` selector for those images, or make their URLs stable across builds.
    Edits inside a referenced `@keyframes` block now fail the gate too.
11. **Move the affected block out of a config that runs code (#1492).** Selective remap
    (`styleproof-affected --base` and `styleproof-ci` with `selectiveRemap`) re-captures every
    surface when `affected.surfaces`, `affected.graph` or `affected.base` comes from
    `styleproof.config.ts`, `.mjs` or `.js`, because code can choose them from files the comparison
    cannot see. Move the affected block from that file to `styleproof.affected.json` in the same
    folder and commit it. `affected.selectiveRemap` may stay in the config. A `styleproof.config.json`
    keeps working.
12. **Re-capture the baseline once.** Pages with a `<details>` element no longer list the
    browser's own stylesheet in Change Reach (#1223); tighter generated-ID rules can show affected
    elements as moved once (#1154); renumbered `popup-XX` IDs follow the label guard (#1143, #1212);
    stored bases miss once when the colocated harness changed (#1135); and private branch storage
    recaptures the base (#1145). Base and head captured the same way (both from the spec, or both
    ad hoc, see step 8) must also come from the same StyleProof version: `styleproof compare` refuses a 9.0.0 base with a 10.0.0 head (exit 2, "maps were captured with
    different capture compatibility contracts"), and 9.x cannot read a 10.0.0 capture's manifest, which
    adds `harnessHash`. With branch storage, pull-request captures are no longer published to the
    `styleproof-maps` branch by the single workflow either: its PR capture now always runs with
    `--no-upload`, and only the default-branch `publish-base` job writes maps.

### Changes since 9.0.0

- In the visual-first report, a group of identically changed elements too tall for one crop now frames a changed member in two more cases. A change painted only outside each member's border box, such as the colour of a solid `outline` or of a `box-shadow`, now counts: the member's outline (`outline-width` + `outline-offset` out) and each outer box-shadow are read from the captured styles as separate boxes. When the element or an ancestor has a transform other than a translate (a `scaleX(-1)` mirror, a rotation), a shadow's offset may point anywhere, so its whole reach counts on every side; a translate, including a 3D one such as `translateZ(1px)`, changes nothing. Under a transform that scales, the outline's ring is looked for from its offset times the least the transform stretches a length to its far edge times the most, so `scale(2)` and `scale(.5)` both find it; `scale` and `transform` on one element multiply, as do an element's and its ancestors'. An outline or shadow that paints nothing on a side (a fully transparent colour, or an outline with style `none` or width 0) is ignored on that side. As what other changes paint, an outline counts only as its ring, never the gap inside it, and a shadow only outside its element; a downscaled moved pair is kept only on a member's own changed pixels, with every other change masked that reaches the crop, by its box or by what it paints. The crop centres on the member's own box, as before, and on everything it paints only when that crop shows none of its changed pixels. And a member partly covered by another changed element, such as a card with a changed badge over one corner, now counts when its own pixels outside what that element paints change: its box, its outline and each of its shadows, not the area between them. Wherever the report framed a member before, it frames the same one in the same place: members are first compared by their boxes alone, as before, and what they paint outside them counts only when that finds none. The frame must show the member's changed pixels inside both crops as written, including for a member that moved. Before, every member was skipped and the pair fell back to the group frame, which could show none of them: two cards at y=80 and y=3010 got a 320×1600 crop of the empty page between them (#1466, #1470).
- `styleproof-report --help` and the `ReportOptions` comments describe the visual-first default: excess `--max-crops` regions keep their sections with crops marked `cropOmitted: 'max-crops'`, and `--fold-details-at` (`foldDetailsAt`) and `zoomBelow` apply to the legacy layout only (#1532).
- Reports replace each crop and Where-map file as its own entry: a crop file an earlier run left as a hard link or symlink to a file elsewhere is no longer written through, and a `crops` entry left as a symlink to a folder elsewhere is replaced by a real folder, so no crop is written into that folder (#1539).
- In the visual-first report, a group of identically changed elements that fits in one crop now shows every member on both sides when the crop cut around its context would leave one out: the crop moves just enough to hold them all. Before, two 4px dividers, the first moving from y=100 to y=112 and the second staying at y=1696, got a crop of the first divider only; and when no single member could be framed, such as when another change overlapped each one, the Before crop held none of the first divider (#1455).
- Selective remap (`styleproof-affected --base` and CI) re-captures every surface when a change reaches a conventional wrapper that is itself a declared surface entry, such as a `preview` surface on `pages/_app.tsx` or an SPA surface on `src/App.tsx`. Before, an edit to a `Nav.tsx` that `_app` imports re-captured only the preview, and other pages reused their old maps although the same Nav renders around them. When the wrapper check decides the verdict, the `reason` now names the changed file and the wrapper it reaches, and the wrapper's surface when it has one; a check that runs earlier (a changed CSS Module, an unbounded dynamic import) decides first, as before. The cost: an SPA whose surface entry is `App.tsx` re-captures every surface for any change reaching `App`. The reference lists the setups that can still reuse a stale map (#1520, #1521, #1522) (#1518).
- Visual-first reports no longer group elements that start from (or end at) different values into one section. Two buttons with `1px` and `2px` resting top borders and a new `3px` hover rule were one section saying both change from `1px` to `3px`; each now has its own section with its own starting width. The same button at two widths, resting at `1px` narrow and `2px` wide, no longer reads as one change stating `2px` for both. The same applied to a state that sets any property other than a `*-color` one, such as `border-top-width`, `fill` or `box-shadow`. Show the CSS now shows the element's resting value for such a state row, as it already did for colours, instead of `(state does not change it)` or `(state no longer changes it)`. A `border-radius` row writes elliptical corners as horizontal `/` vertical radii (`1px / 2px`), as CSS does, so they no longer read like circular corners alternating `1px 2px` (#1453).
- Selective remap (`styleproof-affected --base` and CI) recognises Next wrappers named with a custom `pageExtensions`, such as `pages/_app.page.tsx` or `app/layout.page.tsx`, by where Next looks for them: `_app` and `_document` in a `pages/` folder, `layout` and `template` in an `app/` folder, with any extra segments before a code or MDX extension. No Next config is read. Before, an edit to a component only such a wrapper imports re-captured no page, and renaming the wrapper away re-captured only the pages that import its new path, so other pages reused their old maps. Outside `pages/` and `app/`, files such as `styles/layout.css.ts` stay ordinary code; a vanilla-extract `layout.css.ts` inside `app/` now counts as a wrapper, so a change reaching it re-captures every surface (#1516).
- Selective remap (`styleproof-affected --base` and CI) re-captures every surface when a conventional wrapper such as `app/shop/layout.tsx` is renamed away. Before, only its new path counted as changed, so a page the wrapper used to wrap without importing it (the cart page under `app/shop/`) could reuse its old map (#1457).
- Visual-first reports show a change once when it renders the same on several pages (the same elements, change and evidence, apart from the page label and crop images), with an "On" line naming every page; the headline and PR comment count it once. Only the rendered report changes: `report.json` and the crops stay per page, the same as before. Each output with a budget keeps the folded version only when its budget cuts nothing; otherwise it is the unfolded one, so a report big enough to reach a budget does not fold in that output. `report.md` and `report.html` share the artifact budget and fold together or not at all; the PR comment has its own budget. A folded `report.md` comes with its unfolded twin, `report.unfolded.md`, for those fallbacks.
- Visual-first reports also show the same change on different elements on several pages once: a "Get started" button on one page and two "Choose" buttons on another, each with the same padding and background change and growing by the same size, are one section, "Get started and Choose buttons", whose sentence names every kind ("The Get started button and both Choose buttons change …") and whose "On" line, Where maps, crop pairs and Element paths cover every page. Only elements one page would put in one section fold: the same selector label and exactly the same longhands, values, states and size change, triggered by their own state, with the same sentence apart from the elements, the same CSS and the same crop states and missing-crop reasons, and no element on two of the pages. Anything else stays apart. The headline counts the section once and its elements on each page. "Also in view" entries name the folded section by its new title. `report.json` and the crops are unchanged. Each output with a budget keeps the most folded version its budget cuts nothing from: both folds, then identical sections only, then unfolded (`report.md` and `report.html` together; the PR comment on its own), so a budget that fits the identical-only fold never brings back its duplicate sections. A `report.md` with both folds comes with a second twin, `report.identical-folded.md`, for those fallbacks (#1512).
- Visual-first reports fold the same change across the 🧱 Global chrome tier and a page's own sections. Home and about sharing a template formed the chrome group, so pricing, with the same header but other changes, repeated the Acme link and nav links, and its "Choose" buttons stayed apart from the chrome tier's "Get started" button although the change was the same. Now pricing's identical header sections fold into the chrome ones, whose "On" line names all three pages and whose banner reads "across all 3", and the buttons fold into one "Get started and Choose buttons" section among pricing's sections, outside the chrome tier, since only pricing has Choose buttons. When no chrome section is left, the banner goes. The chrome tier only adds to what folds without it: every section that folds without a chrome group still folds with the same sections. A folded section's "On" line names every page whose change it stands for, including every page of a group of pages that changed the same way, such as a page captured at two widths: before, only the page its crops came from was named. Changes that differ in anything else stay apart. `report.json`, the crops, the budgets and `report.unfolded.md` work as before (#1543).
- Selective remap (`styleproof-affected --base` and CI) re-captures every surface when the graph has an import dependency-cruiser could not resolve (an unknown path alias such as `@/lib/x`, a missing relative file, or a virtual module), and names the import and how to fix it. Before, a page that reached a changed file only through an unresolved alias could reuse its old map. The documented recipe passes `--ts-config tsconfig.json` so aliases resolve (#1508).
- Selective remap (`styleproof-affected --base` and CI) also re-captures every surface when a graph path climbs with `..` (such as `../app/src/x.js`, the same file as `src/x.js`), has a backslash, or is spelled differently from the file on disk (such as its case), and when `styleproof.config.json` supplies an input in effect but is a symlink, untracked, outside the root or changed. A `styleproof.affected.json` or `styleproof.config.json` that only turns selective remap on must pass the same checks (#1497, #1498).
- Selective remap takes `affected.surfaces`, `affected.graph` and `affected.base` only from plain data: flags, a new `styleproof.affected.json` beside the config file (the same keys as the `affected` block), or `styleproof.config.json`. A config that runs code gives `all` when it supplies them. `affected.surfaces` can also be the path of a JSON file holding the map, resolved from the config file's folder. CI selective remap (`styleproof-ci`) now follows the same rule as `styleproof-affected --base`: it stays scoped only when every changed file is inside the capture root, no graph path is absolute or has a symlink on it (`node_modules` links included), the surfaces map and `styleproof.affected.json` are tracked, unchanged files inside the root that are not symlinks, and no StyleProof config file changed. A capture root outside the worktree Git reports re-captures every surface too. `affected.graph` and `affected.surfaces` paths with `link/..` climb from where `link` points, as the operating system opens them (#1485, #1491, #1492, #1494).
- `styleproof-affected --base` gives a scoped verdict only when everything it reads can be compared with the base: the working tree matches `HEAD` (apart from the regenerated graph and the verdict's own output file), every change is inside `--root`, no symlink is involved, and the surfaces map is a tracked, unchanged JSON file. Anything else re-captures every surface and says why in one line, so an uncommitted global style edit is never reused from a stale map (#1446).
- The Action's job-summary step no longer fails the run when rewriting report.md fails: it warns and shows the report with image-only lines dropped (#1489).
- PR comments without hosted crop images keep each Where caption and say once that the crops are in the full report (#1452).
- Selective remap no longer treats a changed file outside the capture root (`../shared/Theme.tsx`) as the package's own file with the same name, so a global style in a shared package re-captures every surface; a computed import that climbs above the capture root also re-captures every surface (#1445).
- Visual-first HTML report captions now separate Before and After from hover and whole-page labels.
- Visual-first reports and PR comments show a single change count in the summary.
- `styleproof setup`'s generated capture specs show a commented `productState` example and point to the comparability contract, so a new adopter can clear the product-state warning.
- Visual-first PR comments include every change section (style, structure, content and removed pages) within the comment budget, and Action job summaries drop the crop images they cannot show while keeping the change text.
- Route state recipes, including `stateRecipeGo` variants, disarm and remove their own unconsumed one-shot mocks after capture or breakpoint detection and before self-check/popup reopens, including after failed registration, so later surfaces see their own network responses. Teardown warnings omit driver details, and teardown preserves the original capture or breakpoint detection failure (#1417).
- Capture self-checks with `captureReach` discard stale Chromium stylesheet handles after navigation and identify real reach differences.
- When a group cannot fit in one crop, the visual-first report frames one visible changed member and says so, framing Before and After separately when needed. The Where map still marks every member.
- Selective remap now re-captures every surface when a CSS Module changes, because its rules can style elements outside the files that import it. A pull request that touches any `.module.*` stylesheet now takes as long to capture as a full run; code and colocated CSS-in-JS changes that stay local to their importers can still be captured selectively (#1413).
- Visual-first reports explain missing crops in `report.json` and identify the page in sections without a Where map.

- Visual-first reports label border colours as following text colour in Show the CSS when they match the text colour and the border stays undrawn at rest and in every captured interaction state on both sides.
- Visual-first HTML reports embed the Where maps and before/after crops for structure and content changes.
- Visual-first reports group matching elements in crop captions, show changes for the crop's state, and count text-named buttons and links by their matching text.
- Visual-first sections show resting and state changes under one Show the CSS toggle, and rows shared by matching elements appear once (#1454).
- styleproof-ci's outside-CI refusal now prints a real line break instead of a literal `\n` (#1411).
- `styleproof-map` can start the pre-map variant crawl on Windows when Node refuses a direct `.cmd` spawn (EINVAL); it falls back to the bundled bin (#1414).
- An unreadable source map in a server V8 coverage file no longer discards later scripts in that file (#1415).
- Generated close-prune jobs skip fork pull requests, where the token is read-only, and leave those report folders to the daily sweep (#1416).
- `styleproof-init --mode review-gate` or `--mode certify` no longer writes `blocking: 'advisory'` into a new `styleproof.config.ts`, so the announced gate holds (#1412).
- Map-store checkout of a partial clone now uses the bounded, never-prompting git path, so a stall fails after `gitTimeoutMs` and can be retried as infra (#1410).
- Crawl class coverage now keeps escaped CSS class names (`md:flex`, `w-1/2`) in the defined vocabulary and ignores dotted text inside attribute selectors (#1409).
- **BREAKING:** Reports now use the visual-first layout by default. See migration step 2.

- Refs #1006: reach reports list acknowledged ranges with reasons and stale keys with pruning and replacement instructions; report JSON publishes both groups.

- Refs #1006: invalidate reach acknowledgements after declaration edits and print stale-key pruning instructions at the armed gate. `styleproof reach --json` now exits 1 when the acknowledgement audit fails, and its printed `audit.passed` field matches that exit. It exits 0 when the audit passes and 2 for bad input. Keyless units appear in `audit.unacknowledgeable` to explain why the run is held.

- Capture keyframe bodies from imported and adopted stylesheets. Cross-origin sheets, including cross-origin `@import`, still give no body. Shadow-root stylesheets remain out of scope.

- **BREAKING:** The PR gate now fails when an image's chosen source changes: a different
  path or query string (including build-ID or cache-busting query strings), or a different
  cross-origin URL (including CDN host changes). Same-origin sources are recorded as
  path + query, so comparing hosts with the same image path and query does not fail.
  Capture also records referenced keyframe bodies; recommend `--pixels` for reached font-face changes.
  See Migration step 10.

- **BREAKING:** When a side's served-CSS record is missing, old or unreadable, `reach` in report.json and
  the report API result now omits `counts`, and omits `rules` when none could be listed, instead of
  publishing zero counts that read as "no changed CSS". It keeps `ledger`, `complete: false` and the named
  gap with its fix. The report.md summary line says "not every changed rule could be listed" instead of
  zero rule counts. The `styleproof-diff --json` gate receipt keeps its counts. See Migration step 9.
- report.md, report.html and the PR comment say gate outcomes in plain words instead of trust-state codes or the `base-capture-failed=false` flag. The codes stay in report.json, commit statuses and Action outputs.

- Document the #1330 rename-in-place limit when equal-length renames and shifts have indistinguishable captured positions; pairing behaviour is unchanged.

- Action comment footers name the remedy for their mode without repeating baseline details.

- Two renamed sibling labels no longer read as one element removed and one added. The content-shift
  pairing matched an old and a new label of the same text length as one shifted element. With own
  text captured (`captureText`), such a pairing is now dropped when it reads as a rename in place:
  the text differs, each of its paths holds the same tag, class and component on both sides, every
  sibling list from each path's parent up to the root holds the same child paths and shapes on both
  sides, and no other match shifts an element onto the old path or moves the element at the new
  path away. A single sibling inserted or removed beside either element or any of its ancestors,
  in any of several lists that share a path pattern, still pairs the shifted elements as before. When
  renames combine with an insertion and a removal in the same list, a reorder, or a move to another
  list that shares the path pattern, the evidence fits both readings: the content layer may now show
  renames in place, and certification can differ from before in either direction. The same pairing
  feeds certification, so a style difference between two renamed labels (an active item styled
  without a class change) is no longer certified as a restyle of the wrong element.
- Each change section of the report says a fact once. The plain-English summary now sits above the
  before/after crop, and the raw property list that repeated it is removed; exact values stay in
  the folded table. A section heading is the selector and what happened, for example
  "button.nav-item · 5 elements restyled". A crop caption only labels its two sides. A `Crop omitted` note is one
  short sentence with the budget detail once at the end, and the advisory content blurb is one
  sentence. `propertyGlanceLine` is no longer exported from `dist/report.js`.
- The report writes screenshots for reviewable style changes before advisory content changes.
  Before, `--include-content` could spend the whole crop budget on advisory crops, and every
  style change then read `Crop omitted`.
- The **What changed** rows in the PR comment name more of the change. Elements with the same
  name and the same change share one entry marked `×N`, a row names up to five entries (was
  three), and a property with no plain-English rule reads as `line-height 42px → 52px` in place
  of a bare `+1 more`. `report.json` digest elements gain an optional `count`.
- `defineCrawlCapture` accepts `productState` (an identity, or a function of the discovered link), so each crawled
  page can carry product-state identity. Before, only a crawl's `variants` or `liveStates` entries could declare
  one; the crawled page itself could not, so a crawl with neither — such as the `styleproof-init` template for
  non-Next apps — always reported its pairs as _Product-state identity unproven_.
- `ProductStateIdentityError` can no longer be extended: the class is non-extensible, so adding a static property
  or swapping its prototype with `Object.setPrototypeOf` fails (a `TypeError` in strict mode). Subclassing it with
  `extends` still works.
- Change Reach joins changed class-token occurrences with paired element class-list deltas (J3).
  Only absence from every captured element on the occurrence's own side, with no known capture omissions, reads `never-rendered`;
  any token presence stays `unknown`, including class-preserving refactors and unpaired elements.
  Version-2 capture omission facts cover volatile/ignored regions, html children outside head/body,
  omitted head content, route-announcer light-DOM author children, object/embed documents and open/closed author roots verified through CDP when captureReach is enabled. Version-1/missing facts,
  older version-2 maps without document-boundary verification, unmatched surfaces and changing self-check facts keep absence unknown. Framework exemptions are shared. Captures record no per-occurrence render provenance. Ordinary
  prose is skipped. Only positive class values can lower J2, never upgrade it. A token-role allow-list grants
  explicit roles to class attributes / `.className =` values, bare helper arguments and their array
  elements/object keys, ternary results and logical RHS values recursively inside positive roles,
  classList.add arguments, replace's second argument, supported framework bindings and known cva class values.
  Non-helper/optional/non-null/generic calls, tagged templates, binary/relational operands, lookups,
  case labels, arrow bodies, unary/void expressions and ordinary assignments remain J3-only, as do
  query/removal/toggle classList arguments, dataset/data-class and vocabulary-only candidates. Comments
  do not change roles. The role reader reuses the existing lexer and a bounded bracket/work stack, with
  no new runtime dependencies. Unknown expressions stay J3-only; unreadable brackets and depth
  limits name the unmeasured remainder. A regression pins runtime dependencies to pngjs only. Findings stay warn-only at both levels, with
  bounded detail and full counts. Whole replacement hunks match ordered token values plus role/slot,
  preserving unchanged arguments when constants move to other lines; pure additions/deletions retain
  occurrences. CSS escapes, simple Vue/Svelte bindings, Solid classList keys, nested templates and cva
  variant values are supported. Fragments and unresolved explicit contexts get scoped gaps. Template
  depth limits always cover the capped template through EOF, even outside class contexts. JSX values
  use decoded spelling; encoded component markup and escaped dynamic templates stay unmeasured.
  Inherited type mode keeps annotations, nested generics/tuples/conditionals, aliases/interfaces,
  return types and assertions non-explicit, including generic constraints/defaults. Runtime
  initializers, parenthesized arrow returns, ASI statements and case-expression blocks keep positive class values.
  Angle matching stops at statement/operator/declarator boundaries; opaque TSX generic prefixes use
  the existing TS lexer in J3. Both-direction oracle tests pin type negatives, runtime positives and separate hidden/gap counts.
  Compact type closers separate initialization, ASI declaration starters resume runtime discovery,
  and runtime compact comparisons remain operators. Capture, report assembly and Markdown escaping avoid unbounded argument spreads on multi-megabyte inputs. Unresolved explicit contexts collapse to one gap per file and side with a distinct occurrence count and ten sampled ranges, preserving exact internal range evidence and the existing report budget.
  Unsupported lexical forms may still omit occurrences and gaps, a documented checking limit. Bracket caps discard
  the unfinished statement back to the previous top-level semicolon, preserve earlier
  statement roles, and cover the unread remainder through EOF where class-role analysis runs. Template depth
  gaps remain unconditional, and flat else-if chains do not consume nesting depth.
  Source positions, template walks, hunk matches, scoped gaps and negative joins are indexed.
  Omission facts remain opt-in, preserving default capture output. Plain `{ class: 'economy' }`
  properties remain explicit for Vue h() props, a documented data-object/type/name ambiguity;
  aliases and data flow remain unsupported. The corpus checks base removals too (#1001).

- Change Reach counts forced `:checked`, `:disabled`, and `:placeholder-shown` matches
  on compared elements when the capture recorded the layer and a compared owner.
  Exact form-state probes remain available with layer metadata present, including inside
  selector functions and when an ignored candidate prevents the relaxed probe from proving reach.
  Only top-level form-state tokens are relaxed.
  Form-state permission is per map, not per owner; the fingerprint misses state changes
  made by script and reverted within the tracking window, as with action states.
  Omitted form layers do not establish forced reach; unlisted pseudo-classes stay outside.
- Action runtime installation and context lookup failures now replace earlier approval with a
  terminal failure status requesting a re-run, even when the runtime could not be built (#1284).
- Script reach keeps anonymous app scripts that contain a StyleProof sourceURL marker as string data.
- Script reach excludes Playwright bindings, clock scripts and StyleProof init scripts and reads.
  App anonymous and eval scripts, including ones containing a sourceURL marker as string data,
  stay named unmeasured.
  Discarded copies of recognised injected sources no longer create timing-dependent self-check gaps.
- **BREAKING — ships in 10.0.0 (#1283):** Completed review-gate, migration, and
  `require-approval: true` runs no longer fail the job on unapproved changes.
  Require the `StyleProof` status check (`status-context`) in branch protection
  or a ruleset to block merges; approval turns that status green without a job re-run.
  Boolean `blocking` values remain accepted and no longer affect the job conclusion.
- Script reach maps relative sources above the URL root in production bundles when
  each source includes its own `sourcesContent` entry and `sourceRoot` is absent or
  relative. Only escaping `..` segments are dropped; `sourceRoot` itself cannot clip.
  Clipped keys require a regular local project file inside the real project root
  whose SHA-256 matches that source's embedded content. Only clipped original files
  are read, synchronously and locally, with an 8 MiB cap. Missing project files,
  hash mismatches, symlink escapes and colliding keys read unknown.
  Clipped keys must match the file's canonical on-disk path relative to the project
  root; case aliases and symlinked path components read unknown, even within the project.
  Remote captures without matching project files cannot map clipped sources. Non-clipped URL
  handling stays unchanged. Tab, LF and CR no longer hide URL traversal.
  Source and sourceRoot also trim edge ASCII controls and spaces and normalize
  backslashes before classification, so padded absolute paths resolve project-relative.
- Force `:checked`, `:disabled`, and `:placeholder-shown` on applicable form controls,
  including sibling and ancestor effects. Captures record `stateLayers` and applicable
  owners in `stateTargets`; unmatched layers remain uncompared, and owners whose resting
  applicability changed do not produce false form-state drops. Hidden inputs are excluded.
- Form states have an independent `maxFormStateScanWork` allowance (default 32,000),
  separate from hover/focus/active. They add at most two forced reads per qualifying
  control plus baseline/check work, using resolved nodes, shared baselines/counts, and
  overlapped resets. For the same targets and scope, their three charged scans per
  control fit whenever the legacy sweep's four fit under equal allowances. Screenshots
  add three layers (`checked`, `disabled`, `placeholder-shown`) even when a layer has no
  qualifying control, keeping pixel comparisons paired. Resting drift discards form
  evidence rather than certifying it. Placeholder forcing is limited to supported types.
- Forced form screenshots participate in selective reuse and stale capture cleanup.
  Empty form layers copy the resting PNG. Matching form allowance/shared-baseline
  omissions on both sides preserve legacy certification through explicit
  `stateLayerOmissions`; one-sided layers and drift/read failures remain uncertified.
  An unavailable shared baseline skips the form sweep, and isolated form Typed OM
  proof cannot erase legacy evidence. Invalid input types follow the browser's text fallback.
- Add opt-in `mediaStates` to surface definitions, `defineStyleMapCapture`, and
  `defineCrawlCapture` for dark/light color schemes, print/screen media, and forced
  colors. Base surfaces and explicit variants gain separate captures; live states,
  recipes, and popup discovery are not multiplied. Capture metadata records the
  emulated features. Omitted features and shared-page resets preserve starting
  browser-context media settings. Undeclared media conditions emit one advisory
  warning per runner process without writing temporary markers,
  including `prefers-contrast` (which is not emulated). Default capture keys and
  counts stay unchanged (#1295). Print emulation also stays active at document load
  during script-reach self-checks across data URLs and cross-origin navigations.
- Review-gate runs revalidate approval before comment and status writes, then check again
  after ticked comments and approval-dependent success statuses. Validated re-ticks use
  their current receipt and attribution; withdrawals require sign-off again (pending for forks).
  Only proven supersession suppresses delivery: unreadable ownership or a missing comment
  ends with a terminal non-green status. User receipt permission errors grant no ownership.
  Bounded re-check exhaustion clears the box and requires fresh sign-off. Reconciliation
  edits the live comment's existing approval controls without full-body environment values.
  The residual read-to-write window remains because GitHub has no compare-and-set (#1296).

- Capture and CI browser installation prefer the project's Playwright over a global copy on PATH (#1259).
- Config-loading children suppress Node's generated-config module-type and type-stripping
  warnings in CommonJS projects while preserving other warnings and user `NODE_OPTIONS` (#1258).
  The TypeScript policy loader no longer runs with `--no-warnings`, so a config's own
  warnings now reach stderr.
- Failed or skipped captures now reach the Action and set a terminal failure status without
  changing the PR comment; cancelled and timed-out runs request a re-run instead of leaving
  pending or an earlier green/red verdict standing (#1263, #1264, #1265). The optional
  `capture-outcome` Action input defaults to `success` for existing callers.
- Generated workflows cancel superseded PR capture/report jobs without cancelling branch
  storage publication or pruning. Late deliveries preserve a newer report comment, and
  failed runs preserve a proven later run's status on the same commit (#1266).
  Every comment and status delivery honours review pending's supersession result.
  Cross-run comment receipts trust only `github-actions[bot]`; same-run attempt
  receipts still accept bots or verified repository writers. With a personal-access
  or App token, cross-run ordering relies on the status receipt. Failed captures skip
  status writes only when the PR is proven closed or its head moved; PR lookup errors
  warn and still write failure. Captures awaiting workflow
  approval get a distinct unapprovable failure description.
  Run `npx styleproof-init --upgrade` to refresh existing single and split scaffolds.

### Changed

- The reusable `styleproof-approve-reusable.yml` approve job and `pr-body-reusable.yml` validate job stop after 5 minutes (`timeout-minutes: 5`) instead of GitHub's six-hour default.
- Change Reach says matched in reports, headlines and CLI gates, and renames the section to "Changed but never matched". The `report.json` why strings now say "which matched a captured element" and "no matched rule references it". A matched rule whose declarations lost the cascade, or changed no computed value StyleProof records, in every captured state still reads reached (#1238).

### Added

- J2 joins changed source ranges against navigation-window execution, using the
  compared base maps' SHA, captured project-root prefixes and source-content hashes
  (#1000). Exact token starts separate live operands from unopened branches;
  punctuation, ambiguous lexical boundaries and unmapped text supply negative
  evidence only. TypeScript assertions and generic headers cannot swallow later
  expressions; embedded TypeScript declarations and Astro scripts retain their
  dialect. Balanced, bounded context names function, arrow, method and constructor
  defaults, including nested, multiline and whole-line template initializers.
  V8 generator creation cannot prove body entry, so any otherwise-ran change in a
  file whose raw text contains a generator-like pattern stays unmeasured, including
  code outside a generator and files with no generator. Raw yield words also flag;
  bounded header patterns accept Unicode/escaped, numeric, quoted and computed
  keys (including braced escapes with arbitrarily many leading hex zeros and quoted
  CR/LF/CRLF/U+2028/U+2029 continuations), comment gaps, optional
  methods and generic constraints across newlines. No-yield generators with computed
  keys or generic lists above the 512-character bound remain a named residual.
  Regex-literal attempts are capped at 4,096 characters; failed slash-start
  attempts cut off before a line terminator retain negative-only evidence for the
  remaining line, including in template and JSX-tag scans. Long division lines
  may also be over-flagged.
  Cached gaps and bounded checks keep large-file scanning linear. Matching raw
  multiplication, strings, comments, regex bodies and templates intentionally flag. Quoted tokens stop at a line
  terminator; an unterminated quote is one character. Capture notes name this and the other V8 and
  source-map residuals. Git reads have named 60-second deadlines; missing evidence,
  empty lines, line-ending edits and unjudged paths stay named on both revisions.
  Report budgets prioritize style findings and bound J2 units, gaps and path lists
  with explicit omission counts. J2 stays warn-only under both levels; execution
  alone never proves rendering, and corpus J3 prototypes never corroborate it.

- Opt-in `captureScriptReach` stores navigation-window V8 block evidence at original-source anchors, content hashes and project-relative keys. Missing maps/shared coverage stay unmeasured; read failures and self-check drift become unknown. Evidence notes name expression-evaluation and throwing-expression residuals. Absolute bundler paths are root-validated/redacted, app-only mapping and script counts have deterministic caps, and Playwright injected scripts are excluded; no git-diff join or verdict change is included (#999).

- Report CI queue and execution time per run attempt with `scripts/ci-stat.mjs` (#1124).

- Opt-in `compare --capture-base` captures missing bases in temporary detached worktrees (#1152).
  During base install/capture, compare ignores SIGINT/SIGTERM and follows the child; Ctrl-C (process-group SIGINT/SIGTERM) exits 130/143 after cleanup. Compare-only SIGTERM is ignored, so container/systemd stops that signal only PID 1 wait for the child or escalate to SIGKILL. Interrupts at other moments, SIGHUP, SIGKILL or crashes can leave `<repo>/.worktrees/styleproof-base-*`; the next `--capture-base` removes only hour-old, current-user scratch dirs with confirmed dead owners. The nested base checkout can inherit head root files through Node module resolution, postcss/browserslist config or pnpm workspace detection when the base lacks its own. The flag rejects two explicit directories.

### Fixed

- HTML report tables scroll in their own boxes on narrow screens, with scroll-edge shadows, natural code wrapping and native overflow-only keyboard focus in Chromium and Firefox. (#1285)

- Show the selected Playwright config path in capture validation errors instead of the deleted temporary wrapper.

- Render generated property line breaks in HTML reports instead of showing literal `<br>` text (#1286).

- Bind carried-forward approvals to the reviewed diff and trust state (#1262). Approvals recorded before upgrading do not carry forward to a re-run; tick again once. Repositories that copied `example/styleproof-approve.yml` or pin the reusable approve workflow separately from the Action must update it with the Action, or re-runs after a tick will not keep the approval.

- Keep failed or unfinished StyleProof runs blocked when the approval box is unticked and ticked again, preserving existing failure diagnostics while revoking old receipts during in-flight re-runs (#1261).

- Load TypeScript config in CommonJS projects as ESM (#1248). On Node 22.13.0,
  a config whose own body starts running and then throws is evaluated only once,
  without misleading TypeScript loader advice.
- Permit runtime-compatible mixed spec/ad-hoc design comparisons as diagnostics; refuse mixed-pair trusted-SHA certification while preserving strict checks and certification for two ad-hoc or two spec bundles (#1244).
- `./node_modules/.bin/styleproof capture` now finds project Playwright when
  `node_modules/.bin` is absent from PATH (#1247).

- Ignore unrelated JSON files in capture directories when comparing and reporting (#1245).
  Maps saved with `saveStyleMap` without `<key>@<width>.json[.gz]` names are now ignored.
- **BREAKING (#1246):** Config discovery stops at unsafe POSIX parents and searches only the start folder in Windows non-git projects. Previously loaded configs no longer load in these cases:
  - Root container jobs with a working-directory below a runner-owned checkout: run from the folder that holds the config, or correct checkout ownership.
  - Umask-0000 / world-writable checkouts run from a subfolder: run from the folder that holds the config, or remove world-write permission.
  - Windows non-git projects run from a subfolder: run from the folder that holds the config.
  - Any parent owned by another non-root user: run from the folder that holds the config, or correct ownership.

- Change Reach no longer claims every changed served CSS rule matched (0) when no served rule changed. Strip, section and summary name changed stylesheets no capture served as not checked under both levels; `changeReach: 'gate'` does not hold them until the #934 join exists. ADR 0009 corrected (#1240).
- Change Reach records served-rule reader failures as ledger unknown instead of failing the capture (#1239).
- Config discovery reports searched package roots with consistent real paths and deduplicates symlink aliases (#1236).
- Change Reach recognises identical custom-property declarations moved into merged rules only when every map on each side declares them for the selectors (#1232).
- Change Reach fails closed on ambiguous unquoted stylesheet URLs and escaped `url()` names in every read stylesheet, preventing hidden font references (#1230). Benign escaped URL arguments retain their existing keys and hashes; the ledger remains version 2; escaped selectors and strings elsewhere are unaffected.
- Change Reach resolves font families set through custom properties by unioning all candidate values, with conservative guards for substitutions that can join family names (#1224).
- Change Reach reads `@font-face` and `@keyframes` names from literal `font` shorthands and from `font`/`animation` values with functions or comments; `var()` in `animation` values, `env()`, `attr()`, `ident()`, `--name()` custom functions and escapes still fail closed (#1224).
- Match Change Reach `@font-face` family references ASCII case-insensitively, so a changed face used by a rendered rule with a differently cased family is reported `blind-channel`, not `never-rendered` (#1225).

- **BREAKING (#1223):** Change Reach leaves browser-owned stylesheets (user-agent shadow `<style>`, for example inside `<details>`) out of the served-rule ledger, so pages with two or more `<details>` elements now capture. Pages with a `<details>` element no longer list that browser sheet in `reach.sheets` or its `:host` rules in `reach.rules`; recapture their bases after upgrading.

- **BREAKING (#1215):** the destructive-action guard also checks a normalized copy of every label source (format and default-ignorable characters stripped, NFKC, middle dots as separators), and digits or underscores now delimit action words, so labels such as Sign + U+2062 + in, De + soft hyphen + lete, fullwidth Ｄｅｌｅｔｅ, `Remove3`, `3Remove` and `_Delete` are unsafe. The new boundaries apply to every source, including `name` attributes, so snake_case names such as `send_email` are unsafe too. `We’re starting` stays clickable. Previously clicked controls may now produce unsafe skips; acknowledge them with a reasoned `incompleteUiExclude`.

- **BREAKING (#1217):** the destructive-action guard also reads open shadow roots, CSS `::before`/`::after` generated text (including mixed content with preserved word boundaries, independent alt text and strings, `attr()` values or fallbacks, `counters()`/`symbols()` strings and custom quotes), `aria-labelledby` targets inside labels and labels of form-associated custom elements. A control whose subtree, label targets and open shadow trees together exceed 200 elements fails closed. Closed shadow roots remain unreadable.

- Seed CI dependency and Playwright browser caches only on default-branch pushes; pull requests restore without saving (#1211).
- Shard unit coverage across three runners with an 80% merged line-hit floor; retain the local unsharded 40% floor. Separate thresholds preserve comparable headroom because Node's unsharded range merge under-counts covered lines (#1210).

- **BREAKING (#1212):** discovery and live interaction recipes check every label source independently, including hidden text, associated label elements, referenced labels, values and image descriptions, plus space-joined text nodes and descendant label references. Safety checks fail closed above 100 attribute-bearing descendants or 20000 characters in any source. Previously clicked controls may now produce unsafe skips or recipe refusals. Forms and selects retain their single-label check. Re-capture bases if popup numbering changes; acknowledge crawl skips with a reasoned `incompleteUiExclude`.

- **BREAKING (#1143):** discovery refuses submits and side-effect verbs. Recipe labels/stateKeys such as `saved`, `submitted`, `cancel-dialog`, and `Confirm modal` throw `StateRecipeError`; rename them to describe fixture state. Crawl records `unsafe-control` skips for submits and Save/Cancel/Send/Confirm; acknowledge exit 6 with a reasoned `incompleteUiExclude`. Popup capture refuses side-effect labels; re-capture the base to align renumbered `popup-XX` IDs.
- **BREAKING (#1206):** discovery and state recipes also refuse Tick, Merge, Sign in/up, Log in, hyphenated Sign-out/Log-out, Authorize, Restart, Reboot, Recover and Restore labels (with inflections); crawls that clicked them now record `unsafe-control` skips (exit 6 unless acknowledged in `incompleteUiExclude`), and recipe labels/stateKeys using them throw `StateRecipeError`. Refresh stays clickable. A login wall whose button reads Sign in or Log in now also records a `destructive-label` skip, so a blind crawl that used to exit 5 (incomplete-auth) exits 6 unless the surface is in `incompleteUiExclude`.
- **BREAKING (#1208):** the side-effect guard now treats Unicode hyphens and dashes, non-breaking and zero-width spaces, underscores and spaced hyphens between words as separators (so `Sign‑in` and `Log–in` are refused), and also refuses Log on/Logon, Signing in/Logging in, Untick, Unmerge, Re-start and Re-store; crawls that clicked these now record `unsafe-control` skips (exit 6 unless acknowledged in `incompleteUiExclude`) and recipe labels/stateKeys using them throw `StateRecipeError`.
- Share tighter generated-ID rules between inventory and capture, preserving authored IDs; maps
  captured before this fix may show affected elements as moved once (#1154). The ten-character
  hex threshold preserves IDs such as `facade01`, but random hex IDs of 8–9 characters now key
  the path. Legacy Radix, MUI and React Aria counter ids with derived suffixes (`radix-12-trigger-account`) are rejected too.
  React colon, guillemet and underscore tokens at the start or after a `-`/`_`/`:` (Zag) separator
  accept any identifier prefix and are rejected, including server H suffixes (`_appR_0H1_`).
  Bare tokens and colon/guillemet tokens with separator-ending prefixes are also rejected
  when embedded; `section:main-ref:x` is rejected, as on main. Ambiguous embedded forms
  `a:bar2:b` and `cell_r_1_c_2` stay authored. Vue/Solid counters in colon-delimited
  segments are rejected; Vue derived IDs such as `v-1-2-custom` stay authored as on main.
- Describe captures without product-state identity as having no product-state declared (#1151).
- Keep interpolated setup URLs/values and live state-recipe labels out of errors (#1144).
- Explain shared chrome as a change on every surface base that renders the element; name landmarks only for landmark paths (#1150).
- Count folded size/position rows and keep their values in report property details;
  crops with folded geometry now render collapsed, and surfaces differing only by
  folded geometry no longer group as identical (#1140).
- Omit overlay text and popup copy from maps and popup identities when `captureText: false` (#1142).
- Show restyles on content-shifted elements using the certifier's pairing in reports (#1141).
- Record and warn when settling times out with requests in flight (#1139).
- Scope each HAR to one capture (load, self-check, screenshots, popups) or detection; drain late responses for up to 2 s (#1138).
- Drain timed-out surface work before reusing its page in crawl and auto-width sweeps; stop the sweep if it stays active, while own-page timeouts remain tolerable (#1137).
- Keep workflow_run default-branch captures under the checkout SHA instead of the PR head (#1136).
- Keep CSS-only hover and focus states through state-recipe capture and self-check (#1134).
- Miss stored-base restores when the colocated harness changes, without changing base/head comparability; existing stored bases miss once (#1135).
- Honour `comment-marker` in approval workflows, including selection of the matching report artifact (#1148).
- Review runs set the status pending before processing, so a failing re-run cannot keep an
  earlier success; errors before a verdict set failure. Cancelled re-runs now set failure
  with a re-run description (#1146, #1264, #1265).
- Later-attempt receipts need a bot or repository write permission, so read-only members and
  collaborators cannot suppress delivery; reviewer ticks wait for the run (#1147).

### Security

- Refuse a parent folder's config file when the file itself is world-writable or owned
  by another non-root user, matching the folder check; the stat-only warning names it (#1275).
- Refuse approval re-runs started by anyone other than the original ticker in both
  the reusable and example approval workflows (#1204).
- Bind carried approvals to successful approver runs and PR/SHA artifacts; require `actions: read` (#1145).
  Re-tick legacy approvals; unticks, failures, artifact expiry, and changed rerun actors revoke carry-over.
- Remove map-store tokens from generated capture steps; private branch storage recaptures base (#1145).
- Bind enforcement sign-off statuses to the gate's successful default-branch
  comment run triggered by the approver (#1149).

## [9.0.0] - 2026-10-29

> **StyleProof 9.0.0: stable keys and stricter gates**
>
> This is the 9.0.0 major. Surface, width and nav keys that collided or
> shifted now stay stable, the visible-structure gate covers the whole
> document, a relative `replayUrl` without a `baseURL` fails the capture, and
> the unread `mapStore.token` key is gone. Generated workflows move to the
> `@v9` Action, ancestor baseline reuse counts every change unless roots are
> declared, non-PR reports move to `run-<run_id>/`, and Node 22.13 is the
> minimum. Opt-in Change Reach records served CSS rules, names changed rules
> no captured state rendered, and can hold the verdict on those gaps. Capture,
> diff and report work is faster through shared snapshot baselines, fewer browser
> round trips and cached map and screenshot reads. Report artifacts share one
> `report-max-bytes` budget (default 2,000,000 bytes), with explicit omission
> and overrun notices. Several of these changes affect what an existing
> baseline holds, so an unchanged
> page can need review against an 8.x baseline. Upgrade, re-capture
> the baseline once, then update any committed keys named below.

### Migration

1. Install `styleproof@^9` and run `npx styleproof-init --upgrade`, which moves
   the generated workflows to `@v9`. Change any hand-written `@v8` Action or
   reusable-workflow pin to `@v9`: the Action runs its own copy of StyleProof,
   so an `@v8` pin keeps the 8.x gate. Run `npx styleproof-init --check`. Then
   re-capture the baseline with 9.0.0. Under `--storage branch`, the
   `publish-base` job does this when the upgrade merges to the default branch.
   Until then, an 8.x base map can make an unchanged page need review for the
   reasons in steps 2 to 8, 13, 15 and 18.
2. **Colliding Next.js route keys (#919).** A project with both
   `/blog/[slug]` and `/blog/slug` sees `blog-slug` removed and a suffixed key
   added. Re-capture, and replace `blog-slug` wherever a committed list or
   acknowledgement file names it.
3. **Hash-router surface keys (#916).** A crawled `/#/settings` surface moves
   from `index-N` to `settings`. Re-capture, and replace `index-N` keys for
   hash routes in crawl `expected` / `exclude` lists and in acknowledgement
   files such as `styleproof.product-state.json`. Rendered hash-router nav links
   (#946) are now surfaces too; add their route keys to crawl `expected` lists.
   A `defineCrawlCapture` root that lands on `/#/home` also moves from `index`
   to `home`; replace that root key in `expected` / `exclude` lists and
   acknowledgement files. Hash routes with and without a trailing slash stay
   distinct; if your app treats them as aliases, render one canonical link or
   use `defineCrawlCapture`'s `match` option to select one form.
4. **Crawl surfaces that were duplicates (#880, #884).** A crawl no longer
   captures an in-page `#anchor` jump (`docs-2`) or a reordered query string
   as its own surface, so those keys show as removed. Re-capture, and delete
   those keys from crawl `expected` lists.
5. **Non-Latin nav labels (#883).** Id-less nav labels with no ASCII letters
   or digits no longer merge under one key such as `tab:`; each keeps its own.
   Re-capture, and replace the merged key in committed inventory
   acknowledgements.
6. **Detected breakpoints (#888).** Breakpoint detection now reads more media
   sources and resolves `em`/`rem` at 16px, so a surface without `widths` can
   gain or move a `@width` capture. Re-capture, or set `widths` on the surface
   to keep the old sweep.
7. **Live regions (#903).** A base map captured under the old rule can flag a
   second, out-of-phase live region as head-only volatile. Re-capture.
8. **Visible structure below the first screen (#915).** A visible element
   added or removed anywhere in the document's scroll height now needs review.
   Maps missing `viewport.documentHeight` treat the driven document bottom as
   unbounded. Re-capture so the maps record the document height; see step 15
   for the separate screenshot bounds.
9. **Relative `replayUrl` (#918).** A relative `replayUrl` with no `baseURL`
   now fails the capture. Set `use.baseURL` in the Playwright config, or start
   the glob with `**`. With a `baseURL` set, failing data requests the old
   matcher missed are now named and block the residue gate. Fixture those
   requests, or acknowledge intentional failures in
   `styleproof.data-residue.json`. A glob-free `replayUrl` such as `/graphql`
   now matches the whole URL, so it no longer matches `/graphql?q=1`. If you
   relied on substring matching, use a Playwright glob that covers the requests
   you mean (for example `**/graphql**`), and remove residue acknowledgements
   for endpoints now outside it.
10. **`mapStore.token` (#921).** A typed `styleproof.config.ts` that sets
    `mapStore.token` fails type-check. Delete the key; map-store auth comes from
    `STYLEPROOF_MAP_STORE_TOKEN` or the checkout's credentials.
11. **`mapStore.gitTimeoutMs` (#921).** A config that set
    `mapStore.gitTimeoutMs` lower than its git calls take now times out; it was
    ignored before. Raise it, or remove it to get the 120000 ms default.
    `STYLEPROOF_MAP_STORE_GIT_TIMEOUT_MS` still wins over it.
12. **Surfaces named like `Object.prototype` keys (#882).** A blocked surface
    keyed like `constructor` now fails closed with exit 6, as any other blocked
    surface does. Make its setup deterministic, or acknowledge it explicitly
    with `crawl.incompleteUiExclude` / `--incomplete-ui-exclude`.
13. **Forced-state and resting margins (#914, #886, #951).** A
    `:hover`/`:focus`/`:active` margin change, or a balanced resting margin change
    with an unchanged rectangle, that the old filter dropped is now reported,
    so a run that passed can now need review. Review the change. An `auto`-centred
    margin row against an 8.x baseline clears once the baseline is re-captured
    (step 1).
14. **Ancestor baseline roots (#826, PR #927).** With no roots declared, every
    changed path now counts as capture-relevant, so ancestor baseline reuse
    fires less often. To keep the old behaviour, declare
    `ancestorBaseline: { roots: ['src'] }` in
    `styleproof.config`, or set `STYLEPROOF_ANCESTOR_BASELINE_ROOTS=src`. Add
    every other directory or file that changes how your app renders, not only
    `src`.
15. **Nested-scroller visibility (#920, PR #928).** An added or removed element
    now counts as visible if its driven `rect` is visible against the driven
    bounds, or its `screenshotRect ?? rect` is visible against the screenshot
    bounds, so the
    gate is never laxer than before and more of them need review. A map with
    missing or invalid `viewport.screenshotHeight` treats the screenshot bottom
    as unbounded (fails closed). Re-capture the baseline.
16. **Non-PR report paths (#878, PR #930).** Non-PR runs publish their branch
    report under `run-<run_id>/` instead of `pr-<run_id>/`. Update anything that
    reads non-PR report paths on the report branch; PR paths (`pr-<number>/`)
    and artifact names are
    unchanged.
17. **Node 22.13+ (PR #933).** Node 18 and 20 are no longer supported. Move
    local and CI Node to 22.13 or later, then run `npx styleproof-init --upgrade`
    to refresh the generated capture workflow.
18. **More pseudo-elements (#979).** Maps now hold `::first-letter`,
    `::first-line`, `::backdrop` and `::file-selector-button` layers, and
    forced-state reads now include `::placeholder` and `::marker`. Against an
    8.x baseline, a page that styles one of these shows it once as a change.
    Re-capture the baseline. Older maps still load and diff.

### Added

- `report-max-bytes` Action input caps uploaded `report.html`, `report.md` and `report.json` together (default 2,000,000 bytes); `styleproof-report --html-max-bytes` caps standalone HTML (#1127, #1172).
- **`changeReach: 'gate'` holds the verdict on never-rendered CSS changes (#997).**
  The default `'warn'` preserves verdicts, exit codes and diff CLI output. Opt-in
  gate holds never-rendered, unmeasured or blind-channel J1 changes and J1 ledger gaps,
  including missing or unscoped legacy ledgers: recapture with `captureReach`. Certify mode
  fails with `CERTIFICATION_FAILED`; review-gate and migration need approval via
  the existing Approve box; advisory stays non-blocking for reach findings.
  Both comparison CLIs exit `1` when reach holds the run. The gate diff receipt
  gains `reach: { level, ledger, counts, blocking }`; report reach gains `level`
  and `blocking`. J2/J3 and the not-yet-built changed-stylesheet join remain
  warn-only and keep the report **Reach incomplete**.
- **"Changed but never rendered" report section (#996).** When captures carry a
  `captureReach` ledger, the report lists each changed CSS rule no captured state
  rendered: its rule, the at-rules that gate it, and the served stylesheet. It
  also adds a one-line reach status under the headline and `reach` to
  `report.json`. Outside-only changes stay `unmeasured`, with their own count
  and detail table, including in bounded reports and gate CLI summaries.
  The status never claims "Reach complete" yet, because
  render-code reach is not measured. The verdict does not change. Reports from
  captures without a ledger are unchanged.
- **Change Reach J1 drives the reach corpus (#995).** The corpus records
  `captureReach` ledgers and runs the production J1 classifier, with checks for
  missing, partial or non-deterministic reach evidence.
- **Change Reach J1 classifies changed served CSS rules (#1056, #995).**
  Across captured surfaces and widths, each changed rule is classified as
  `reached`, `never-rendered` (with the at-rule condition that kept it hidden),
  or `blind-channel`, after checking every distinct served body. Added bodies
  are checked on head and removed bodies on base; route-specific bodies are
  compared separately so one route cannot hide another's change. A changed
  custom property must reach every consumer,
  including through aliases. A changed `@keyframes` or `@font-face` is a blind
  channel when a rendered rule references its animation or font family, because
  computed styles do not hold those bodies. A changed `@property` is a blind
  channel when a rendered rule reads it outside a custom-property alias, or
  declares it, otherwise never rendered. A changed token that no served rule
  reads outside a custom property, or that only feeds unread aliases, is never
  rendered instead of reached. Ledger rules gain `aliases`.
  Ledgers carry `version: 2`. A map whose ledger lacks it (recorded before
  aliases), or any map without a ledger, classifies nothing (`ledger: 'missing'`).
  Unreadable stylesheets leave the ledger `partial`; readable rules are still
  classified, but that is not proof of complete reach. `var()` references are read
  past comments and in any case, and one whose name cannot be parsed fails the
  capture as reach unknown.
- **Served-rule ledger for Change Reach (#991).** `captureReach: true` (in
  `defineStyleMapCapture` or `captureStyleMap`) records every served CSS rule
  in `StyleMap.reach` and marks the ones that matched an element while the map
  was read, forced states included. This is the evidence Change Reach (#934)
  uses to name a changed rule that no captured state rendered. Off by default.
  Enabling `captureReach` alone leaves diffs, verdicts and exit codes unchanged
  with the default `changeReach: 'warn'`. For a direct `captureStyleMap` call,
  arm `trackServedRules(page)` before navigating and pass it as `servedRules`.
  Otherwise linked stylesheets are counted
  `unreadable`. New exports: `trackServedRules`, `ServedRule`, `ServedRules`,
  `ServedRuleTracker`.
- **Change Reach counts only compared elements (#993, #1077).** A rule matched only
  inside shadow DOM, an iframe, or an ignored or volatile region now reads
  `unmeasured` rather than reached. `reach.scope: 'compared'` marks scoped
  ledgers; ledgers captured by the earlier unreleased #991 code read as
  missing and must be re-captured. Matches under `@scope` or `@container`,
  shadow selectors, and ownerless constructed or imported sheets on pages
  with author shadow roots remain conservatively unmeasured; browser-owned
  shadow roots in form controls and media elements do not count. Uncaptured
  pseudo-elements such as `::selection`, `::-webkit-scrollbar`, `::highlight()`
  and `::cue()` record outside matches. So do pseudo-classes whose state the
  capture does not fingerprint (`:invalid`, `:indeterminate`, `:popover-open`,
  `:open`, `:defined`, `:dir()` or any unlisted one), chained pseudo-elements
  (`::before::marker`), and forced states on pseudo-elements other than
  `::before`, `::after` and `::placeholder`. If the DOM tree, attributes, checked
  state, field emptiness, text presence or URL fragment differ between the
  start and stop of tracking, every match records outside. Full-page geometry
  expansion restores exact inline style attributes, so inline-styled scrollers
  do not spuriously mark compared rules unmeasured. Never-rendered
  token consumers take precedence over outside-only consumers regardless of
  key or property order. Direct tracker callers now pass the required compared
  paths to `stop(ownCss, compared)`.
- **Reach corpus (`bench/`, #988).** `npm run bench:reach` pins the miss Change
  Reach (#934) exists to close. A base/head fixture carries 14 seeded changes,
  13 of them visual. A spec that opens only the healthy state shows 1 of the 13
  in today's diff. J1 from `src/rule-reach.ts` together with the J2/J3 prototypes
  in `bench/reach-joins.mjs` name 11 of the 12 misses from CSS rule usage, V8
  block coverage and class-list deltas, with the twelfth pinned as the named
  runtime CSS-in-JS residual. Capturing all five states shows 12 of 13.
  `npm run bench:reach:check` reproduces these totals, fails on drift in either
  direction and runs in CI beside the detection corpus. Benchmark only,
  not part of the published package.
- **The PR comment names what changed, not just how much (#831).** A **What
  changed** block now follows the headline count. It has one row per one-sided
  surface with its status, and one row per change that names up to three
  elements with their plain-English change, for example
  ``**`button.cta`** background blue (`#2563eb`) → red (`#dc2626`)``. The
  remaining elements are counted as `+N more element(s)`. Past ten rows the
  block ends with `…and N more changes`. A shared-chrome row says it touched
  every surface base that renders the element. Every map-derived value in the
  block is escaped, so a hostile map cannot inject an approval box, a receipt
  marker, or a mention. `report.json` mirrors the rows in a new `digest` key,
  present only when the block is. A clean report's bytes, the counts, the
  verdict, and exit codes are unchanged.
  The plain-English bullets under each crop escape the same values, so a CSS
  value carrying Markdown characters now renders literally there too.

### Changed

- Run Node 22 unit coverage in a dedicated, unsharded CI job using the supported coverage command and unchanged 40% line floor (#1179).
- Improve forced-state capture performance by sharing a document baseline when it saves work, including stylesheet scopes that fall back to the document. Plan from one element count; if the final baseline check detects drift, discard the pass and retry once with per-target baselines (#1129).
- Avoid redundant head npm installs after cold base capture when checkout, metadata, and hidden-lockfile checks permit reuse. Missing optional packages are allowed only when their folders are absent and OS, CPU, or libc constraints exclude the current platform, or when every package that depends on them is itself absent and excluded (e.g. wasm32 fallback bindings' runtime packages) (#1130, #1168).
- Schedule parallel head captures largest-first by base map file size, preserving artifact ordering and explicit serial capture order (#1130).
- Report artifacts are kept 14 days by default (was 30) (#1126).
- The artifact holds one self-contained `report.html`, plus `report.md` and `report.json`, without `crops/`. Images beyond the budget become captions with a visible omission notice. Oversized JSON receipts do not prevent publication. HTML text that cannot fit fails explicitly instead of dropping the verdict (#1127).
- A clean run no longer uploads a report artifact or publishes a report-branch folder; the verdict stays in the comment and the run summary (#1083).
  Fork captures, failure verdicts, and included advisory content changes still
  publish. Adopters on `@v9` receive this default when the major tag moves;
  set `report-upload: always` to keep clean-run reports.
- **BREAKING: ancestor baseline reuse no longer assumes `src` is the only
  source root (#826).** With no `ancestorBaseline.roots` and no
  `STYLEPROOF_ANCESTOR_BASELINE_ROOTS`, `styleproof-ci` treated only `src` as
  capture-relevant. A base-branch change in `app/`, `pages/`, `styles/`,
  `public/`, `index.html` or a root Tailwind or PostCSS config did not block
  reuse, so the PR was diffed against a stale ancestor baseline. Now, with no
  roots declared, every changed path is capture-relevant: reuse fires only when
  nothing changed since the ancestor. The run logs one line,
  `ancestor baseline reuse: no source roots declared`, that names both
  settings. `styleproof-init` now writes `ancestorBaseline.roots` into a new
  `styleproof.config.ts` for the layout it detects (`src`, `app`, `pages`,
  `styles`, `public`, `components`, `lib`, root `tailwind`, `postcss`, `next`,
  `vite`, `svelte`, `astro`, `nuxt`, `remix` and `webpack` `.config.*` files,
  root `tsconfig.json`, `tsconfig.*.json`, `jsconfig.json`, `babel.config.*`,
  `.babelrc` / `.babelrc.*` and `.browserslistrc`, root `.gitignore`, `.npmrc`,
  `Dockerfile` and `.dockerignore` (build inputs), root `*.css` / `*.scss` / `*.sass` / `*.less` stylesheets, `index.html`), always
  including `.gitignore` since init itself creates or updates it, or a comment
  when it detects none. It fails safe: roots are written only when
  every top-level entry (tracked or untracked-not-ignored inside git) is either
  a detected root or on a short list known not to affect rendering (VCS/CI and
  editor dirs, exactly named lint/format/test configs, the
  manifests and lockfiles the reuse check always counts, StyleProof's own
  files). Docs and test dirs and Markdown are not on it, since an app can
  import or render them. Symlinks and submodules are never classified, even
  when ignored by git, and a symlink or `.git` entry anywhere under a detected
  root directory means no roots.
  Otherwise, such as an imported `main.js` next to `index.html`, an `assets/`
  dir or a `README.md`, it writes no roots and the comment names the entries it
  could not classify. In a workspace monorepo (`package.json` `workspaces`,
  `pnpm-workspace.yaml`, `lerna.json`, `nx.json`, `turbo.json`) it also writes
  no roots, with a comment saying why, since shared packages can change
  rendering outside any root it could detect. Run below the git repository
  root, it writes no roots either, since inputs outside the current directory
  cannot be bounded. Only
  branch-storage runs are affected; `--no-store` never reuses an ancestor.
  **Migration:** to keep the old reuse behaviour, declare
  `ancestorBaseline: { roots: ['src'] }` in `styleproof.config`, or set
  `STYLEPROOF_ANCESTOR_BASELINE_ROOTS=src`. Add any other directory or file
  that changes how your app renders.
- The development-only `fallow` CLI is bumped to `3.34.0` (exact pin, still
  shared by the pre-commit hook and the CI complexity gate) and the
  transitive `fast-uri` development dependency to `3.1.9`. No runtime or
  report output changes.
- Cache structural paths and sibling identities within each synchronous snapshot read to reduce repeated keyed-list attribute work (#1182).
- Share one resting subtree baseline per forced-state session, removing per-target baseline round trips when counts, budgets and Typed OM permit; retain per-target retries on end-check drift and preserve serialized output (#1178).
- Fold each forced-state reset's liveness check and style flush into the next scope read, with one final flush per capture pass. Preserve deltas, key order, warnings, scan budgets and independent self-check captures (#1173).
- Reuse report path reconciliation per map pair and decoded screenshots for the current surface, keeping memory bounded and report files and crops byte-identical (#1174).
- Shorten settle waits so the final quiet poll aims for the quiet window's edge, using the shortest observed capture duration. Preserve the full quiet window, maximum poll interval, volatile rules, final capture reuse and independent self-check (#1175).
- Develop the repository with pnpm (`packageManager: pnpm@11.7.0`, `pnpm-lock.yaml`) instead of npm. The report Action now installs its own runtime with that exact pnpm, run through `npm exec`, so a consumer runner needs npm and Node 22.13+ but no pnpm or corepack. The published package, its install instructions and `npm publish` are unchanged (#1176).
- Keep parsed maps for the duration of a diff/report operation so catalogues larger than the 128-map process cache do not repeatedly decompress and parse every capture. Release the operation cache on success or failure; preserve file-change checks and comparison results (#1169).
- Cap uploaded `report.html` + `report.md` + `report.json` together at `report-max-bytes` (default 2,000,000); keep the Markdown cap at 400,000 bytes. Large JSON reports retain whole finding groups in order up to 450 KB (stopping at the first group that does not fit), then expose positive per-surface `findingsOmitted` counts and top-level `findingsBudget`; full findings remain in the original diff input, which must be preserved separately and is not included in the report artifact. The CLI accepts `--report-max-bytes`. The Action applies this input only in artifact mode, and HTML can use the full remaining budget even above 2 MB. The library, CLI and Action preserve oversized receipts, falling back to the HTML-only cap when the remaining budget cannot hold report text, with an explicit HTML overrun notice. Zero crop bytes disables encoding, and findings-omission notices survive Evidence truncation (#1172).
- Reuse parsed capture maps in a bounded 128-map diff/report process cache instead of reading each up to nine times; keep CI base-key scans uncached, and compute structure-elevation content changes once. Output unchanged; the public `loadStyleMap` still returns a fresh map (#1165).
- Cap the report's crops at 60 files and 900,000 bytes across the whole report, with deterministic downscaling to a 300 KB per-file cap, configurable with `--max-crop-files` and `--max-crop-bytes`. Clip paired crops to 1280px wide and 1,024,000 pixels before optional downscaling; name budget omissions while keeping every change listed and counted (#1166).
- Reduce forced-state capture browser round trips by batching target lookups, replacing each forced state directly before one final reset, and reusing the snapshot function within each session. Batch state-layer screenshot forces while preserving target order, read budgets and output (#1164).
- Reuse the final quiet settle snapshot for resting style capture, avoiding another full document pass. Component and reach captures, disabled settling, and settle timeouts keep a fresh read (#1160).
- Default capture workers to `max(ceil(cpus / 2), cpus - 2)` when no Playwright worker count is chosen (12 CPUs → 10 workers). Preserve explicit Playwright args and config workers; add `STYLEPROOF_WORKERS` for a positive-integer override (#1159).

### Removed

- **BREAKING: `mapStore.token` is removed from the config schema and the
  exported `MapStoreConfig` type.** Nothing ever read it. A typed
  `styleproof.config.ts` that sets `mapStore.token` now fails type-check
  (`TS2353: Object literal may only specify known properties`). Delete the
  key. At runtime a config that still sets it loads with the standard
  unknown-key warning. Map-store auth comes from `STYLEPROOF_MAP_STORE_TOKEN`
  or the checkout's credentials, as before.
- **BREAKING: Node 18 and 20 are no longer supported.** `engines.node` is now
  `>=22.13.0`. Node 18 and 20 are past end of life, and 22.13 is the oldest
  Node 22 release the dev toolchain supports (ESLint 10 `^22.13.0`, commitlint
  `>=22.12.0`); the runtime itself needs 22.6+ for type stripping. CI runs the
  build and unit tests on 22.13.0 exactly, plus Node 22 and 24. The Action
  installs StyleProof with its dev dependencies and builds it on your runner,
  so their engine ranges apply there too. `package.json` now sets
  `devEngines`, so npm 10.9+ refuses to install the repo on a Node below the
  floor. npm before 10.9 (bundled with Node 18, 20 and 22 before 22.10)
  ignores `devEngines` and prints only `EBADENGINE` warnings, so the Action's
  `npm ci` does not stop there: set up Node 22.13+ before the Action. The
  generated capture workflow sets up Node 22 instead of 20, so
  `styleproof-init --check` reports an existing one as stale. The generated
  report workflow uses the runner's Node (`ubuntu-latest` ships Node 22).
  **Migration:** move local and CI Node to 22.13 or later, then run
  `npx styleproof-init --upgrade` to refresh the generated workflows.

### Fixed

- Fix the approve workflow ignoring every tick once anyone posted a comment containing the hidden `<!-- styleproof-report -->` marker. Only the bot's own comments now compete for the marker, so a pasted copy can no longer block approval; a second report comment from the bot still makes the marker ambiguous and refuses (#1115).
- Fix selective remap reusing base maps for changes reaching conventional wrappers (`layout`, `template`, `_app`, `_document`, `App`) before a declared surface. These changes now return `'all'`, while SPA page changes stay selective and test, story, script, or undeclared-route importers alone do not force a full re-capture (#1116).
- Fix the report and `styleproof-diff` hiding a changed `:hover`/`:focus`/`:active` value whenever the element's resting value of the same property also changed. The gate counted the state change, but the reviewer never saw it. A state row is now dropped as an echo only when the state renders the same value on both sides, or exactly the resting value on each side, for the owner as for any other target (#1117).
- Fix element paths keying on framework-generated ids (React `useId` in every format through 19.2, Radix, Headless UI, MUI, hash-like ids). Adding one `useId` consumer renumbered every later id, so a pure refactor read as removed and added structure, and a real restyle on a renumbered element was never compared. Those ids now fall back to the next identity or the element's position; authored ids key the path as before. The inventory's `isStableId` learns the React 19.1 and 19.2 formats too. Paths on pages with such ids change, so an 8.x baseline needs one re-capture, as the 9.0.0 migration already says (#1118).
- Fix `styleproof-init` and `styleproof setup` from the npm package never writing the `styleproof-lint-artifacts.yml` guard: its template, `example/lint-map-artifacts.yml`, was not in the published files, so init warned and skipped it, and `--check`/`--upgrade` ignored it. The package smoke test now packs exactly the manifest's `files` and runs every declared bin, so a missing runtime file fails CI (#1119).
- Fix the hint `styleproof-diff`, `styleproof-report` and `styleproof compare` print when no base map can be restored. It sent local users to "a repo with the 'origin' remote", which does not help when the remote has no map store. It now prints the local steps that work: capture base and head under their own labels, then compare the two directories. The README's quickstart shows the same steps (#1120).
- Fix the Action resolving a `workflow_run` to a PR whose head lives in another repository. A fork that pushed the exact head commit of another PR could have its untrusted capture posted onto that PR; the PR's head repository must now match the run's head repository. A `workflow_run` with no head repository now resolves no PR, so its comment and status steps are skipped (#1113).
- Stop CI immediately when the map capture process is terminated by a signal, preserving the signal exit code and cleaning up temporary worktrees instead of starting a head dependency install after an interrupted baseline (#1114).
- Fix cold-base CI config loading when npm installs a separate Playwright copy, including the map CLI launched from the head checkout (#1091, #1093, #1096). Keep config errors concise and load JSON config without an extra process.
- Fix cold-base CI captures to reuse head tarballs and Git specs, resolve local tarballs against the head package directory, and log the installed runtime spec; directories, link specs, and missing manifests use the running CLI version (#1094). Mutable Git refs are resolved again; pin a full commit SHA for the same build.
- **`styleproof setup` installs with npm, pnpm and Yarn on Windows (#970).**
  Setup spawned `npm.cmd`/`pnpm.cmd`/`yarn.cmd` directly, which Node rejects
  with `spawnSync npm.cmd EINVAL`, so it exited 5 at the install step (or at
  the Chromium step under `--skip-install`) before scaffolding anything.
  Those shims now run through `cmd.exe` with every argument quoted, so
  `@playwright/test@>=1.45` stays one literal argument. Unsafe shim arguments
  fail with exit 5. Bun, absolute non-shim executables and non-Windows
  platforms still spawn directly, and `--dry-run` output is unchanged.
- **`styleproof-variants --route` keeps a query string in one route (#967).**
  A route such as `/?tab=reports` or `https://app.test/?tab=reports` was split
  at its query's `=` into a key ending in `?tab` and path `reports`, so the crawl
  harvested the wrong page and reported 0 variants with exit 0. `key=path` now
  applies only when the text before the first `=` is a plain key (no `/`, `?`,
  `#` or `:`); any other route keeps its full URL and a key from `defaultLinkKey`.
  `styleproof-map --crawl-route`, `STYLEPROOF_CRAWL_ROUTES` and `crawl.routes`
  get the same fix.
- Empty hash home routes (`#/`, `#!/`, including a query) now dedupe with the page without a fragment, preventing duplicate root captures and CLI follow-link visits.
- **Rendered hash-router links are crawl surfaces (#946).** A crawl dropped a
  nav link such as `<a href="#/settings">` or `/#/settings` on the crawl root
  and collapsed it to its path elsewhere, so hash-router pages were never
  captured and a change on them passed green. Such links now become their own
  surface keyed by the route (`settings`) and navigate with the hash kept; a
  crawl root that lands on a hash route keeps it too, including in the CLI's
  `--follow-links` sweep, so it is not captured twice. Crawl deduplication
  compares a hash route verbatim, so `#/settings` and `#/settings/index.html`
  (or `#/settings/`) are separate surfaces. A plain
  `#anchor` is unchanged. **Migration:** re-capture the baseline;
  a crawl `expected` list gains the new keys (`settings`, `billing`, …), and an
  unfiltered `--follow-links` sweep queues those pages. A `defineCrawlCapture`
  root landing on `/#/home` changes key from `index` to `home`; update its
  committed keys as described in migration step 3.
- **Logging `styleproof.config.ts` files now load on the sync path (#966).**
  Logs from the config or its imports reach the terminal without breaking
  `styleproof-affected`, `styleproof-diff`, `styleproof-capture`,
  `defineStyleMapCapture`, or `resolveProjectSpec`. Policy is validated before
  serialization, so `toJSON()` or function values cannot hide an invalid field.
  An invalid policy is reported once, with the same schema error as the async
  loader, and is never retried with type stripping. Once a config's module has
  finished evaluating, or has signalled failure from deferred work, its failure
  is final instead of being retried with type stripping. An import still pending
  when the child exits also fails without retrying, including a non-zero
  `process.exitCode` followed by a top-level `await` that never settles.
  A config that sets a non-zero `process.exitCode`, leaves an unhandled
  promise rejection or throws while loading, including from a timer that
  fires after its module finishes, still fails closed instead of returning
  its policy. An unhandled rejection ends the load at once, even while the
  config's import is still pending or when the rejection comes from its own
  `exit` callback. Policy is returned only after the config's event loop has fully
  drained, including work scheduled from `beforeExit`. A config whose live
  handles are still open a second after loading, or that calls `process.exit`
  while loading, fails closed instead of returning policy. A sync-loaded `.ts`
  config must default-export a policy object. A missing, `null` or `undefined`
  default export fails closed, as it did before this change.
- **Capture keys that differ only by case or Unicode normalization now fail
  before capture (#976).** `Alpha` and `alpha`, NFC and NFD `café`, or a `menu`
  variant `Open` beside a `menu-open` surface can name one map file on macOS
  and Windows, so one capture overwrote the other and the diff could pass
  without comparing the changed surface. `defineStyleMapCapture` and each
  crawl pass now throw and name both origins, on every OS. Rename one of the
  keys.
- **`styleproof-capture` (`styleproof crawl`) no longer waits forever on a
  browser that stops answering.** A frozen or starved renderer, or a page
  script stuck in a loop, kept Chrome alive while `page.evaluate` waited with no
  timeout, so the run held a CI job until the runner timed out. The command now
  exits 3 with `the browser stopped responding: no progress for 300s` once the
  browser has answered no call for 5 minutes, and the browser exits with it. It
  is a stall deadline, not a budget: a long exhaustive crawl keeps answering, so
  it is never capped. `STYLEPROOF_STALL_TIMEOUT_MS` changes the deadline.
- **`--crawl` follows a nav that mounts after load or only after `--setup`
  (#945).** The sweep read each page's links from a second, bare load that
  skipped `--wait`, the settle wait, the `--setup` steps and the scroll reveal.
  A client-rendered nav, or one the setup unlocks, had no links then, so its
  pages were never crawled while the run still reported complete confidence.
  Links are now read from the settled base state the crawl captures, which
  also drops one page load per crawled page. `CrawlReport.links` lists them,
  and `CrawlReport.landed` names the page they were read on, so a page reached
  through a redirect or a navigating setup is not crawled again via its own link.
  A page whose links cannot be read now fails the crawl (the entry page) or is
  recorded as a page that could not be crawled, instead of counting as having
  no links; `--no-follow-links` skips the read.
- **A `--setup` login that stores its session survives the data-state reloads
  (#947).** The `loading` and `error` reloads started from cleared storage, so a
  login that keeps its token in `localStorage` landed on the sign-in form: exit
  5, and the form saved as `loading`. With `--setup`, those reloads now keep the
  stored session and capture the app's own skeleton and error render. A reload
  that still lands on a sign-in wall, such as a session held only in memory,
  still blocks confidence as `incomplete-auth` (exit 5), the same as without
  `--setup`: the app's own loading and error renders went uncaptured.
  Acknowledge that wall with `--auth-boundary-exclude`, or skip data states with
  `--no-data-states`. While a reload keeps the session, the app's host carries a
  `styleproof-keep-storage` cookie, removed when that reload is captured or
  fails. The storage reset also no longer runs in the capture's `about:blank`
  probe frame, which cleared the page's storage after every capture.
- **`styleproof-capture` (`styleproof crawl`) no longer hangs after it
  finishes.** It called `process.exit()` straight after the capture, which can
  deadlock inside Node: exit waits for a V8 worker thread that is itself waiting
  for the main thread to collect garbage. About one loaded run in a hundred
  printed its whole report and then sat at 0% CPU with no browser, until a CI
  job timed out. The command now sets the exit code and lets Node exit on its
  own, with a forced exit only if something still holds the process open 10 s
  later. Exit codes are unchanged; a crawl that ends 4, 5 or 6 now closes the
  browser before exiting.
- **The other commands no longer risk the same hang on exit.** `styleproof-map`
  (`styleproof capture`), `styleproof-diff` (`styleproof compare`),
  `styleproof-report`, `styleproof-ci`, `styleproof-variants`,
  `styleproof-affected`, `styleproof-components`, `styleproof setup` and the
  `styleproof` dispatcher now exit the same way once their work is done, as do
  `styleproof-publish-report`, `styleproof-prune-reports` and
  `styleproof-prune-maps` when they fail. Exit codes are unchanged;
  `styleproof-variants --strict` now closes the browser before it exits 1.
  Usage errors, and failures before any work starts, still exit at once.
- **`styleproof-diff <baseRef>` no longer certifies an added or removed
  visible element.** In cached-map mode the restored maps live in a temp
  workspace that is deleted once the evidence is read. The visible-structure
  and navigable-chrome elevation (#766) ran after that, found no maps and
  counted zero, so a structure change exited 0 instead of 1. The two-directory
  form, which the Action uses, was not affected. Elevation is now read with
  the rest of the evidence.
- **Repository browser gates require tree-identity proof before skipping.** The
  shared decider compares raw root Git trees rather than collecting or matching
  filenames. It replaces dorny and the path-policy file in all five workflows.
  PR CI verifies the merge SHA and base parent before comparing trees; `required`
  rejects a `false` decision without a successful decision job and a valid
  `same-tree:<tree-oid>` proof. Push CI always runs browser lanes, including
  empty-tree pushes. Live StyleProof dogfood always runs for eligible PRs because
  its capture compares head/base content rather than the merge tree.
  The local hook proves pushed and staged tree identity, disables replacement
  objects and clears Git environment overrides. Unknown evidence runs or blocks;
  new branches run the full suite, and missing Chromium or invalid push records
  block the push. No filename has an exemption. Demo freshness also compares
  committed HTML, so CSS-only drift or a missing HTML report fails. The
  served-rules browser spec uses a per-test loopback server so inspector
  re-fetches no longer depend on fake-host DNS. Product capture and report
  behavior are unchanged. Edits to `scripts/browser-lanes.mjs` now require
  enforcement sign-off.
- **Ancestor baseline reuse sees spec-directory changes through a symlinked
  path.** `styleproof-ci` compared an absolute `--spec` with git's changed
  paths without resolving symlinks. Git names the real repository root, so a
  spec path through a symlink (a macOS temp dir, or a symlinked checkout) fell
  outside it and the spec directory stopped counting as capture-relevant. A
  change there could then reuse an ancestor's baseline. `repoRelativePath` now
  realpaths both sides before re-anchoring.
- **A restyled `::first-letter`, `::first-line`, `::backdrop`,
  `::file-selector-button`, `:focus::placeholder` or `:hover::marker` no longer
  passes as no change (#979).** Capture read only `::before`, `::after`,
  `::marker` and `::placeholder` at rest, and only `::before` and `::after`
  under a forced state. It now also reads `::first-letter` and `::first-line`
  on block containers, `::backdrop` on a modal or open popover, and
  `::file-selector-button` on a file input. Each value is compared with what
  the pseudo-element shows with no rule of its own: the element's value for
  an inherited property, the pseudo-element's own colour for a currentcolor
  property (including border colours and `row-rule-color`), and the UA
  default for everything else.
  The diff refills a missing value from the same reference, so removing a
  pseudo-element rule is reported even when the old value matched the
  element or the UA default. An element with no override still gets no new
  entry. The forced-state read now includes
  `::placeholder` on inputs and textareas and `::marker` on list items, keyed
  `path::placeholder` / `path::marker`. `::marker` is now read on any
  `list-item` display, such as `flow-root list-item`. The pseudo-elements that stay unread
  are listed in `docs/what-it-catches.md`.
- **The Node 22 unit-coverage leg no longer waits on one test file.**
  `test/report.test.mjs` ran its 130 tests in one process, about 430 s under
  coverage, and started late in the alphabetical file order. It now runs as
  three files (`report.test.mjs`, `report-describe.test.mjs`,
  `report-bounds.test.mjs`) beside the rest of the suite. The shared
  `solidPng` fixture encodes each size once instead of on every call, and the
  byte-budget test uses 400×480 screenshots, which leave its `report.md`
  byte-identical. The browser suite runs in four shards instead of three, so
  the heaviest shard holds less of the slowest specs. Test-infra only: the
  same tests run with the same assertions.
- **A live region that changes height no longer hides the whole page (#978).**
  A live list that grew resized every ancestor up to `html` in the same settle
  poll, so `html`, `body` and the list were all recorded as volatile. Every
  element was then excluded, a static heading or button restyle was not
  reported, and a source-bound `styleproof-diff` exited 0 as certified. An
  ancestor that only resized because a changing descendant did is now
  compared, so only the churning region is excluded. A path that changed only
  once is compared too, even while a data request is still in flight; a region
  must change again in the last changing poll to be excluded that way. If
  `html` or `body` is still volatile on the head, `styleproof-diff` now exits
  1, names each `surface: path`, records `volatility.documentRoot` in `--json`,
  and the shared verdict is `CERTIFICATION_FAILED`.
- **A multi-page crawl no longer lists a used auth-boundary exclusion as stale.**
  Each crawled page checks the whole `--auth-boundary-exclude` map, so a page
  without the wall lists that key as stale. The run joined every page's list,
  and printed `stale exclusions: /staff` right under the line where that key
  acknowledged the `/staff` wall. Removing the exclusion on that advice made the
  next run fail closed with exit 5. Now a key is stale only when no crawled page
  matched it. A single-page crawl prints the same stale list as before (#963).
- **A legacy-pair declaration that still matches is no longer called stale
  (#969).** A `styleproof.product-state.json` that declared both a surface base
  (`home`) and an exact capture key (`home@1280`) credited the unproven pair to
  the first key only. The other key was reported as a stale declaration, so an
  armed ledger failed certification and asked you to prune an accurate entry.
  The result also depended on key order in the JSON. Now every declaration that
  matches an unproven pair is in use, in either order. A declaration that
  matches no unproven pair is still stale and still fails closed.
- **An `ignore` entry written as a selector list now skips the descendants of
  every selector in it (#981).** `ignore: ['.ticker, .clock']` built the skip
  selector `.ticker, .clock, .ticker, .clock *`, so ` *` applied only to
  `.clock`. Children of `.ticker` were still captured, diffed, forced into
  hover, focus and active states and scanned as live candidates, so a change
  inside the region the user asked to skip failed the diff. The descendant
  clause is now grouped as `:is(.ticker, .clock) *`, so a list acts like the
  same selectors given as separate entries. A pseudo-element entry such as
  `.card::before` no longer makes the capture throw a `SyntaxError`; it matches
  no element.
- **Re-running `styleproof-init` with a new mode no longer reports a gate the
  workflow does not run (#939).** On an existing scaffold, `--mode`,
  `--workflow` or `--storage` with a different value left `styleproof.yml` on
  its old mode. Init still added `styleproof-approve.yml` or
  `styleproof-report.yml` beside it and printed the new `Gate mode`, and
  `--check` then reported every file as current. Now init exits 2 before
  writing anything and names the command that switches, for example
  `styleproof-init --upgrade --mode review-gate`. The advisory gate hint and the
  fork hint name `--upgrade` too.
- **A drifting age label no longer hides an authored `min-*`/`max-*` size
  change on its ancestor (#982).** With `liveText` declared, a change to
  `min-width`, `max-width`, `min-height`, `max-height` or their logical
  `-block-size`/`-inline-size` forms on a live element or its ancestor was
  excused as text reflow. `styleproof-diff` then reported 0 reviewable changes,
  exited 0 and set `certifiesFully: true`, and `styleproof-report` passed too.
  These properties report their authored value, so a longer or shorter age can
  never change them. They are now always reviewable, and that run exits 1. An
  age drift with no stylesheet change still passes.
- **A `:hover`, `:focus` or `:active` change on a `::before` or `::after` now
  fails certification (#948).** Forced-state targets are keyed `path::before` or
  `path::after`, but certify mode looked that whole key up in the element map,
  which never holds a `::` key. So `styleproof-diff` and the Action skipped every
  pseudo-element state change and certified the run. Certify mode now pairs the
  target by its host element, and reports it when the host has the same tag on
  both sides. A content-shift or own-text move now also carries a `::before` /
  `::after` target to the host's new path, so an unchanged target does not turn
  into a one-sided pair. `--migration` findings are unchanged.
- **A change on a hidden element no longer drops the PR comment verdict.** When
  no changed element in a change group was exposed in the capture, such as a
  `display: none` drawer whose colour changed, report.md printed the
  misleading-crop note and the property table with no `### ` heading and no
  surface name. The Action ends the PR comment summary at the first `### `
  line, so the comment kept only the bare title and lost the verdict and the
  **What changed** block. When such a group sorted before a visible group, its
  unlabelled body was pasted into the summary instead. The group now opens with the same heading
  and surface line as a visible group. It still has no crops and keeps
  `visualEvidence: 'not-rendered'` in `report.json` (#952).
- **A change below the screenshot canvas gets the "not visible" note, not an
  unrelated crop (#955).** The report's crop check bounded a changed element's
  box on the left, top and right of the screenshot, but not below it. An element
  that starts at or past the bottom of the full-page screenshot, such as a fixed
  sheet translated just off the page, got a crop of the page's last rows: the
  same pixels on both sides and no highlight. The check now stops at each side's
  screenshot height. That element gets the `MISLEADING_CROP_REASON` note and
  `visualEvidence: 'not-rendered'` in `report.json`, and no crop is written.
  Elements that intersect the screenshot keep their crops, and the verdict and
  counts are unchanged.
- **The review gate no longer goes green with no approver after a clean or
  advisory run on the same commit (#936).** The Action's gate step counted any
  successful StyleProof status from `github-actions[bot]` as a sign-off. The
  Action writes that status itself for a clean verdict ("No reviewable
  computed-style changes") and for every advisory-mode verdict. A later run on
  the same head SHA that found changes therefore read it as approved, set the
  status to "StyleProof changes approved", ticked the box and skipped "Block on
  unapproved changes". Now only the approve workflow's `Approved by @<login>`, as
  the whole description, or the Action carrying that approval forward as
  "StyleProof changes approved", counts. Such a run stays red until a reviewer
  ticks the box. In advisory mode it stays green but says the changes need
  sign-off.
- **A visible element added or removed inside a zero-size wrapper now needs
  review (#950).** The report folds a one-sided subtree into its added or
  removed root, and the visible-structure gate checked only that root's box. A
  `display: contents` wrapper, or a wrapper whose only child is
  `position: fixed`, has no box of its own, so `styleproof-diff` and
  `styleproof-report` certified the change with exit 0. Such a root now
  elevates when a same-direction change folded into it is visible. It still
  counts once in `reviewableCounts.dom`. A wrapper whose children are hidden or
  zero-size stays advisory. So does wrapping an existing element whose own text
  pairs it across the move.
- **Content-layer crops are capped per surface, and a capped entry says so
  (#971).** `--max-crops` is documented as a per-surface limit, but the content
  section spent one budget across every surface. After 8 crops anywhere, later
  changes on any surface got no crop and no note, including visible additions
  that gate the check. Each surface now gets its own `--max-crops` crops. An
  entry past the cap, including a Global chrome entry, now says the crop was
  omitted because of `--max-crops`. The counts and the verdict are unchanged.
- **An empty `STYLEPROOF_REPLAY_URL` no longer replays the base's code on head.**
  An empty value was kept as the data-boundary glob, and Playwright reads an
  empty HAR `url` as "match every request". The base HAR then recorded the
  document, CSS and JS, the head capture was served the base's copies, and a
  real change diffed as zero changes with exit 0. An empty or blank
  `STYLEPROOF_REPLAY_URL` (such as an unset `${{ vars.* }}` in CI) now counts as
  unset and falls back to `**/api/**`. An empty or blank `replayUrl` in the spec
  now throws `styleproof: replayUrl must be a non-empty URL glob` (#956).
- **A multi-page `--crawl` no longer overwrites a state's map with a linked page's.**
  Each page's crawl made its keys unique only within that page, and linked-page
  prefixes were checked only against other prefixes. So a "Plans" panel on
  `/pricing` (`pricing-plans`) and a `/pricing/plans` page wrote the same file,
  and the later capture won. The crawl still reported every surface as captured,
  but a change to the lost state never reached the diff. The whole sweep now
  shares one key set, so the key claimed second gets a `-2` suffix, in either
  discovery order. Keys that do not collide stay the same (#944).
- **`styleproof-map --upload` no longer reports `uploaded` when the map-store
  commit fails (#960).** The upload never checked `git add` or `git commit` in
  its temporary map-store clone, and that clone inherits the publisher's global
  Git config. A commit rejected by `commit.gpgsign` with a failing signer, or by
  a global `core.hooksPath` commit-msg hook, left the clone on the existing
  branch tip. The push then succeeded with nothing new, and the CLI printed
  `uploaded` for a SHA that was never stored. The machine commit now skips
  commit signing and Git hooks, and a failed add or commit is retried and then
  ends in `upload failed` (exit 5). Republishing an identical bundle still
  succeeds.
- **A cached diff or report with an absolute `--spec` finds the base bundle (#965).**
  `styleproof-diff <base-ref> --spec /abs/path` and `styleproof-report` with the
  same flag used to exit 2 with "cached maps are not available". The base
  compatibility key hashed the head checkout's spec instead of the spec in the
  base worktree, so it never matched the published bundle. An absolute `--spec`
  inside the project, including one reached through a symlinked folder, now gives
  the same keys as the relative path. One outside the project fails with an error
  that names it.
- **Pages whose style CSP disallows `'unsafe-inline'` now capture (#977).**
  `captureStyleMap` added its motion freeze as an inline `<style>`, so a CSP
  such as `default-src 'self'` blocked it and the whole capture threw.
  `styleproof-capture` then exited 3 with a hint about reachability and a
  missing Chromium. The freeze is now an adopted constructed stylesheet and the
  hover sink is positioned through `element.style`, and a page's CSP governs
  neither. Under `style-src-attr 'none'` the sink now stays fixed at (0,0), so
  the pointer no longer really hovers a top-left element into the resting map.
  Pages with no CSP or with `'unsafe-inline'` capture as before.
- **A surface that captures on a Playwright retry no longer blocks every PR on
  that base.** Each failed capture attempt wrote a failure ledger entry, and a
  later attempt that saved the map did not remove it. `styleproof-map` exited 0
  for the flaky test but still listed the surface in
  `manifest.surfaceCaptureFailures`, so every diff against that base exited 1
  with a baseline capture failure for a map that was in the bundle. A capture
  that succeeds now clears the entry an earlier attempt of the same key left. A
  surface that fails on every attempt, or whose failure is tolerated under
  `--tolerate-surface-failures`, is still ledgered and still blocks (#957).
- **The browser preflight now checks the Chromium build a capture launches
  (#980).** `styleproof-ci` checked the full `chromium-<rev>` build, but on
  Playwright 1.49 and later a headless capture with no `channel` launches
  `chromium_headless_shell-<rev>`. So a host with only the full build passed
  and then failed at `browserType.launch`, and a host with only the headless
  shell ran `playwright install` on every run. On Playwright 1.49 and later the
  preflight now checks the headless shell and names it in the remedy, unless
  the capture config sets `headless: false` or `channel: 'chromium'`. Earlier
  Playwright releases have no headless shell, so the preflight still checks
  the full build there.
- **Map upload from a package subdirectory no longer refuses a clean tree as
  dirty (#961).** `git status --porcelain` prints repo-root paths, so from
  `working-directory: web` a rewritten `web/next-env.d.ts` missed the built-in
  `next-env.d.ts` allowance, and an un-ignored `web/.styleproof/maps/current`
  missed the cwd-relative output-dir allowance. `styleproof-map --upload` then
  exited 2. Both allowances now match in repo-root coordinates through the cwd
  prefix. The status is also read with `-z`, so a non-ASCII name such as
  `public/locales/español.json` matches its `dirtyAllow` directory instead of
  staying octal-quoted. `dirtyAllow` entries stay repo-root-relative, and real
  source edits and renames that leave an allowance still block upload.
- **A budget-capped `report.md` no longer silently drops surfaces or its
  Evidence block (#953).** Full sections used up the `maxReportBytes` budget
  with nothing held back. The one-liners after them were then dropped without
  a count, the Evidence block (for example **Coverage** — ✗ INCOMPLETE) was
  left out, and at small budgets even the cap notice did not fit. A capped report
  now keeps room for the cap notice, a closing
  `…and N more section(s) not listed here` line and the Evidence block. An
  Evidence block too large to fit beside them (for example a coverage ledger
  listing thousands of uncaptured surfaces) is replaced by an
  `Evidence (warnings & failures) omitted at the N-byte display budget` line
  instead of crowding out every section. So whenever the budget has room for
  the headline and those short lines, every section appears in full, as a
  one-liner under the cap notice, or in that count. A report that fits its
  budget is byte-for-byte unchanged, and the budget stays a strict ceiling. A
  capped report also no longer lists a `0 global chrome element change(s)`
  one-liner when the chrome did not change.
- **`report.html` now carries the same UNVERIFIED label as `report.md`.** On a
  run with no trusted source SHAs, `styleproof-report` relabelled `report.md` to
  `⚠ UNVERIFIED DIAGNOSTIC`, or added an UNVERIFIED banner, after the generator
  had already written `report.html`. The HTML kept the green
  `✓ No reviewable computed-style changes` line and had no banner. The CLI now
  renders `report.html` again from the relabelled markdown, so both files show
  the same report. Bound runs, exit codes and `report.json` are unchanged (#964).
- **`--tolerate-surface-failures` now covers a surface with no `widths`.** That
  surface's `<key> @ auto` test ran its `go()` and breakpoint detection outside the
  failure ledger, so a throw from either step recorded nothing. `styleproof-map`
  then saw an unexplained failed test, exited 1 and published no partial baseline.
  A load or detection failure is now ledgered as `<key>@auto`. Under the flag the
  test passes with no widths swept and the survivors publish; without it the run
  still exits non-zero (Soft-pass HOLD), as a fixed-width surface's would (#975).
- **`styleproof-ci` no longer deletes the folder passed as `--base-dir`.** Each
  run recursively removed the whole map root, so `--base-dir .` deleted the
  checkout and its `.git`. `--base-dir "$RUNNER_TEMP"` deleted every other
  step's files there. A run now clears only `base/`, `head/` and
  `styleproof-ci-outputs.json` under the root, so other files survive. A root
  that is or contains the checkout or the temp folder that holds the run's
  worktrees now exits 2 before any git or filesystem work. Real paths are
  compared, so a symlinked spelling is refused too (#943).
- **`styleproof-map` no longer deletes the folder passed as `--dir`.** A
  restore, a fatal self-check failure and a failed `--prove-determinism` oracle
  each removed the whole target folder, and a restore did so before it checked
  the bundle's manifest. `--dir "$PWD"` or `--base-dir . --dir .` therefore
  deleted the checkout and its `.git`, and `--dir .` deleted every label under
  the map root. A target that is or contains the working directory or
  `--base-dir`, or is within or contains a Git directory, now exits 2 before
  anything is changed. Folders are compared on disk, so a symlinked spelling,
  or a differently cased one on a case-insensitive filesystem such as macOS or
  Windows, is refused too. A `link/..` spelling is compared and cleared by
  name, so it cannot list one folder and delete from another. A restore now
  checks the manifest first, so an invalid bundle leaves the folder as it was.
  Restoring through a symlinked folder resolves its target before clearing it,
  avoiding a clear followed by a failed copy into the symlink. A restore or a
  discarded capture now clears top-level files and symlinks named
  `.json`/`.json.gz`, `.png` or `.har`, in any letter case, whoever wrote them,
  plus StyleProof-owned names (including sidecars and the failure ledger).
  Other files and user subfolders survive, even folders with those extensions.
  A stale map or screenshot from an earlier run therefore cannot outlive a
  restore and hide a removed surface or a missing screenshot. HAR cleanup
  after a capture now removes only the recordings at the top of the folder,
  so HAR files in its subfolders survive too. A `--dir` that is a file exits 2
  instead of reporting a map-store fault (#1065).
- **The report comment is updated in place on long threads, and a person's
  comment is never overwritten (#968).** The Action read only the first 100
  comments on the pull request. Once 100 came before its report comment, every
  run posted another one, and the approve workflow, which needs exactly one,
  ignored the reviewer's tick. It also edited the first comment by any author
  that contained the marker, so a contributor who quoted
  `<!-- styleproof-report -->` lost their text to the report. The Action now
  reads every page and only updates a comment written by a bot, the oldest if
  there are several. A comment posted with a personal access token belongs to
  a user account, so it is no longer reused: use `github.token` or a GitHub
  App token. Reports from bots and from accounts with write access (such as
  one posted with a personal access token) still count for the rerun guard,
  including user-authored comments that are never edited, so a late earlier
  attempt cannot overwrite a newer attempt's comment or status. A comment
  from an account without write access cannot suppress a delivery.
- **Reading a style map no longer reserves 256 MiB, so `styleproof-diff` is
  4-6x faster at hundreds of surfaces (#972).** Every capped no-follow read
  allocated its full size cap plus one byte, whatever the file's size, and the
  returned bytes kept that buffer alive. A 12 KB map took 256 MiB of external
  memory, so V8 ran a garbage collection on nearly every map read while diff
  and report held the maps they had already parsed. The read buffer is now sized
  from the file's `fstat` size plus one byte. A file that grows after it is sized
  is refused as `changed-during-read`, or as `oversized` once it passes the cap,
  instead of being read past its checked size. A file rewritten or truncated
  after it is read, or whose size or modification times no longer match the
  opened file, is refused as `changed-during-read` (or `oversized` past the cap).
  Uncapped no-follow reads, used for the confidence ledger and bundle markers,
  now take the same checks instead of returning whatever bytes they read.
- **Selective remap now re-captures every surface for a CSS Module global rule
  after a comment or `;` statement (#940).** A `:root`, `html`, `body` or `*`
  rule counted as global only right after the start of the file or a `{`, `}`,
  `,` or `(`. A `/* … */` comment, a Sass `//` comment or a statement such as
  `@charset "utf-8";` or `@layer components;` in front of it made the module
  read as scoped. So did a comment straight after the selector, as in
  `body/* note */ {`. `styleproof-affected` exited 0 and every surface that does not
  import the module reused its stale base map. These cases now resolve to
  `'all'`, and comments around class-only rules still stay scoped.
- **A computed `import()` whose prefix stops inside a filename, or that loads a
  stylesheet, now selects its importer (#941).** For
  ``import(`../widgets/card-${kind}`)`` the context directory became
  `src/widgets/card-`, which matched no file, so the lazy importer's surface
  reused its stale base map. The prefix is now cut back to its last `/`, so it
  covers `src/widgets/`. Every file kind under that directory is now a possible
  target, so ``import(`../themes/${t}.module.css`)`` selects its importer when a
  stylesheet there changes and that stylesheet also has a resolved importer
  (see the context-only change entry below). A prefix whose last segment is `.`
  or `..` (``import(`../widgets/..${s}`)``) can climb out of that directory,
  so it now resolves to `'all'`.
- **A changed `.vue`, `.svelte` or `.astro` component now re-captures every
  surface under selective remap (#942).** These single-file components carry
  their own `<style>` blocks, which can be global: an unscoped Vue `<style>`,
  Svelte `:global(...)` or Astro `<style is:global>`. They were never
  classified, so the verdict covered only the component's importers and other
  surfaces that render the same selectors reused their base maps. Any change to
  one of these files now resolves to `'all'`. Changes to scripts, stylesheets,
  configs and assets keep their current verdicts.
- **Selective remap now re-captures every surface for a changed file that
  only a computed `import()` reaches.** Recovering a computed import's
  context directory now only widens a change that a resolved source import
  or a declared surface entry already places. A changed code file, CSS
  Module or asset with neither, including one whose only importer is in
  `node_modules`, now resolves to `'all'`. Before, a file reached only
  through ``import(`../components/${name}`)`` selected just that importer's
  surface. This deliberately widens context-only changes that used to be
  scoped, so they cost a full re-capture. CSS `url()` and `@font-face`
  dependencies are still not modelled, so an asset with no resolved source
  importer keeps re-capturing every surface.
- **A failing certify run's PR comment no longer says StyleProof is advisory
  (#938).** In certify mode with `fail-on-diff: true` (the Action default),
  "Fail on diff" fails the job on any reviewable change. The comment footer
  still said StyleProof was advisory and that the **StyleProof** check stayed
  green, but certify mode in a `pull_request` workflow does not set that status.
  The same footer appeared when `styleproof.config` set `blocking: 'advisory'`,
  which `styleproof-init` writes and "Fail on diff" does not read. The footer
  now says the certify gate
  fails the job and how to accept the change, or that certification passes.
  A fork PR's untrusted capture in certify mode now says StyleProof cannot
  certify the pull request, even when the maps are identical, instead of
  "certification passes". The footer uses the same case-insensitive condition
  as "Fail on diff", so `fail-on-diff: 'True'` no longer gets the advisory footer
  on a failing job, and `require-approval: 'True'` shows the approval box.
  `mode: advisory` and certify with `fail-on-diff: false` keep the advisory
  footer.
- **Crawlers no longer click "Check out", "Submit payment" or "Place order"
  (#973).** The shared destructive-action guard listed `checkout` but not the
  two-word `check out`, and `pay` and `purchase` matched only as whole words, so
  "Payment", "Payments" and "Purchases" passed. Nothing covered order
  placement. `--crawl`, the variant crawler and state recipes all share the
  guard, so they drove those controls; in a `--crawl` run each click reached
  the server. The guard now also matches `check out`, `payment`, `payments`,
  `purchases` and `place order`, so those controls are recorded but not
  clicked. Words that only contain the letters, such as "Display", "Replay"
  and "Payload", stay clickable. A skipped destructive-looking control is
  no longer silent: `--crawl` names it as incomplete UI (`destructive-label`,
  redacted selector, never the label) on the surface where it was found,
  sets crawl confidence to `incomplete-unknown` when no auth boundary exists
  (`certifiesFully: false`), and exits 6 unless the surface is acknowledged
  with `--incomplete-ui-exclude` and a reason. Capture the states behind
  those controls with a spec fixture. This also applies to labels that were
  already unsafe, such as "Delete" and "Log out".
  On upgrade, a state recipe whose label (or `stateKey` when no label is
  set), or whose live target label, contains one of the new terms now fails
  with "refusing unsafe state recipe" instead of capturing; if that control
  is not destructive, declare the state as an explicit `variants` entry.
- **A split-layout certify scaffold now puts a red `StyleProof` status on the
  PR (#937).** `styleproof-init --workflow split --mode certify` runs the
  Action from a `workflow_run` job, which runs on the default branch, so its
  "Fail on diff" failure never showed on the PR and no `StyleProof` status
  existed for branch protection to require. In certify mode run from
  `workflow_run`, the Action now sets that status on the trusted PR head:
  `failure` on any style diff or evidence failure, with a description the
  approve workflow does not accept, `success` when clean, and `pending` for a
  fork PR's clean capture. The status is `pending` while the report runs;
  a failed publish, comment or status write sets it to `failure`, so an earlier
  `success` on the same commit cannot stand. A report already superseded by a
  newer successful capture run or attempt for the same head commit skips its status
  write. A newer failed, cancelled, unfinished or unknown capture instead triggers
  `failure`, since it cannot be relied on to deliver a replacement verdict.
  Successful writes recheck that order: if superseded during the write, or if
  order cannot be proved, the status turns red so a delayed API response cannot
  leave stale green. A failed status request also triggers corrective `failure`
  even when superseded, since a lost response may hide an applied `success`.
  Certify from `pull_request` is unchanged, and init's
  output and report-workflow header now say what the split certify gate does;
  run `styleproof-init --upgrade` to refresh an existing scaffold.
- **pnpm, yarn and bun maps stay comparable when a package named like
  `playwright` is bumped (#958).** The Playwright runtime descriptor of a text
  lockfile also matched the `playwright@<version>` tail of names such as
  `@axe-core/playwright` and `eslint-plugin-playwright`. Bumping one of them
  changed the compatibility key, so `styleproof-diff` refused the pair and
  exited 2 on every run. Only `@playwright/test`, `playwright` and
  `playwright-core` now count, as they already did for `package-lock.json`;
  other packages show up as changed lockfile provenance.
- **Bundles published with `BASE_URL` set or empty are found again (#959).**
  `styleproof-map --upload` keyed the bundle by the job's `BASE_URL`, but
  `styleproof-map --restore` and the `styleproof-ci` ancestor restore looked it
  up without one. Every restore missed with `cold_reason=compat_mismatch` and
  recaptured the base cold. Both lookups now use the same `BASE_URL`. An empty
  `BASE_URL` is stored in the manifest as `""` and keeps its own key, separate
  from an unset one, so the manifest fields reproduce the key. Keys for jobs
  with or without `BASE_URL` are unchanged.
- **An absolute `--spec` reached through a symlinked folder keeps its map-store
  key (#962).** The key stored the spec relative to the working directory as
  written, so a spec spelled through a symlinked checkout (a linked checkout,
  or macOS's `/var/folders` temp directory) keyed as a `../..` path and missed
  every bundle. The key now resolves only that checkout alias: the relative,
  physical and checkout-alias spellings of one spec share a key. A symlink
  inside the project, such as `e2e -> suite-a`, keeps its logical path, and a
  spec outside the project still keys separately.
- **Auto-width surfaces replay their detection load from the base (#974).**
  A surface with no `widths` loads once to read its `@media` bands,
  and that load ran before any HAR replay was in place. Under
  `STYLEPROOF_REPLAY_FROM` it called the live backend, so with the backend down
  the head run failed for auto-width surfaces only, in `defineStyleMapCapture`
  and `defineCrawlCapture` alike. The base now records that detection load as
  `<key>@auto-<W>x<H>.har`, at the project viewport, also for every surface in
  a crawl. The head replays that recording at the same viewport, with the
  frozen clock and reduced motion, then drops the routes so each width pins
  its own HAR. With no matching recording (an older base or another viewport),
  detection warns and loads live at that viewport, as before. It never moves
  to a narrower width, which could hide a band that only the head adds.
  Recording runs write one extra HAR per auto-width surface. A missing width
  HAR clears earlier replay routes before the warned live fallback, so a new
  head-only band can capture. Fixed-width surfaces with matching HARs are
  unchanged. If a crawl starts with a null viewport and an earlier capture
  resizes the page, later auto-width detection fails with guidance to configure
  a project viewport or explicit widths, rather than detecting at the stale size.
  Failed data requests during detection now fail the surface, even if the app
  handles the error, because its fallback could hide a breakpoint band.
  `styleproof-map` also removes HAR files before exiting a failed capture unless
  `--keep-har` was requested, so rejected detection loads leave no default recording.
- **Main commits keep their CI runs, whether running or queued.** Pushes to
  `main` no longer cancel CI, CodeQL or secret-scan runs for earlier commits
  because each main commit gets its own concurrency group. Manually dispatched
  map-store dogfood runs no longer cancel or queue behind each other.
  Superseded pull-request runs still cancel.
- **CLI unit tests no longer depend on a Playwright install in a parent folder.**
  Eight tests in `test/ci-cli.test.mjs` that run `styleproof-ci` with fake
  capture binaries now set `STYLEPROOF_SKIP_BROWSER_PREFLIGHT=1`. Before, a
  `node_modules/playwright-core` above the temp directory made the preflight
  resolve that install's browser build, find it missing and fail the run. The
  browser-preflight test is unchanged and keeps its coverage. Test-only.
- **BREAKING: nested-scroller additions/removals visible in full-page screenshots
  now require review (#920).** The visible-structure gate uses
  either non-zero `rect` against the original driven bounds, or non-zero
  `screenshotRect ?? rect` against the screenshot bounds. Both use horizontal
  `scrollX` to `scrollX + width` and vertical top `min(0, scrollY)`; the driven
  bottom is `max(scrollY + height, documentHeight ?? Infinity)` and the screenshot
  bottom is `viewport.screenshotHeight`, measured with scrollers expanded,
  with `<body>` a candidate only when it scrolls itself (root `overflow-y` is not
  `visible`). This extends 7.5.1's driven-only gate and is never laxer: more
  additions/removals become reviewable. Correspondence and layout
  comparisons still use `rect`. Both CLIs exit 1 with reviewable DOM findings for
  these changes, where they previously passed. Elements inside unexpanded scrollers
  can also receive `screenshotRect` when another scroller was expanded; the gate
  does not infer per-ancestor clipping. Missing or invalid (non-finite or
  non-positive) `screenshotHeight` fails closed with an unbounded bottom, even with
  `documentHeight`. Hidden and zero-opacity additions remain advisory, as do
  additions whose boxes both have zero size. Recapture affected baselines to record
  expanded geometry and height. Expansion restores an absent inline style attribute
  as well as inline values, priorities, and scroll offsets. See
  [ADR 0006](.agents/decisions/0006-screenshot-geometry-visible-structure.md).
- **BREAKING: non-PR branch reports now publish under `run-<run_id>/` instead of
  `pr-<run_id>/` (#878).** Migration: update consumers that read non-PR report
  paths on the report branch to use `run-<run_id>/`; PR paths and artifact names
  are unchanged. Sweeps prune dated run reports and confirmed legacy run folders
  alongside closed PR reports by retention and one oldest-first budget order.
  Open PR reports and undated folders are always kept; failed PR or commit
  listings and non-404 lookup failures abort without deleting reports.
- **An `auto` margin that only echoes a forced-state width change no longer
  reports (#917).** An `auto`-centred child whose `:hover` width changed
  reported `margin-left`/`margin-right` (and the logical pair) rows beside the
  width row. The capture now records the CSS Typed OM computed horizontal
  margins of forced-state targets in a new optional map field,
  `stateComputedValueStyle`. The diff drops a state's horizontal margin pair
  only when both maps prove it `auto` at rest and under the state, and its
  sides drift together. An authored margin, an `auto` set only by the state, a
  `::before`/`::after` target, a skipped forced-state layer, or a browser
  without Typed OM keeps every row. Maps captured before this change have no
  field and keep reporting the rows; re-capture both sides to get the filter.
  Known limit: if the width change comes from an element the diff never reports
  (an `ignore`d sibling, a volatile or non-live path), the dropped margin rows
  leave nothing reported.
- **Discovered Next.js routes no longer share a surface key.** `discoverNextRoutes`
  gave `/about-us` and `/about_us` the same key, so the spec from `styleproof-init`
  threw `capture key 'about-us' is produced by two surfaces` and did not load. A
  dynamic `/blog/[slug]` and a static `/blog/slug` also shared `blog-slug`, so the
  generated `exclude` entry named the static surface. Routes whose keys would
  collide now each get a suffix hashed from their own path (`about-us-57424c1f`).
  Adding another route does not change these keys. A route with no collision
  keeps its key, so its baseline does not change. A project that already had both
  `/blog/[slug]` and `/blog/slug` sees `blog-slug` reported once as a removed
  surface and the suffixed key as a new surface. Re-capture the baseline.
- **BREAKING: generated workflows pin the 9.x Action.** `styleproof-init`
  writes `BenSheridanEdwards/StyleProof@v9` and the `@v9` reusable approve
  workflow; the templates, examples, reference and agent skills pin `@v9`.
  `styleproof-init --check` reports workflows generated by 8.x as stale.
  **Migration:** see step 1.
- **BREAKING: `mapStore.gitTimeoutMs` now bounds map-store git calls.** The key was
  validated and documented but never read, so only the
  `STYLEPROOF_MAP_STORE_GIT_TIMEOUT_MS` env var set the timeout. Publish,
  restore, cached compares and ancestor-baseline listing now use the config
  value; the env var still wins over it, and the default stays 120000 ms. A
  sub-millisecond timeout from either source now rounds up to 1 ms instead of
  down to 0, which `spawnSync` treats as no timeout. An env value that is set
  but not a positive number (`STYLEPROOF_MAP_STORE_GIT_TIMEOUT_MS=abc`) now
  falls through to the config value instead of the 120000 ms default.
  **Migration:** a config value lower than the git calls take now times out;
  raise it, or remove it to get the 120000 ms default.
- **Report crops no longer drop elements scrolled out of a top-of-page inner
  scroller.** The report decided whether a changed element could anchor a crop
  from its driven-state box, so an element scrolled above an inner scroller near
  the top of the page got a negative `y` and was marked `not-rendered`, even
  though the expanded screenshot showed it. The same element under a scroller
  lower on the page counted as painted. The check now reads `screenshotRect`,
  the box the crop is cut from, and falls back to `rect` for older maps. Hidden,
  `visibility: hidden` and zero-opacity elements still never anchor a crop. The
  visible-structure gate now follows expanded geometry too (see #920 above).
- **The docs now say what an empty `STYLEPROOF_CRITICAL_STATES` or
  `STYLEPROOF_PRODUCT_STATE` does.** `REFERENCE.md`, the `styleproof-diff` help
  and the `LedgerSpec.env` comment said an empty value unarms the ledger. It only
  drops a config-declared path. A default `styleproof.critical-states.json` or
  `styleproof.product-state.json` in cwd still arms the gate, so a CI env var
  cannot silently drop committed obligations. To disarm, delete or rename the
  file. A unit test pins both cases. No runtime change (#875).
- **BREAKING: Balanced and one-sided `:hover`/`:focus`/`:active` margin changes
  are no longer dropped from certification (#914, #886).** The
  layout-equivalent margin filter dropped a forced-state
  delta's matching left/right margin change whenever the element's rectangle was
  unchanged. That rectangle is the resting one, which a forced state never moves,
  so `a:hover { margin: 0 40px }` on an inline link or a fixed-width block
  produced no finding. A one-sided margin added or removed by a state, such as
  `button:hover { margin-left: 40px }`, could also disappear when the unchanged
  side was treated as an unknown value. Forced-state deltas now keep authored
  horizontal margin changes; only balanced margin pairs proved `auto` at rest
  and under the state on both maps by CSS Typed OM are filtered (see #917 above).
- **BREAKING: A balanced margin change on a centred item that moves its siblings now
  reports (#951).** The layout-equivalent margin filter dropped a matching
  left/right margin change whenever the element's own rectangle was unchanged.
  In a centring container (`justify-content: center`, `text-align: center`) the
  item stays put while its neighbours move, so `margin: 0 8px` → `margin: 0 48px`
  on the middle item produced no finding and `styleproof-diff` exited 0. The
  rectangle check is gone. A horizontal margin row now reports on every map
  unless both sides carry the same CSS Typed OM computed value for that property,
  such as `auto`. An authored margin change
  that moves nothing, such as on a lone centred item, now also reports. Maps
  captured without that proof (an older map, a browser without `computedStyleMap`,
  or one side of a mixed pair) can show new margin rows where an `auto`-centred
  element's container changed. Re-capture the baseline to restore the `auto`
  echo filter.
- **BREAKING: Visible elements added below the first screen now require review.** The
  visible-structure gate intersected each added or removed element with the
  window-sized viewport, so a visible element added further down a tall page
  passed as no change and `styleproof-diff` exited 0. Captures now record the
  document's scroll height as `viewport.documentHeight`, and an element counts
  as visible anywhere in the document's scroll height. In quirks mode the
  document height is read from `document.scrollingElement`, so out-of-flow content
  there counts too. Horizontal clipping to the viewport width is unchanged.
  Nested-scroller visibility now follows screenshot geometry and height
  (see #920 above).
  Maps captured before this release have no `screenshotHeight`, so the gate
  treats additions or removals below their first window as visible rather than
  passing them (#913). **Migration:** re-capture the baseline so its maps
  record `documentHeight`.
- **BREAKING: Hash-router surfaces keep their key when a route is added.** The default
  crawl key ignored the URL fragment, so every route the navigation observer
  found at `/#/settings` or `/#!/settings` keyed as `index` plus a
  discovery-order suffix (`index-2`, `index-3`, …). A route added earlier in
  the nav shifted every later key, and a change on one route was diffed
  against a different route. The key now includes the hash route:
  `/#/settings` keys as `settings` and `/app#/billing/plans` as
  `app-billing-plans`. A plain `#anchor` stays out of the key, and URLs
  without a hash route key exactly as before. `styleproof-variants --route
/#/settings` gets the same key. **One-time key rename:** the first run after
  upgrading shows each hash-router surface as removed under its old `index-N`
  key and added under its new key, so the run needs review and nothing is
  skipped. Re-capture the baseline, and replace `index-N` keys for hash
  routes in your crawl `expected` / `exclude` lists and in committed
  acknowledgement files (such as `styleproof.product-state.json`).
- **BREAKING: A relative `replayUrl` no longer hides failed data requests.** Playwright
  resolves a relative glob such as `/api/**` against the project `baseURL`
  before it records or replays, but the data-residue watcher matched the raw
  glob, so a failing `/api/users` was never named and the residue gate passed.
  The watcher now resolves `replayUrl` against the same `baseURL` and matches
  each request exactly as Playwright's routes do. A glob-free `replayUrl` such as
  `/graphql` is now an anchored match, not a substring match. **Behaviour
  change:** a relative `replayUrl` with no `baseURL` now fails the capture with
  a clear error. Before, it silently matched nothing, and Playwright's
  record/replay matched nothing too. Set `use.baseURL`, or start the glob with
  `**`.
  ([#872](https://github.com/BenSheridanEdwards/StyleProof/issues/872))
- **BREAKING: Breakpoint detection no longer misses bands silently.** It now reads
  `@import`ed sheets, `<style media>` / `<link media>` conditions and adopted
  stylesheets; resolves `em`/`rem` in a query against 16px (the spec's initial
  font size) instead of the page's `html { font-size }`; detects an exact
  `(width: V)` as its own band; and names a width condition it cannot resolve
  to px (`9in`, `calc()`, either end of a range) in a warning instead of
  missing that band silently. The other bands still sweep; set `widths` on the
  surface to sweep that band too. A cross-origin `@import` it cannot read (an `@import` is
  fetched without CORS, as with Google Fonts) is skipped, as before.
  **Migration:** a surface without `widths` can gain or move a `@width`
  capture; re-capture the baseline, or set `widths` to keep the old sweep.
- **Element labels in report headings can't break out of their code span.**
  The selector was wrapped in a single backtick without escaping, so a backtick
  in a map-supplied element path closed the span and the rest rendered as
  Markdown, including links in report.md and live links in report.html. Labels
  now go through `codeValue`, like every other map-supplied value. The same
  holds for the paths in the headline's newly-volatile and base-only-volatile
  subtree lists, and their surface keys go through `safeKey`. Colour-token
  names (from a page's `:root` custom properties, which CSS escapes let carry
  a full URL), pseudo-element headings, and the drifted text in the live/age
  freeze message go through `codeValue` too, so no page-derived string can
  close its code span early.
- **CI browser lanes fail closed.** The browser lanes (e2e shards, e2e evidence,
  detection corpus) and the four dogfood workflows ran only when a changed path
  was on a list of product paths, so anything off the list skipped them. The e2e
  lanes skipped `bin/`, `action.yml`, `tsconfig.json`, workflow changes and a
  helper that e2e specs import; the dogfood workflows skipped `tsconfig.json`,
  workflow changes and their own e2e specs. Tree-identity proofs now replace path
  filters, with no path exemptions, as described above. Unknown evidence runs
  the lanes or blocks the check; it never permits a skip.
- **The headline counts every elevated structure change.** It showed the
  visible count or the navigable-chrome count, whichever was non-zero, while
  the gate counted both: "1 … needs review" when 2 gated. The headline and its
  🧱 note now use the same de-duplicated total as `reviewableCounts.dom`.
- **A two-directory report shows changes on undeclared product-state pairs.**
  With a product-state ledger armed, `styleproof report <before> <after>` said
  there were no reviewable changes and wrote no crops when a pair was not in the
  ledger, and `styleproof diff` printed only totals. Without `--expected-*-sha`
  both commands now list those changes under the existing non-certifying banner,
  as they already did for a declared pair. The verdict, exit code and
  certification receipts are unchanged. Source-bound runs (the Action),
  `--require-state-identity` and failing critical obligations still hide them.
- **A `:hover` restyle of another element is no longer hidden as an echo.**
  The report dropped a state row whose prop the owner's resting style also
  changed, even when the row belonged to a different element
  (`.cta:hover .icon`), and grouping ignored that target, merging surfaces whose
  hover restyled different elements. Both now key on the target. A row on
  another element is dropped as an echo only when its values show the hover
  renders the same on both sides. **Behaviour change:** certify mode can now
  fail on a hover restyle it used to drop.
- **BREAKING: Every live region is excluded, not only the last one to tick.** Settling
  kept only the paths that changed in the latest changing poll, so two live
  regions ticking out of phase left one in the map as if it were stable. A path
  is now volatile when it changed within the quiet window before timeout, or
  changed repeatedly and appeared in the last poll that changed. Every region
  that changed in that window is excluded, a slower region held open by
  in-flight requests still is, and content that loaded late (in any number of
  steps) and then settled is still
  compared. **Upgrade note:** a base map captured under the old rule can flag
  the second ticker as head-only volatile (not certified) until the base is
  re-captured with this version.
- **Selective remap recaptures everything when the base has a surface it
  never analysed.** A spec surface missing from `affected.surfaces` was skipped
  by the runner and its base map published as the head map, unchecked. Base
  surfaces are matched by their authoring key, so `about-team` is not mistaken
  for a variant of `about`. The CI log counts and names the unlisted surfaces it
  recaptures. Reading the keys parses one base map at a time, so a scoped run on
  300 large base maps spends about 7 s here instead of about 3 minutes.
- **Crop pairs show the same page rectangle on both sides.** When the change
  grew or shrank the page, each side's crop was clamped to its own screenshot,
  so a box near the bottom showed different page regions left and right — a
  spurious shift, and identical content reported as a changed pair. When the
  box lies in the area both screenshots cover, the pair now clamps one origin to
  the smaller screenshot; a change past the shorter page's end keeps per-side
  cropping so it stays visible.
- **Crop pairs for full-width and right-edge elements show the same page rows on
  both sides (#954).** The check for whether both screenshots cover a crop box
  measured the box with its crop padding (`--pad`, 12px by default). A
  full-width header, section or footer, an element at the right edge, or one
  flush with the shorter page's bottom has padding past the screenshot edge, so
  it fell back to per-side cropping. When the page height changed, the two
  panels then started at different page rows, and the content layer wrote a
  changed pair over identical pixels. The check now measures the element inside
  the padding. A change that really lies past the shorter page's end still
  crops each side on its own.
- **report.html no longer turns a CSS value into a live link.** A value
  carrying `|` is written as `\|` so the report.md table row survives on
  GitHub, but report.html split the row on every pipe. Text after the pipe left
  its code span and a `[label](javascript:…)` in it became a live link. The
  table renderer now splits only on unescaped pipes; inline text renders
  Markdown backslash escapes and entities once (no more `&amp;lt;` or stray
  `\_`); and links and images only render for http(s) or relative targets.
- **Named grid lines no longer count as tracks.** Chromium serialises named
  lines in computed `grid-template-columns`, so adding line names read as
  `columns: 2 → 6` and skewed the grouping signature.
- **A forced-state target inside a live region no longer diffs.** The state
  layer filtered only the owner path, so a `:hover` delta on an element under a
  volatile root was still compared and counted.
- **A capture named like an `Object.prototype` key is an ordinary surface.**
  The directory index was a plain object, so a one-sided `constructor` capture
  crashed `diffStyleMapDirs` (and, when only on the base side, `diffContentDirs`
  and `auditLiveTextDirs`) instead of being reported as removed or new.
- **BREAKING: Query parameter order no longer captures one route twice.**
  `dedupIdentity` now sorts parameters by name, as `defaultLinkKey` already
  did, so `?cat=shoes&page=2` and `?page=2&cat=shoes` are one surface.
  **Migration:** the first crawl after upgrading shows the duplicate surface as
  removed; re-capture the baseline and delete its key from crawl `expected`
  lists.
- **BREAKING: A surface named like an `Object.prototype` key no longer counts as
  acknowledged incomplete UI.** `exclude[surface]` read an inherited value for
  `constructor`, so a blocked continuation on that surface skipped the
  fail-closed exit 6 without any exclusion file. **Migration:** such a surface
  now fails closed with exit 6; make its setup deterministic, or acknowledge it
  with `crawl.incompleteUiExclude` / `--incomplete-ui-exclude`.
- **BREAKING: In-page `#anchor` clicks no longer become new crawl surfaces.** Chromium
  fires `popstate` for a fragment jump, so the navigation observer re-queued the
  current page (`docs-2`). Popstate now reports only a new path or query, or a
  hash-router fragment (`#/…`, `#!/…`). **Migration:** the first crawl after
  upgrading shows those surfaces as removed; re-capture the baseline and delete
  their keys from crawl `expected` lists.
- **BREAKING: Removing a nav label written entirely in a non-Latin script is detected.** Id-less nav labels with no
  ASCII letters or digits (`設定`, `Настройки`, `खोलें`) all keyed as `tab:` and
  merged, so removing one went unseen. They now keep Unicode letters, combining
  marks and digits in the key; existing ASCII keys are unchanged.
  **Migration:** the first run after upgrading shows the merged key as removed
  and each label's key as added; re-capture the baseline and replace the merged
  key in committed inventory acknowledgements.
- **Affected-surface analysis fails closed on a computed `import()` it cannot
  place.** `import('../x/' + name)` was read as a plain string literal and an
  aliased template prefix (`` `@/x/${name}` ``) became a bogus directory, so the
  importer's surface could be reported as unaffected. Both now mean `all`, as
  does an `import()` with a second options argument (`import('./x.json', { with:
… })`), since only an argument that is entirely one string literal is skipped.
- **`dirtyAllow` entries written as `dir/**` now match.** Allowances were
  literal path prefixes, so the `docs/**` form used by StyleProof's own config
  and the init template never matched and a docs edit refused the upload.
- **`--spec-ref` no longer aborts on an empty file in the spec directory.**
  A zero-byte blob (`.gitkeep`, an empty fixture) was treated as a failed read
  and `styleproof-ci` exited 1.
- **A receipt marker in a map value no longer stops the report publishing
  (#1015).** A state name or CSS value containing `<!-- styleproof-receipt`
  reached `report.md` unchanged inside a code span, so the publish and approval
  read-backs saw two markers and failed. Code spans now break `<!--` with an
  invisible zero-width space, and the publish read-back counts only the full
  `<!-- … -->` trailer for this run. A second real trailer, duplicate or stale,
  still fails.
- **A modifier class moved between same-shape siblings is no longer certified
  as no change (#949).** Moving `active`, `featured` or `current` from one tab,
  card or row to another, with no sibling inserted or removed, re-paired the
  siblings k-th to k-th by class. The re-pairing cancelled every difference, so
  `styleproof-diff` certified a real visual change. The nth-child shift pass now
  drops moves that only permute paths present on both sides, and never moves an
  element whose own text shows it stayed in place. Both siblings are reported.
  A sibling that was really inserted or removed still pairs as before.
- Keep the default capture worker count on cold base checkouts with a separate Playwright install by inspecting config workers in an isolated process. Preserve explicit worker arguments, `STYLEPROOF_WORKERS`, and config worker settings (#1162).
- Drop placeholder size and origin changes that exactly echo a host size reflow already proven by CSS Typed OM. Keep origin changes unless the placeholder's own size change matched that reflow and was dropped. Warn once on stderr when shared stylesheet-free UA defaults drift between base and head, naming the affected surface count and up to three distinct property changes plus an overflow count. Lazily recorded defaults present on only one side are ignored; other findings remain unchanged (#1161, #1163).
- Fix the local compare hint added in #1120. Its `git switch <base>` step carried uncommitted edits into the base capture, so a change still in the working tree compared as no change; it also failed on a ref such as `origin/main` and from a detached HEAD. The hint now captures this checkout as head, then the base from a clean `git worktree` of the base ref, installing with the project's package manager. It prints the inferred base instead of a placeholder and warns that a reused local server serves both captures the same build (#1155).
- Fix selective remap reusing every base map when a change reaches a wrapper a framework injects around every page under a name the wrapper rule did not know: Remix / React Router 7 `root`, SvelteKit `+layout`, Vue/Nuxt `App.vue`, `app.vue` and `layouts/*.vue`, the Vite `main` mount, and Gatsby `gatsby-browser` / `gatsby-ssr`. These now count as wrappers and re-capture everything (#1156).
- Keep global forced-state and pseudo-element rules reached when their extra candidates are the head subtree or framework-ignored elements (#1077).
- Restore full-page scroller declarations through CSSOM before restoring exact style attribute text, so strict style CSP cannot leave expansion overrides applied (#1077).

## [8.0.1] - 2026-10-17

### Fixed

- **Generated workflows pin the 8.x Action.** `styleproof-init` on 8.0.0
  still wrote `BenSheridanEdwards/StyleProof@v7` and the `@v7` reusable approve
  workflow, so an upgraded repo ran the 7.x Action next to the 8.x package.
  The templates, examples, reference and agent skills now pin `@v8`. Run
  `npx styleproof-init --upgrade` after installing 8.0.1; `--check` reports
  the generated workflows as stale until then.
- **The 8.0.0 notes carry a summary and migration steps**, and the README
  upgrade section covers 8.0.

## [8.0.0] - 2026-10-16

> **StyleProof 8.0.0: CI-only**
>
> StyleProof runs in CI. `--storage branch` keeps its map store warm from a
> CI job on the default branch, `styleproof-init` installs no git hook, the
> `styleproof-prepush` command is gone, and `styleproof-map` keeps a local
> capture local. Upgrade the package and the Action to major 8 together, then
> run `styleproof-init --upgrade`.

### Migration

1. Install `styleproof@^8` and run `npx styleproof-init --upgrade` with the
   same server and spec options you used at install. It moves the generated
   workflows to `BenSheridanEdwards/StyleProof@v8`, adds the `publish-base` job
   under `--storage branch`, and removes the pre-push hook an earlier release
   generated. Until then, `npx styleproof-init --check` reports the generated
   workflows as stale; after it, `--check` confirms every generated file
   matches the release.
2. Run `--upgrade` in the same change as the package bump. It deletes the
   committed hook from your checkout, so the push that carries the upgrade
   runs without it, and teammates lose the hook when they pull. A hook from
   6.1.0 or later prints one note and lets a push through in the meantime. A
   hook from 4.5.0 to 6.0.x runs `styleproof-prepush` directly, so
   `STYLEPROOF_SKIP_CAPTURE=1 git push` is the way through until the upgrade
   lands.
3. If your own hook or script runs StyleProof, or a hook from before 4.5.0
   does, `--check` and `--upgrade` name the file. Delete its StyleProof lines; CI captures both sides.
4. Add `--upload` (or `STYLEPROOF_UPLOAD=1`) to any local script that should
   publish to `styleproof-maps`.

### Added

- **CI publishes default-branch maps under `--storage branch`.** The generated
  workflow gains a `publish-base` job. On every push to the default branch it
  captures that commit and publishes its map to `styleproof-maps`, so each pull
  request based on a default-branch commit finds its base map in the store
  instead of capturing it. With `--workflow split`, this job is the store's CI
  writer: the pull request stage captures read-only and the report stage
  publishes no maps. The job runs merged code
  only, with `contents: write`. Init records the default branch in the scaffold
  marker (`branch=<name>`, from `origin/HEAD`, else `main`), because workflow
  triggers cannot read it from context. Branch-storage repos run
  `styleproof-init --upgrade` to add the job; `--check` reports the workflow
  stale until then.
- **`styleproof-map` reads the generated spec path.** With no `--spec` and no
  config `spec`, it uses `STYLEPROOF_SPEC_PATH_B64` from the generated workflow
  before the default path, the same order `styleproof-ci` uses.

- **The Action outputs name the comparison base it used.** New Action outputs
  `base-sha` (the expected "before" commit), `comparison-base`
  (`pull-request-base` or `merge-base`) and `base-tip-sha` (the trusted PR base
  tip). Before, the context step dropped the policy and the base tip that
  `resolveActionContext` returned, and none of the three reached the caller, so
  nothing recorded whether the "before" side was the fork point or the base
  tip. Under `merge-base`, `base-tip-sha` differs from `base-sha` once the base
  branch has moved. All three are empty when no PR context resolves.

### Changed

- **BREAKING: `styleproof-map` keeps a local capture local by default.** It
  publishes to `styleproof-maps` only when asked, with `--upload` or
  `STYLEPROOF_UPLOAD=1`. Before, it uploaded whenever `CI` was unset, so any
  local run published. As before, a requested upload that fails exits non-zero
  (2 for a fixable precondition, 5 otherwise). `styleproof-ci` and the
  generated `publish-base` job already pass the flag explicitly, so CI is
  unchanged. A local script that relied on the old default adds `--upload`.
- **The docs and agent skills describe StyleProof as CI-only.** The
  `styleproof-prepush` skill is gone, the reference drops the hook recipe and
  flags, and the selective-remap example runs as a CI step.

### Removed

- **BREAKING: `styleproof-init` installs no pre-push hook.** StyleProof runs in
  CI. `--storage branch` scaffolds the map store and the `publish-base` job
  that keeps it warm. `styleproof-init --check` reports a hook an earlier
  release generated as `obsolete` and exits 1. `styleproof-init --upgrade`
  deletes it. When `.githooks/` is then empty, `--upgrade` removes the folder
  and unsets a local or worktree `core.hooksPath` that Git resolves to it. A
  hook counts as generated only when every command in it is one the generated
  shim held. Any other hook that runs StyleProof keeps its bytes, and both
  commands ask the owner to delete its StyleProof lines.
  `styleproof-init --hook` exits 2 and names `--upgrade`.
  `--upgrade` also writes the scaffold marker into an unmarked pre-v7
  workflow, so the axes the old hook signalled stay recorded.
- **BREAKING: the `styleproof-prepush` command is gone.** The package no longer
  ships the `styleproof-prepush` bin or the `styleproof prepush` subcommand.
  Run `styleproof-init --upgrade` with the package upgrade: it removes the
  hook earlier releases generated. A hook from 6.1.0 or later checks for the
  bin first, so until then it prints one note and lets the push through. A
  hook from 4.5.0 to 6.0.x runs the bin directly, so pushes from that repo
  stop at the hook until `--upgrade` removes it; `STYLEPROOF_SKIP_CAPTURE=1
git push` lets a single push through in the meantime. A script that calls
  `styleproof-prepush` directly now fails with "command not found".
  StyleProof itself no longer reads `STYLEPROOF_SKIP_CAPTURE`.

### Fixed

- **The reusable approve workflow starts again.** Its github-script program
  spliced `${{ inputs.allow-self-approval }}` into the script. One expression
  makes the whole script an expression template, and GitHub caps a template at
  21,000 characters. The large-report fix took the script from 20,275 to 21,086
  characters, so every approve run failed at startup with a workflow file
  error and no jobs. The input now arrives through the step's `env:` as
  `STYLEPROOF_ALLOW_SELF_APPROVAL`, read with `=== 'true'` like the example
  workflow. The script has no expression left, so its length is not capped.
  A test fails if an approve program gains an expression, or if any shipped
  `run:` or `script:` block that has one reaches 21,000 characters.
- **Approving a large report now writes the sign-off status.** The approve
  workflow read a branch-published `report.md` and `report.json` through the
  contents API, which inlines a file only up to 1 MB. A larger file comes back
  with `encoding: "none"` and empty content, so the approval read nothing and
  stopped without a status: ticking **Approve all changes** left the check at
  "needs sign-off". Both the reusable workflow and
  `example/styleproof-approve.yml` now read such a file by its blob SHA
  (`git.getBlob`, up to 100 MB). Every receipt and trust-state check still
  runs on the bytes read.
- **Ancestor baseline reuse sees a subdirectory consumer's own changes.** Git
  names changed paths from the repository root, but `styleproof-ci` compared them
  with the spec and source roots as written relative to the consumer directory.
  For a consumer in `packages/web`, a base commit that changed only
  `packages/web/src/app.css` matched neither, so CI reused a stale ancestor
  baseline and recorded "none capture-relevant". The spec, the default `src`
  root and `ancestorBaseline.roots` are now resolved to repository paths (config
  roots from their config file's directory), including an absolute `--spec`.
  Each spec and root is also kept as written, so this change can only add
  captures. Repository-root consumers are unchanged.
- **A pull request from a deleted fork is an untrusted capture.** GitHub sends
  `head.repo: null` once a fork is deleted, and the PR head is still the fork's
  code. On `pull_request` and `pull_request_target` events the Action read that
  as a same-repository PR, so a clean verdict could turn green without
  maintainer approval. It is now untrusted, as the `workflow_run` path already
  was.
- **The approve workflow falls back to `ubuntu-latest` on an empty `runs-on`.**
  The default applied only when a caller omitted the input. A caller passing an
  unset variable, such as `runs-on: ${{ vars.STYLEPROOF_RUNNER }}`, sent an
  empty runner label, so the approve job never started.
- **Data-residue attribution survives a failed navigation that still commits a
  document.** `trackDataResidue` kept one pending main-frame navigation and cleared
  it on any `requestfailed`. A navigation that fails with a network error
  (`net::ERR_EMPTY_RESPONSE`) still commits Chromium's error page, and an older
  navigation can commit after a newer one was canceled. In both cases the epoch did
  not advance, so the old document's requests could be charged to the current
  surface. Pending navigations are now a set, and a failure removes one only when
  it is a cancellation (`net::ERR_ABORTED`, Firefox `NS_BINDING_ABORTED`, WebKit
  "cancelled"), such as a download.
- **Two more unit tests now catch the bug their titles name.** The
  `action-merge-base` forged-identity test passed only keys `resolveActionContext`
  never reads, so reading the head from `payload.after`, the PR number from
  `payload.number`, the base from `merge_commit_sha`, or identities from a
  `workflow_run` block on a `pull_request` event stayed green. Each field now holds a
  distinct forged value, and each of those bugs fails it. The approve-runner test
  compared the `runs-on` line with a fixed string. It now evaluates the expression for
  an empty, single-label, `ubuntu-latest` and JSON-array input, so a wrong expression
  fails and an equivalent rewrite passes. Product code is unchanged.

## [7.7.0] - 2026-10-12

### Fixed

- **Two more report tests now fail when the behaviour their titles name
  breaks.** "4-side padding aggregates in counts and Markdown" matched
  `/padding/`, which the four longhands also match. It now requires the
  `padding` shorthand row and rejects any longhand. "Order and nesting
  preserved between JSON and Markdown" never read the Markdown. It now
  gives three surfaces their own changes, checks that the Markdown lists
  them in the JSON's order, and checks that each change sits under its own
  surface. Each was checked against a planted bug.
- **Sixteen unit tests now catch the bug their titles name.** Tests in `ack-ledger`,
  `action-bash-portability`, `action-context` and `action-merge-base` stayed green
  when a planted bug broke what their titles promise: a padded or empty ledger value,
  a missing `report.md`, an incomplete or malformed SHA, a lookalike fork repository,
  and a `..` repository part, among others. Each now fails with that bug and with a
  second one of a different form. Titles and product code are unchanged.
- **Docs-only and test-only pull requests can merge again.** `action-dogfood` and
  `round-trip` are required checks, but their workflows only started when product
  paths changed, so on any other pull request the checks never reported and the PR
  stayed blocked. Both workflows now start on every pull request, and a path-filter
  job skips the dogfood when no product surface changed: a skipped job counts as
  passing. The filter fails closed: if it does not run, the dogfood does.

- Failed API requests remain attributable after a canceled main-frame navigation
  (including downloads) followed by an SPA `pushState` transition. The armed
  failed-data-request gate now receives these failures instead of silently
  losing them; genuine cross-document handoffs retain their attribution. (#821)

- **Visible changes remain reviewable after document scrolling.** Capture records
  the viewport's scroll origin alongside document-space element boxes. Visible
  additions/removals now require review when a surface scrolls vertically or
  horizontally; horizontal-scrolled style changes retain their report crops.
  The report CLI also exits 1 and names reviewable element changes when no
  matched-element restyle exists. Style/state-only consistency failures retain
  their diagnostic summary instead of claiming zero element changes.
  Existing box semantics and unscrolled captures
  are unchanged. Legacy maps assume zero origin; recapture affected scrolled
  baselines to obtain correct visibility evidence. (#816)

### Added

- **The browser dogfood pins eleven more UI change classes.** `test/pr-surfacing.e2e.spec.ts`
  now proves each of these end to end:
  - a `::marker` or `::placeholder` restyle;
  - an `::after` added on head only, and a `::before` removed;
  - a dropped `:hover::after` restyle, and a dropped `:hover` that hid a `::before`;
  - a dropped `:hover` on a `<summary>`, a `[role="button"]` and a `[tabindex]` element;
  - an `::after` transition-duration change;
  - an input left focused by setup surfacing nothing.

  For each, a planted bug in the capture or diff path had passed both the unit and
  the browser suites; the new test fails with that bug and with a second one.

- Opt-in report Action `comparison-base: merge-base` derives the fork point from
  GitHub using trusted immutable base/head commits. The default remains
  `pull-request-base` with no comparison request. Invalid or unavailable provenance
  fails closed; source binding, receipt validation and fork approval stay intact.

### Changed

- **Forced-state capture uses fewer browser round trips.** Each forced-state
  read combines its target-liveness check and style flush with the snapshot on
  the same CDP session. Reset flushes remain separate, and targets and states
  are still processed serially. Capture limits, coverage and map format are
  unchanged.

## [7.6.0] - 2026-10-07

### Added

- **The approve reusable workflow takes a `runs-on` input.** The approve job
  was fixed to `ubuntu-latest`, and GitHub-hosted runners bill the calling
  repository. A private repository with no Actions minutes, or one behind a
  billing or spending-limit block, never started the job, so ticking
  **Approve all changes** did nothing. Callers can now pass one runner label
  or a JSON array of labels, such as `'["self-hosted", "linux"]'`. The
  default stays `ubuntu-latest`, so existing callers are unchanged.

### Fixed

- **Eight unit tests now fail when the behaviour their titles name breaks.**
  The tests for the advisory content count, its Markdown header count, the
  surfaces with content changes, the clean content-only headline,
  `styleproof-diff --max` truncation, the logical-longhand drop in report
  counts, and the map-store restore-attempt default and override all passed
  on broken code. They compared the code with itself, ran their assertions
  only when the code under test already agreed, matched text the bug left in
  place, or never called the product. Each now asserts a written-out value and
  was checked against a planted bug.

## [7.5.1] - 2026-10-06

### Fixed

- **Report crops follow the full-page screenshot geometry.** Capture preserves
  each element's driven-state `rect` for visibility, correspondence, and layout
  comparisons, and records a separate optional `screenshotRect` for expanded
  nested-scroller screenshots. Report crops, annotations, and pixel attribution
  use that screenshot box, so scrolled content points at the right pixels without
  dropping visible added/removed elements from the review gate. Expansion restores
  scroll offsets and inline CSS values and priorities, including `!important`,
  before further capture reads. Recapture affected nested-scroller baselines to
  populate the new screenshot geometry; older maps fall back to `rect`.
- **JavaScript config policy is honored during capture and comparison.**
  Synchronous consumers now load `styleproof.config.mjs` / `.js` instead of
  dropping their coverage and product-state settings or reading stale sibling
  JSON. Original module paths, CommonJS `.js` packages, relative imports,
  top-level await, config logging, and the caller's working directory work;
  background handles opened by config imports cannot stall a successful load.
  Invalid policy and module errors fail closed, including values that JSON
  serialization would otherwise omit.

- **Ancestor baselines recapture after relevant source and config changes.**
  Cache-first CI now treats every supported `styleproof.config.ts` / `.mjs` /
  `.js` / `.json` as capture-relevant, including package configs. Git filenames
  containing Unicode, quotes, tabs, or newlines retain their real paths, and
  renames check both the old and new locations, so these changes cannot silently
  reuse an older baseline. Docs-only changes remain eligible for reuse.
- **Approval callers grant `pull-requests: write`.** GitHub authorizes comments
  on a pull request with `pull-requests`, never `issues`, so the documented
  approval permissions (`pull-requests: read` plus `issues: write`) could not
  edit the report comment. A reviewer's tick turned the `StyleProof` status
  green and then failed the approval run with a bare 403; a refusal set the
  status red but left the box ticked and posted no explanation. The
  `styleproof-init` approval caller, this repository's caller, the example and
  the report delivery contract now grant `pull-requests: write` and drop the
  unused `issues: write`. The reusable workflow names the missing permission
  instead of failing with a bare 403. Generated callers: `styleproof-init --check`
  reports `styleproof-approve.yml` stale and `styleproof-init --upgrade`
  refreshes it. Hand-written callers: change `pull-requests: read` to
  `pull-requests: write`.

## [7.5.0] - 2026-10-05

### Changed

- **Visible element additions/removals on paired surfaces are review-required.** A
  visible (non-zero rendered box, not `display:none` / `visibility:hidden` /
  `opacity: 0`, inside the captured viewport) element added or removed inside an
  otherwise paired surface now elevates into `reviewableCounts.dom` and needs
  **Approve all changes** (`STYLE_REVIEW_REQUIRED`), with before/after crops like
  style diffs when content comparison is enabled. Invisible or zero-size DOM
  churn, pure text-content changes, retags, and live/age/clock regions stay
  advisory. Same class of gate elevation as navigable Global chrome (#766).

### Fixed

- **Added/removed elements no longer claim they "render identically".** When a
  one-sided structure crop matches on both screenshots, the report now says there
  is no distinct before/after crop for the added/removed element — not that the
  change has no visible effect. A shared parent crop is tried first when the leaf
  region is pixel-identical.

## [7.4.0] - 2026-10-05

### Fixed

- **Full-page screenshots follow nested overflow scrollers.** Capture used Playwright
  `fullPage`, which only covers document scroll height. Apps that put the page in a
  fixed-height shell with an inner `overflow: auto|scroll` region (a common app-frame
  pattern) produced viewport-tall screenshots, so below-the-fold report tiles and
  crops were blank. Capture now temporarily expands those scrollers (and height-clipped
  ancestors) for the screenshot, then restores layout. Document-scrolling pages are
  unchanged.

## [7.3.0] - 2026-10-05

### Added

- **Stylesheet-derived forced-state read scope (opt-in).** `forcedStateScope:
'stylesheet'` (capture, runner, surface, variant and live-state option) reads
  each forced `:hover`/`:focus`/`:active` delta over only the elements the page's
  state selectors can reach: the control's subtree, its parent's subtree when a
  sibling combinator follows a state, or the whole document (warned) for
  `:has()`, `:focus-within`, shadow selectors, `:nth-*(… of S)`, `@scope` or an
  unreadable stylesheet. On a populated board of ~1,400 elements and ~210
  controls, whole-document reads needed over a million element reads and did not
  finish within the surface timeout; scoped reads complete inside the default
  32,000 budget and certify the state layer. The default stays `'document'`, so
  captured output is unchanged unless you opt in. Scoped reads do not record
  layout ripple on neighbours (the control's own delta is still captured).

- **Selective remap greppable `cold_reason=` (observe-only).** Opt-in-off and
  unbounded full plans now emit `cold_reason=opt_in_selective_off` /
  `cold_reason=selective_all` on the selective decision log
  (`styleproof: selective-remap cold_reason=…`). Soft-pass HOLD — honesty only,
  no Soft-pass lift / RECEIPT AC5 claim. (#775)

- **Unit coverage floor + staged e2e on pre-push.** CI (Node 22) and
  `npm run test:coverage` enforce a measured `dist/` line floor of **40%** via
  Node's built-in `--experimental-test-coverage` (baseline ~41.5% on tip
  `6155b54`, minus small slack). `pre-push` still runs unit tests, and when
  staged/pushed files touch capture/diff/report/runner it runs `test:e2e`,
  skipping with a clear warning when Chromium is missing. Soft-pass untouched.
  (#773)

### Fixed

- **Split-workflow examples use the supported capture orchestration.** The old
  example started the base and head production servers on the same port without
  stopping the base server; the head readiness check could therefore succeed
  against the wrong build. Both examples now match the generated split,
  artifact-storage review gate, including managed server lifecycle and capture
  outputs metadata. Setup instructions generate all companion files together.
  A regression test prevents the examples drifting from the scaffold. New-surface
  review and certification policy are unchanged.

- **Report headline leads with distinct changes, not property tally.** A
  multi-property restyle (e.g. one Flex group with expanded currentColor
  longhands) used to bold-lead with `**14 computed-style difference(s)** across
1 distinct change(s)`, calibrating Opening severity to the property count.
  The line now leads with `**1 distinct change** (14 computed-style
difference(s))…` so the above-fold number matches the reviewable group
  count; expandable "Show all N" in the body is unchanged. No gate or Soft-pass
  change. (#770)

### Changed

- **Navigable Global chrome additions gate (#766 A-narrowed).** A shared navigable
  affordance added as Global chrome (Inventory-class link/tab/nav-button that also
  qualifies for Global chrome grouping) elevates into `reviewableCounts` /
  `STYLE_REVIEW_REQUIRED` for certify and review-gate. Non-navigable Global chrome
  and per-surface-only structure stay advisory; migration unchanged; advisory mode
  stays non-blocking for style. Ambiguous multi-base navigable adds fail closed
  toward reviewable. Report copy no longer claims DOM structure never changes the
  verdict when elevated navigable chrome adds are present. Soft-pass HOLD — Approve
  still clears only `STYLE_REVIEW_REQUIRED`.

- **`captureText` defaults to `true`.** Unset `captureText` on `defineStyleMapCapture` /
  `defineCrawlCapture` / `captureStyleMap` now records each element's own text so
  own-text identity pairing (#753) works for cold adopters without discovering a
  flag. Explicit `captureText: false` remains the privacy / storage opt-out
  (regulated copy, huge live text surfaces). `styleproof-init` scaffolds set the
  flag explicitly with a pairing comment. Maps captured without text stay
  positional until both sides are re-captured; no format bump; `--include-content`
  stays opt-in and does not auto-enable. Soft-pass untouched. (#772)

- **Buyer-story product-state stamp.** Example `home` and the live README capture
  now declare matching `productState { id: 'demo-home', revision: 'fixture-v1' }`
  so the inlined report proves comparable (no above-fold unproven warning).
  `example/styleproof.product-state.json` is pruned to `{}` while remaining
  present so the declare-or-fail-closed gate stays armed for new pairs; a stale
  `"home"` acknowledgement after the stamp would fail closed. Live dogfood
  asserts flip from declared-legacy greps to empty ledger + comparable.
  Matching `productState {id, revision}` remains the only certifying path;
  `legacyPairs` never certify. Unit tests unarm the live ledger via
  `STYLEPROOF_PRODUCT_STATE=` in `scripts/run-node-test.mjs` so unstamped
  `home@*` fixtures are not fail-closed by upward config discovery.

## [7.2.1] - 2026-10-01

### Fixed

- **The inventory reports an id-less navigable affordance a surface gains.** A
  tab or nav button without a stable id is keyed by its label, so it shared
  that key with every same-labelled affordance in the run: a new tab whose
  label another surface (or another strip on the same surface) already offered
  disappeared into the run-wide union and the audit said "navigable set
  unchanged". Additions are now also read per surface (base and head paired by
  capture key) and captures count same-key affordances per surface
  (`NavigableItem.count`, present only when more than one), so the addition is
  reported. A pure reorder adds nothing. Removals and the removal gate are
  unchanged, and additions still never gate. Keys are unchanged and old maps
  stay readable, but captured inventory output changes: regenerate baselines
  with this version. Until then a surface that already rendered two
  same-labelled affordances can show one informational (non-gating) addition.
  (#754)
- **An element added on every surface is listed once under Global chrome.** With
  `--include-content`, an element added (or removed) identically on every
  captured surface base that renders its container — a new link in a
  persistent sidebar nav — was repeated as one advisory "element added" entry
  per surface. It is now one **🧱 Global chrome** entry above the advisory list,
  with one crop, the surfaces it appeared on, and a headline line; `report.json`
  adds `content.globalChrome` and `content.changes` counts each entry once.
  Like all DOM structure outside `--migration`, it does not change the verdict.
  (#754)
- **The report names spacing lost when siblings leave a parent's gap.** When a
  run of siblings stops being spaced by its container (a `display: contents`
  wrapper turned into a gapless flex column, or the siblings moved into a new
  one), their own computed style barely changes: the gap belongs to the parent
  they left. The report now reads the spacing from the rendered boxes the maps
  already carry and says so under the changed region, e.g.
  `Spacing between section.group siblings 14px → 0px`. Runs pair by the same
  container and sibling paths, or, when they moved, by a tag + class sequence
  unique on both sides. A pair whose siblings changed size along the gap (text
  reflow, content) is never reported. Explanation only: `report.json` carries
  it as `spacing` on the region, and counts and the verdict are unchanged. (#755)
- **An inserted or re-parented sibling no longer invents diffs (#753).** Inserting
  a tab into a strip of same-class tabs paired later tabs with their positional
  neighbours, so the report (and the certification diff) showed the active tab's
  colour and border moving to the next tab, and the advisory content section
  listed shifted tabs as relabelled. A group of sections moved into a new wrapper
  read as "element removed" for each section, and when the wrapper shifted their
  geometry a real restyle on a moved section was certified clean. When both
  captures recorded own text (`captureText: true`), an element whose tag and own
  text are unique on both sides now pairs by that identity before the positional
  passes — in certification, report presentation, and the content layer alike.
  Its ancestors pair only when every identified descendant agrees on one
  destination with the same tag, class, and component, and its unidentified
  descendants follow it. Duplicated text, disagreeing descendants, and replaced
  hashed identities (`id`, `data-testid`, `data-style`, `href`) stay unpaired and
  fail closed as before. The inserted tab is one advisory "element added", a
  moved group is no longer "removed", and a real restyle on a shifted or
  re-parented element gates at its head path. Text is compared in memory only
  for the pairing, never emitted or diffed. Maps captured without `captureText`
  behave exactly as before; no capture format change and no baseline
  regeneration.
- **New and removed surfaces now show the whole captured page, not only its
  top viewport (#756).** A one-sided surface was cropped to its first viewport
  (captioned "top viewport of page"), so approving a new surface covered
  content below the fold the reviewer never saw. The report now renders the
  full-page screenshot as numbered viewport-height tiles, each captioned with
  its part and pixel range (e.g. part 2 of 3, 600–1200 of 1500px). Past 8
  tiles it states exactly how much is shown and that the rest is not (e.g.
  showing 800 of 1234px, the remaining 434px not shown in this report).
  `report.json` keeps `image` (the first tile) and adds `images`,
  `shownHeight`, and `capturedHeight`; the Action's receipt check accepts them.
- **Global chrome no longer claims changes confined to one surface base (#752).**
  A change seen only on several widths of one surface base (e.g.
  `settings-profile @ 1024, 768`) was promoted under "🧱 Global chrome changes —
  across all N captured surface base(s)" whenever another base changed the same
  element differently. A change group is now promoted only when it spans more
  than one surface base itself; the rest render as ordinary per-surface changes.
  The report and `styleproof-diff` banner now state the real span
  (`across X of N captured surface base(s)`, "all N" only when X equals N) and no
  longer say the change rode a frame "every view draws".

## [7.2.0] - 2026-09-28

### Changed

- **Report UX redesign (verdict-first).** The report leads with
  `N change(s) need review` and one card per distinct change (human label before
  the selector, e.g. **Page title** `div.page-title`). Green certification
  stays hidden; failures/warnings collapse under a default-closed Evidence
  section. Product-state identity warnings sit above the fold in plain language
  when unproven and are omitted when proven. Mid-report surface-base glossary
  dropped (see `docs/REFERENCE.md`). One primary before/after crop; highlight
  overlay and zoom sit under an optional toggle. `currentColor` follow-ons nest
  under the primary `color` property. Review-gate **Approve all changes**
  semantics unchanged.

### Fixed

- **Map-store publish fallback authenticates like the isolated path.** The
  consumer-checkout fallback (`pushViaConsumerCheckout`) fetched and pushed
  bare — under `persist-credentials: false` or `-c`-scoped checkout auth there
  is no ambient credential, so the fallback could never work on a private
  remote. It now carries the same effective headers (`STYLEPROOF_MAP_STORE_TOKEN`
  or the checkout's discovered `http.*.extraheader`).

- **A surface a pull request adds is no longer reported as `PARTIAL_BASELINE`.**
  Under `--spec-ref` the base runs the head harness, so a newly declared surface
  was attempted on base, failed there (its route did not exist yet), and blocked
  the run as baseline repair debt that approval cannot clear. `styleproof-diff`
  and `styleproof-report` now set such a base failure aside only on positive git
  evidence: the head harness (the spec located in the head tree and bound to the
  head manifest's `specHash`, so a capture run from a package directory works
  from the repository root) declares
  `key: '<name>'`, the base harness does not mention `<name>` at all, and the
  head captured the key. The surface is then reviewed as new and needs sign-off
  like any other visual change, and `styleproof-diff --json` / `report.json`
  list it in an additive `undeclaredOnBase` field. A surface declared on both
  sides whose base capture failed stays `PARTIAL_BASELINE`, as does a new
  surface whose head capture failed; git errors, `@auto` keys, and missing
  SHAs keep the failure.

- **CLI test harness reports the child's real error when `--json` output is
  missing.** A spawned CLI that exits early used to surface as an
  undiagnosable `ENOENT` on `readFileSync`; `readSpawnedJson` now throws the
  child's exit status, error, and stderr.

- **Prototype-named elements no longer poison the capture probe cache.** The
  in-page capture keyed its UA-default and element-probe caches with
  page-supplied tag names on plain objects, so an element whose tag matched an
  inherited `Object.prototype` member — `constructor`, `watch`, `unwatch`, or
  `__proto__` — read the inherited value instead of probing: `defaultFor`
  returned a function or prototype as the "defaults", and `snap` then recorded
  every computed property as non-default (~470 bogus props per element,
  surfacing as false-positive diffs). The caches are now null-prototype
  lookups, and `auditRemovals` uses `Object.hasOwn` for the same reason.

## [7.1.0] - 2026-09-27

### Security

- **`report.html` no longer renders markup from captured CSS values or map
  metadata.** HTML comments were staged before code spans, and code spans only
  understood a single-backtick fence, so a value containing a backtick and
  `<!-->` escaped its `<code>` and became live HTML. `<sub>` and `<summary>`
  lines were copied verbatim, so a map's `variantKey` reached the page
  unescaped. Code spans now honour any fence length and stage first, only the
  generator's own `<!-- styleproof-… -->` comments pass through, and caption
  and summary text is escaped like every other line.
- **GitHub Packages mirror installs without dependency scripts.** The mirror
  job holds `packages: write`; it now runs `npm ci --ignore-scripts` (building
  `dist/` explicitly, as before) and checks out with
  `persist-credentials: false`, matching the release job.

- **Fork PRs never auto-green.** In the capture/report split the untrusted
  `pull_request` capture job uploads _both_ the base and head maps, so a fork
  could upload identical maps and receive a green `StyleProof` status from the
  trusted `workflow_run` job. When the captured head repository differs from
  the base repository (or is missing from the `workflow_run` payload — fail
  closed), the Action now treats the verdict as advisory: it never sets the
  status to success automatically, even on zero diff, and posts `pending`
  (`Fork PR — maps captured in an untrusted job; maintainer approval required`)
  with the **Approve all changes** box in the comment. The approval workflow
  (reusable and example) accepts that pending status, and a clean verdict only
  when the trusted `report.json` carries `untrustedCapture: true`. Certification
  failures stay red and unapprovable; same-repo PRs, including Dependabot, are
  unchanged. Docs and scaffold comments no longer call the split "fork-safe".

- **Branch-publish receipt read-back requires exactly one receipt.** The
  publisher's read-back accepted any `report.md` that _contained_ this run's
  receipt; a duplicated or second (stale/injected) `styleproof-receipt` marker
  now fails closed, matching the approval workflow's exactly-one rule.
- **Style-map reads are size-capped.** `loadStyleMap` read a capture file with
  no size bound and gunzipped it with no output limit, so a gzip bomb in an
  untrusted fork capture could exhaust the trusted report job's memory. Reads
  now fail closed above 256 MiB on disk (`MAX_STYLE_MAP_FILE_BYTES`) or 1 GiB
  decompressed (`MAX_STYLE_MAP_DECOMPRESSED_BYTES`) — far above real maps,
  which the Action's evidence binding already limits to 16 MiB per file. An
  optional second argument lowers the caps.
- **Map-supplied strings are escaped in the report and PR comment.** Live-state
  candidate labels (`tag`/`cls`/`reason`), variant keys, data-residue
  surface/endpoint/reason text, live-text samples, critical-obligation notes,
  retag details, component props, and changed-element names were interpolated
  raw, so a newline in a captured `tag` could inject whole lines into the bot
  comment — a fake verdict, a second **Approve all changes** box, or a forged
  `styleproof-receipt` marker. Prose now goes through `escapeInlineMarkdown`
  (control characters collapse to spaces, Markdown/HTML metacharacters are
  escaped, `@` mentions are neutralised) and code spans collapse control
  characters. `safeKey` also replaces control characters; ordinary surface
  keys render exactly as before.
- **The review gate only honours a canonical prior approval.** On a re-run the
  Action accepted any existing `StyleProof` success status as a sign-off; it
  now also requires the status creator to be `github-actions[bot]`, the same
  check the approval workflow applies. Note: an approval workflow whose
  `token` secret is a PAT writes its sign-off as that user, which a re-run no
  longer honours — use `GITHUB_TOKEN` (the scaffolded default).
- **Action inputs no longer reach script source.** `baseline-dir`,
  `fresh-dir`, `report-branch`, `status-context`, `report-retention-days`,
  `report-storage`, `mode`, `require-approval`, `include-content`, and
  `base-capture-failed` were spliced into `run:`/`script:` bodies as
  `${{ inputs.* }}` text; they now travel through `env:` (the reusable
  approval workflow's `status-context` too). `report-retention-days` is
  validated as a positive integer in branch mode as well as artifact mode.
- **Scaffolded workflows keep tokens out of `.git/config`.** The one-job
  `styleproof-init` layout installs and runs PR code with `statuses: write`,
  yet checked out with persisted credentials; it now sets
  `persist-credentials: false`, and with `--storage branch` hands the map
  store a step-scoped `STYLEPROOF_MAP_STORE_TOKEN` instead (report
  publication already uses the API). The map-store prune step no longer clones
  from an `https://x-access-token:<token>@…` URL, which persisted the token in
  the clone's config; it authenticates through a credential helper that reads
  `GH_TOKEN` from the environment. Re-run `styleproof-init --upgrade` to
  refresh existing scaffolds.
- **Release workflow hardening.** `release.yml` ran `npm ci` — and with it
  every dependency install script — while holding `contents: write`,
  `id-token: write`, and a persisted checkout token. It now installs with
  `npm ci --ignore-scripts`, checks out with `persist-credentials: false`, and
  gives only the version-tag and major-tag pushes the token, through a
  step-scoped credential helper.
- **Third-party actions are SHA-pinned.** `softprops/action-gh-release`
  (v3.0.3), `fallow-rs/fallow` (v3.28.0), and `gitleaks/gitleaks-action`
  (v3.0.0) are pinned to the commit their `v3` tag resolved to, with the tag in
  a comment; first-party `actions/*` keep their major tags.

### Added

- **Detection-rate corpus (`bench/`).** `npm run bench:detection` measures the
  detector end-to-end: 56 seeded mutations on a deterministic fixture go through
  real `captureStyleMap`/`diffStyleMaps` capture and diff — 46/46 observable
  changes surfaced, 7/7 computed-identical rewrites stayed silent, 3/3
  documented boundaries held. Receipt: `bench/detection-corpus.results.json`;
  method and caveats: `bench/detection-corpus.review.md`. Benchmark only — not
  part of the published package.
- **CI selective remap is opt-in and fail-closed (#733).** `STYLEPROOF_SELECTIVE_REMAP=1`
  or `affected.selectiveRemap: true` lets `styleproof-ci` re-capture only surfaces the
  affected-surfaces engine proves reachable and reuse base maps for the rest — only when
  a usable base map set is present and the verdict is scoped. Missing/invalid graph,
  surfaces map, base, or an unbounded `'all'` verdict falls back to a full remap with a
  loud CI log (selective ON/OFF, recapture/reuse counts, reason). Soft-pass HOLD: no
  soft-green; compare stays fail-closed on real diffs. Default (opt-in off) is unchanged
  full remap. One-command install unchanged.
- **Map-restore hit observability (#734, Soft-pass HOLD).** `styleproof-ci` and
  `styleproof-map --restore` emit one greppable stderr line per restore decision:
  `styleproof: map-restore side=… sha=… base_hit=exact|ancestor|miss` with
  `ancestor_reuse_from=<sha>` on ancestor reuse and structured `cold_reason=<enum>`
  on miss/cold (including `no_bundle`, `compat_mismatch`, `no_store`, ancestor_*
  reasons, and reserved `opt_in_selective_off` / `selective_all` for #733). Observe
  only — does not soft-green, skip-as-pass, or weaken gates. See
  `docs/REFERENCE.md` § Map-restore hit observability.
- **Detection corpus runs in CI.** A dedicated `detection corpus` job runs
  `node bench/detection-rate.mjs --check` on Node 22 with Chromium, and the
  stable `required` check now depends on it — a detection regression fails the
  PR instead of only showing up in a local re-run.

### Fixed

- **Map-store restore authenticates its branch probe.** `lookupBranch`'s
  `ls-remote` ran bare, so a private remote answered it with a credential
  prompt (`could not read Username for 'https://github.com'`), which failed the
  restore as an infrastructure fault before the authenticated clone was even
  attempted — the store read as write-only. The probe now carries the same
  auth headers as the clone (`STYLEPROOF_MAP_STORE_TOKEN` when set, else the
  checkout's discovered `http.*.extraheader`). Public remotes were unaffected —
  anonymous `ls-remote` succeeds — which is why only private consumers hit it.

- **Unit suite no longer rebuilds `dist/` mid-run.** The privacy check listed
  package files with `npm pack --dry-run --ignore-scripts` in the live
  checkout, and npm 10 (bundled with Node 18/20/22) runs `prepare` (`tsc`)
  anyway — so its unit test rewrote the shared `dist/` while other test files
  imported it, flaking them with `does not provide an export named …`. The
  check now packs a lifecycle-stripped copy of the `files` allowlist (the
  scanned file list is unchanged), and `scripts/run-node-test.mjs` fails the
  run if any test modifies `dist/`.

- **The plain-English summary no longer misreads hairline borders.** A
  `border-width` starting with `0` counted as "no border", so `0.5px → 1px`
  read "gains a 1px border" and `1px → 0px 1px` read "loses its border". Only
  a value whose every side is zero now counts as no border.
- **`styleproof-capture <url> --help` prints help.** Help was only recognised
  as the first argument, so `--help` after the URL exited 2 with
  "unknown flag", unlike every other command.
- **Next.js route discovery skips folders the App Router never serves.**
  Private `_folder`s and intercepting-route folders (`(.)x`, `(..)x`,
  `(...)x`) were emitted as non-dynamic routes such as `/_drafts` and
  `/feed/(.)photo`, so a generated spec navigated to 404 pages and listed
  them in `expected`.
- **Breakpoint discovery captures the band a fractional query opens.**
  Boundaries were rounded to the nearest px, so `(min-width: 767.4px)` (or
  `48.01em`) yielded 767 and no captured width matched the query. A boundary
  is now the first whole px where the match flips (`ceil` for `min-width`,
  `>=` and `<`; `floor + 1` for `max-width`, `<=` and `>`). Whole-number
  queries are unchanged; projects with fractional queries may see one
  auto-discovered width move by 1px and must regenerate that baseline.
- **A repository checked out at the filesystem root is no longer refused.**
  `isWithinDirectory('/', …)` compared against a `//` prefix, so
  `styleproof-ci` rejected `--spec` and the working directory as "outside the
  repository" when the repo lived at `/` (for example a container with
  `WORKDIR /`).
- **`styleproof-diff` and `styleproof-report` honour the configured map store.**
  The `--cache-branch` and `--remote` flags carried built-in defaults, so the
  `cacheBranch`/`remote` config keys and `STYLEPROOF_CACHE_BRANCH`/
  `STYLEPROOF_REMOTE` were never read in cached-map mode. A project that
  publishes maps to a custom branch or remote now restores them from the same
  place (flag > env > config > built-in, as `styleproof-map` already did).
- **`--pixels` no longer passes having compared nothing.** A paired surface
  with no screenshot on either side (captured with screenshots off) was skipped
  silently, so `styleproof-diff --pixels` printed "0 changed region(s) …
  every screenshot layer compared" and exited 0. Such a surface now reports its
  `rest` layer as `missing-both` (an uncertified layer that blocks), and an
  armed run with no paired capture fails closed with "nothing certified".
- **A live fallback under replay is no longer certified as replayed.** With
  `selfCheck: false` and `replayFrom`, a surface with no replay HAR was captured
  against the live backend (with a NON-deterministic warning) yet the ledger,
  written from settings, still said `replayed`, so the gate reported
  determinism proven. The map now records `metadata.inputs: 'live'` for such a
  capture (and its popups), and the `styleproof-diff` and report determinism
  gate downgrades a `replayed` bundle holding one to `unproven`, so any live
  surface still refuses certification. The confidence ledger and badge are
  per surface: only the surfaces whose map (or popup map) was captured live
  read `unproven-determinism`; the others keep `captured` instead of the whole
  bundle turning unproven.
- **An auth-boundary observation failure in a nested crawl state fails the
  crawl.** The in-place descent under an opened surface swallowed every error,
  including the observation failure the worker pool treats as fatal, so a
  `--crawl` that could not observe a depth-2 state still reported confidence
  `complete`. The descent now rethrows it; ordinary errors stay fail-soft.
- **A tolerated surface failure no longer masks other capture failures.**
  `styleproof-map --tolerate-surface-failures` reset ANY non-zero Playwright
  exit to 0 once one surface failure was ledgered, so a failed coverage-ledger
  or manifest test, or a crashed worker, still published a "partial baseline".
  The capture tests now record their outcomes (to a temp dir named by
  `STYLEPROOF_CAPTURE_OUTCOMES_DIR`, set only by `styleproof-map`), and the
  exit is reset only when every failed or unfinished test is a ledgered
  surface failure; otherwise the capture fails, naming the unexplained test.
- **An unreadable fatal-capture marker is fatal, not "no failure".**
  `readFatalCaptureFailure` returned `undefined` on any read error, so a marker
  that existed but could not be read safely (symlink, non-regular file, I/O
  error) let a self-check failure be tolerated and published. It now returns
  `undefined` only when the marker is absent and throws otherwise;
  `styleproof-map` treats that as a fatal failure and discards the capture.
- **Cached-map compares no longer leak restored temp dirs on an exit-2 error.**
  `styleproof-diff` / `styleproof-report` restore the map-store bundles into a
  temp workspace, but a ledger error inside the read (a corrupt coverage or
  acknowledgement ledger) exited the process before the cleanup `finally` ran.
  An exit hook now removes the workspace on every exit path; exit codes are
  unchanged.
- **Escaped quotes no longer expose quoted text to canonicalization.** A
  backslash-escaped quote (`content: "\"#fff"`) ended the quoted segment early,
  so the rest of the string was canonicalized (`#fff` → `rgba(…)`) and a real
  text change (`"\"#fff"` → `"\"#ffffff"`) compared equal. Escapes are now
  respected, so quoted text is never rewritten.
- **Surface keys named like `Object.prototype` members are no longer
  silently excluded.** The coverage guard (`coverageGaps`) and the crawl's
  `crawlCoverageGaps` tested `key in exclude`, so an expected surface such as
  `constructor` or `toString` read as a reviewed opt-out and its missing
  capture passed the guard. Only the exclusion map's own keys count now.
- **Boolean CLI flags honour an inline value.** `--allow-unasserted=false`
  used to turn diagnostic mode _on_, because the shared `styleproof-*` flag
  parser set a boolean flag to true whatever followed the `=`. Inline `true`/`false`/`1`/`0` (case-insensitive)
  now set the flag accordingly (`--no-x=false` means `--x`); any other inline
  value is a usage error (exit 2).
- **`styleproof-capture` flag parsing matches the other commands.**
  `--require-full-coverage=false` (and every other boolean flag given an
  inline value) turned the option on; it now follows the same
  `true`/`false`/`1`/`0` rule. A value flag followed by another flag
  (`--key --widths 768`) is now a "missing value" usage error instead of
  silently taking `--widths` as the key.
- **The `@playwright/test` peer range is now `>=1.45`.** It claimed `>=1.40`,
  but `freezeClock` (on by default) calls `page.clock.setFixedTime`, which
  Playwright added in 1.45 — a 1.40–1.44 install passed the peer check and
  then failed at capture time. `styleproof setup` now installs the peer range
  instead of its own hard-coded floor.
- **Base-branch inference no longer hangs on a stalled `gh`.** `styleproof-diff`
  and `styleproof-report` without a base ask `gh pr view` for the PR base with
  no timeout, so a stalled `gh` (network, auth prompt) hung the command
  forever. The call is now bounded (10s, `STYLEPROOF_GH_TIMEOUT_MS` to
  override); a timeout counts as "no PR base" and falls back to
  `origin/main`/`origin/master`/`main`/`master` as before.
- **CLI crawl e2e tests wait for their server instead of sleeping.** Test
  infrastructure only. Two `cli-flow` e2e tests slept a fixed 500ms after
  spawning their HTTP server, which a loaded runner can outlast; they now poll
  until the port accepts connections (bounded at 15s).
- **A subtree that becomes volatile only on the head now blocks certification.**
  Capture excludes a subtree that is still mutating at settle, and the diff
  skipped the union of both sides' volatile lists — so a PR that added a timer
  toggling a class on a container hid its own change and a source-bound
  `styleproof-diff` exited `0` with `certifiesFully: true`. The differ now
  separates head-only volatility (the base settled and compared that subtree)
  from volatility present on both sides. Head-only volatility is a
  certification blocker (`CERTIFICATION_FAILED` in the shared verdict):
  `styleproof-diff` exits `1` and names each `surface: path`, `--json` records
  `volatility.headOnly`, and `styleproof-report` exits `1`, drops the clean
  headline, lists the subtrees, and adds `volatility.headOnly` to
  `report.json` (only when non-empty). Volatility on both sides keeps today's
  behaviour: excluded, warned, still certifiable. The determinism self-check
  cannot hide it, because the recorded head map still carries its volatile list.
- **A subtree volatile only on the base is no longer silently uncompared.** A
  subtree still mutating at settle on the base but settled on the head was
  excluded like shared volatility, so whatever the head rendered there went
  unchecked and a source-bound `styleproof-diff` exited `0` with
  `certifiesFully: true`. It is now a reviewable change, not a certification
  blocker: `styleproof-diff` exits `1` and names each `surface: path`,
  `--json` records `volatility.baseOnly`, `styleproof-report` exits `1`, drops
  the clean headline, lists the subtrees, and adds `volatility.baseOnly` to
  `report.json` (only when non-empty; `volatility.headOnly` is then present as
  well). The shared verdict counts it as a reviewable change, so the Action
  reports `STYLE_REVIEW_REQUIRED` (approvable in review-gate mode, failing in
  certify mode) and its `changed` output is `true` — never
  `CERTIFICATION_FAILED` and never a green no-change. Head-only volatility
  stays a hard blocker; volatility on both sides is unchanged.
- **Declared live text no longer waves unrelated changes through.** When any
  declared `liveText` drifted and nothing reviewable remained, `styleproof-diff`
  zeroed the whole run's change tally, which turned other fail-closed states
  (for example a `:hover` width delta the report strips, which is
  `raw_only_no_reviewable`) into exit `0` / `NO_REVIEWABLE_STYLE_CHANGES`.
  The tally is now zeroed only when declared live text explains every raw
  delta. The geometry that live text may explain is also narrower: only
  size-type longhands (`width`, `height`, logical and min/max sizes, and the
  transform/perspective origins that derive from them) on the live element and
  its ancestors, on the base layer. Offsets such as `top`/`left`/`inset-*`,
  pseudo layers, and state deltas stay reviewable, so a positioned card that
  moves next to a drifting timestamp now exits `1`.
- **`liveText.selectors` match only what the captured path can prove.** For
  anything but a bare `.class` or type selector, an element counted as live
  when any of its class tokens was a substring of the selector — `#clock`
  matched classes `c`, `lock`, or `o`, making real text changes advisory.
  A selector is now one compound (optional type, whole class tokens, `#id`);
  an id matches only when the capture encoded it in the element's path.
  Combinators, attribute selectors, and pseudo-classes match nothing
  (fail closed). Age/clock tokens are still classified without selectors.
- **A live path on one surface no longer exempts the same path on another.**
  Declared live text was merged across surfaces by DOM path alone, so a
  timestamp drifting on `home` let a size-only change at the identical path on
  `pricing` drop out of review, and a source-bound `styleproof-diff` exited `0`
  with `certifiesFully: true`. Live paths are now scoped to the surface whose
  text drifted: the audit carries `surfaceLivePaths` (`{ surface, path }`), and
  the diff, the report, and the raw-residue check only exempt geometry on that
  surface. `livePaths` is unchanged (the union, for display).
- **`styleproof-diff` no longer calls an unbound exit `0` certified.** Without
  `--expected-before-sha`/`--expected-after-sha` the source binding is
  unverified, so the run is not certification even when nothing changed. The
  exit code stays `0` (the no-args local form and the design-vs-build
  two-directory form have no trusted SHAs to bind; `styleproof-report` keeps
  exiting `1` for the same unbound run), but `--help`, the summary line
  (`UNVERIFIED DIAGNOSTIC (not certified: unbound)`), and the audit trail's
  `exitReason` now say so instead of `certified — no reviewable changes`.
  The exit decision also reads the shared verdict's certification blockers
  (`src/verdict.ts`) as a backstop, with only the documented escapes (unbound,
  `--allow-unasserted`, first adoption) neutralised, so a blocker the CLI's own
  gate table misses can no longer exit `0`.
- **Map-restore observability comments scrub private consumer names (#734).**
  Comments/docs that named a private downstream Visual product tripped
  `privacy:check` denylist matching; wording now uses the anonymised
  "consumer Visual" form. Field vocabulary (`base_hit`, `cold_reason`,
  `ancestor_reuse_from`) is unchanged. Soft-pass HOLD remains observe-only.

- **The privacy check no longer publishes, or misses, what it protects.** Repo
  tooling only — no product runtime change. The private-name denylist file was
  committed to the public repo; it is now gitignored and CI reads the
  `STYLEPROOF_PRIVACY_DENYLIST` secret instead (warning, not failing, when the
  secret is absent, e.g. on forks). `npm run privacy:check` now scans every
  git-tracked text file plus the npm tarball, not just the tarball and a few
  directories, and denylist matching is case-insensitive. Hits the wider scan
  surfaced were scrubbed.

- **Every spawned Node child in the suite gets the deadlock guard (#718).**
  Test infrastructure only — no product runtime change. #712 bounded the CLI
  spawns it wired, but ~26 test files still spawn `process.execPath` children
  through raw `spawnSync`, and `--test-timeout` cannot fire while a worker is
  blocked inside a synchronous spawn — a deadlocked child still stalled the
  suite until killed by hand. `scripts/run-node-test.mjs` now injects
  `NODE_OPTIONS=--require test/no-concurrent-jobs.cjs` into the runner env,
  which reaches `--test` workers and every spawned Node child by inheritance:
  the preload disables the V8 concurrent job tiers whose parked workers are the
  deadlock's other half, so the stall class cannot form. The Maglev flags are applied only
  on Node ≥ 21 where they exist — older versions would print `unrecognized
flag` to stderr and pollute every spawned child's output — and a checkout
  path containing spaces skips the injection rather than breaking
  NODE_OPTIONS.

### Docs

- **Advisory mode is described truthfully.** The `mode` input description no
  longer says advisory "NEVER blocks CI": it never fails on style changes, but
  evidence gates (partial/degraded baseline, unacknowledged navigable removals,
  `CERTIFICATION_FAILED`, `DATA_RESIDUE_UNACKNOWLEDGED`) still fail the job, and
  a fork PR's untrusted capture stays pending until approved.
  `QUALITY_GATES.md` now names the SHA-pinned `gitleaks-action@v3`.

- **Reference and gate docs match what actually runs.** `docs/REFERENCE.md`
  now points at `StyleProof@v7`, lists every Action input (including `mode`
  and `require-state-identity`) and output (including `audit-json`) with how
  `mode`, `fail-on-diff`, and `require-approval` interact, and has a per-command
  flag reference that covers every flag of every bin plus `styleproof setup`.
  `QUALITY_GATES.md` and `DEFINITION_OF_DONE.md` no longer claim the privacy scan
  runs at commit time, and they now describe the sharded e2e job with its Firefox
  project, the four jobs behind `required`, and the pre-commit
  `fallow health --production` step. `CONTRIBUTING.md` separates the Node ≥18
  runtime support from the Node 22.13+ development toolchain.

### Changed

- **Package `files` no longer lists the deleted `docs/phase0-truth-contract.md`.**

## [7.0.2] - 2026-09-18

### Added

- **Artifact-mode storage is disclosed on the run and the comment (#709).**
  Artifact-mode runs emit a `::notice` annotation naming the mode, the
  `report-retention-days` expiry bound, and the `report-storage: branch`
  remediation, and the report comment carries a one-line expiry disclosure —
  an adopter who upgrades the Action major without an explicit `report-storage`
  input learns the mode flipped instead of discovering it through a changed
  comment link or a 404 artifact.
- **Action pin skew removed from scaffold and examples (#706).** The
  `styleproof-init` templates and the `example/` workflows now emit the same
  action majors the repository runs — `checkout@v7`, `upload-artifact@v6`,
  `download-artifact@v6`, `github-script@v9` — instead of `@v4`/`@v7`
  leftovers. The approve example's permissions comment now notes single-mode
  adopters can drop the read grant they do not use, and REFERENCE documents
  deleting a `styleproof-reports` branch after moving to artifact storage.
- **Expired-artifact approvals refuse with a remediation (#704).** Ticking
  **Approve all changes** on a report whose artifact expired or was deleted no
  longer dead-ends silently: the approval workflow unticks the box and leaves
  one bounded reply per reviewed commit naming the fix — re-run the StyleProof
  workflow, then tick again. Ambiguous or tampered evidence stays silent
  fail-closed, and non-expiry download failures still report the
  `actions: read` permission requirement.
- **Artifact-mode approval binds the uploaded bytes (#702).** The Action writes
  `upload-artifact`'s `artifact-digest` into the report comment as a
  `styleproof-artifact-digest` marker, and the approval readback now recomputes
  the downloaded zip's SHA-256 against it — a missing, malformed, duplicated,
  or mismatched digest fails closed instead of approving bytes that are not
  the upload. Branch mode is unchanged: the publication-commit read already
  pins bytes. The hosted dogfood leg verifies digest → downloaded bytes
  against a real artifact.

### Fixed

- **Blocking test children can no longer hang the suite forever (#711).**
  Test infrastructure only — no product runtime change. On this repo's
  Node 26.7.0/macOS runs a spawned CLI child could intermittently deadlock
  inside V8 job-worker teardown — finished work, never exited — and
  `spawnSync` waited indefinitely, stalling the whole suite. CLI-test
  spawns now go through `spawnSyncBounded` in `test/helpers.mjs`, which
  applies a bounded default timeout (`CLI_SPAWN_TIMEOUT_MS`, 60 s; a
  caller-supplied `timeout` still wins), and unit tests run through
  `scripts/run-node-test.mjs`, which adds `--test-timeout` (300 s) on
  Node ≥ 20 — Node 18 omits the flag and keeps the spawn bound as the
  guard. A deadlocked child now dies with `SIGTERM` and fails its named
  test instead of stalling the whole run.

### Docs

- **Review gate stays on commit statuses (#707, ADR 0005).** The Checks
  API migration was evaluated and rejected in
  `.agents/decisions/0005-commit-statuses-over-checks-api.md`: check-run
  writes are GitHub-App-only, so PAT-based approve callers would break;
  dual-writing a check and a status with the same required name can
  require both to pass; and computed-style findings have no honest
  source-file line to annotate. Revisit only if commit statuses are
  deprecated, source-line mapping becomes real, or demand for an opt-in
  Checks surface appears.

## [7.0.1] - 2026-09-18

### Removed

- **Detection benchmark.** `npm run bench:detection`, `src/detection-benchmark.ts`,
  the `bench/detection-*` corpora, and their receipts are gone. The benchmark
  measured the detector against frozen mutants but shipped no product behavior.
- **Evidence store v2.** The `styleproof store` noun, `styleproof-store`,
  `src/evidence-store.ts`, `src/evidence-import.ts`, and the map-store
  dual-write/restore path. The v2 layout was never the restore source of truth;
  the `styleproof-maps` branch is the only store. `restoreMapBundle` now returns
  the restored `MapManifest` directly.
- **Integrity receipts and repair.** `src/integrity-repair.ts`, the
  connector/integrity/source-binding receipt files, the `--manifest-digest`
  report flag, and the three integrity steps of the action dogfood workflow.
  Nothing in the product wrote those receipts; only test fixtures did.
  `CERTIFICATION_FAILED` still fails closed on incomplete evidence.
- **Audit validators and renderers.** `src/audit.ts` keeps only the audit types
  and `createAudit`; the validator/renderer half was test-only.
- **Config environment references.** `env()`, `EnvRef`, `resolveEnvReferences`,
  the `${VAR}` / `${auth.X}` syntax, and the `auth` config block
  (`auth.hudPassword`). No StyleProof command read them; secrets belong in the
  crawl `--setup` file's `${ENV}` placeholders, which are unchanged.
- **Product-state helpers.** `src/product-state.ts` and
  `src/state-recipe-go-assignability.ts` (unused by any command).
- Dead helper exports across the library: duplicated `runGit`/`gitOutput`/
  `removeDirRecursive`/`sha256`/`errorMessage`/`toSlash`/`slug` copies now live
  once in `src/util.ts` and `src/node-util.ts`; `cli-capture-source.ts` and the
  unused `cli-errors` helpers are deleted.

### Changed

- **Codebase simplification.** Every `styleproof-*` command parses flags through
  one shared kit (`bin/cli.mjs`); `styleproof-diff` and `styleproof-report`
  share one comparison preamble (`bin/compare.mjs`); the inventory, data-residue,
  legacy-pairs, and critical-states acknowledgement files are read by one
  ledger reader (`src/ack-ledger.ts`); the three GitHub branch-maintenance
  commands share one git-data client (`src/github-git-data.ts`);
  `styleproof-init` is split into a driver plus `bin/init/` templates, safe
  file writes, and hook activation. Flag names, output wording, exit codes,
  and file formats are unchanged. Unknown-flag and missing-value messages are
  now uniform (`<command>: unknown flag: --x` / `--x requires a value`); a
  valued flag given without a value (for example a trailing `--json`) is now a
  usage error (exit 2) instead of being silently ignored or swallowing the next
  flag as its value.
  The library's largest modules are split into folders with one public entry
  each: `capture/`, `runner/`, `crawl/`, `map-store/`, `report/`, `config/`
  (see `.agents/project/ARCHITECTURE.md`); every previously exported symbol
  still resolves from its old module path. Small behavior notes: state-recipe
  labels and keys containing `auth=` / `auth:` are rejected like the other
  secret keys; `styleproof-prepush` resolves the spec path with the same
  precedence as `styleproof-ci` (config → hook env → default); the crawl's DOM
  settle is deadline-based (4 s) instead of a fixed poll count.

### Added

- **Report mirrored onto the Actions run page (#700).** The Action now appends
  `report.md` to the GitHub job summary, so the verdict and summary tables are
  readable on the run page without downloading the artifact — in both storage
  modes. Image-only lines are omitted from the summary copy because crop paths
  are relative to the report directory and cannot resolve on the run page; the
  `<sub>` captions remain. A missing report fails safe instead of failing the
  step.
- **Self-contained `report.html` in every report package (#698).** Under the
  default artifact storage, reviewers downloaded a ZIP and read raw Markdown;
  the report directory now carries a rendered `report.html` sibling to
  `report.md`/`report.json` — the in-browser review surface for artifact
  storage and local output. Crop references stay relative so the page renders
  wherever the package lands; branch publications are unchanged since the blob
  view already renders `report.md`.
- **Report artifact names follow `comment-marker` (#694).** Two StyleProof
  Action instances on one PR previously collided on the immutable artifact name
  `styleproof-report-pr-<n>` — the marker disambiguated comments but not the
  artifact. The artifact is now named from the marker's sanitized inner text
  (`<marker-slug>-pr-<n>`), so distinct markers coexist. The default marker
  yields exactly `styleproof-report-pr-<n>`, leaving the approval workflow's
  canonical lookup unchanged; approval remains canonical-marker only.
- **Phase 1 structure harness (#670).** A controlled, known-a-priori DOM addition on
  the StyleProof demo (`?structure=head` injects `p.structure-callout`) now maps
  through the real capture → `diffContentMaps` → migration report path and the
  `styleproof-diff --migration` / `styleproof-report --migration` CLIs. Fail-closed
  Playwright e2e proof lives in `test/phase1-structure-harness.e2e.spec.ts` with TDD
  evidence under `docs/proof/phase1-structure-harness/`.

### Fixed

- **Artifact reports now carry the run receipt the approval readback requires
  (#696).** The `styleproof-receipt` marker — source head SHA, run ID, and run
  attempt — was appended only by the branch-mode publisher, so every approval
  attempt against a default artifact-mode publication failed closed at the
  receipt check. The Action now binds the identical marker into `report.md`
  before `upload-artifact` runs, and the product dogfood proves the whole
  approval readback — artifact list, ZIP download, entry extraction, receipt
  verification, and fail-closed handling of a missing entry — against the real
  artifact on the real run.
- **README report-access wording corrected (#692).** The access bullet implied
  only private-repository viewers need a GitHub session — true under branch
  storage, false under the artifact default, where GitHub authenticates every
  download. The README now states that every report viewer needs an
  authenticated session, and that `report-storage: branch` restores anonymous
  blob access on public repositories only.
- **`report-retention-days` is validated in artifact mode (#690).** The input
  was passed straight to `upload-artifact`, so `0` silently selected the
  repository default retention — unbounded by the 1–90-day contract — and
  non-numeric values failed at the upload step instead of at input validation.
  The Action now requires a positive integer when `report-storage` is
  `artifact` (`0` rejected explicitly); values above 90 stay legal where
  repository settings allow them, and branch mode never validates the unused
  input.
- **Same-run job re-runs republish the report artifact instead of failing
  (#688).** Artifact names are immutable per workflow run, so a job re-run after
  any post-upload failure collided on `styleproof-report-pr-<n>` and surfaced as
  `REPORT_PUBLICATION_FAILED`. The upload step now sets `overwrite: true`: the
  replacement gets a fresh artifact ID, the comment and status always link the
  newest `artifact-url`, and the run-attempt receipt binding is unchanged.

## [7.0.0] - 2026-09-14

> **StyleProof 7.0.0: Trustworthy adoption**
>
> This major release establishes the supported 7.x line after the breaking Phase 0
> and Release Confidence API removals that shipped in 6.4.0. It also includes
> one-command setup, typed configuration, advisory adoption, exact audit output,
> stricter known-truth browser evidence, and the pre-push audit-file repair.
> Existing 6.x users must upgrade the package and Action together, refresh generated
> workflows, and regenerate baselines.

### Added

- **Framework-neutral SPA route discovery (#584).** `defineCrawlCapture` now
  observes programmatic navigation — `history.pushState`, `replaceState`, and
  `popstate`, the APIs every client router funnels through — during the crawl,
  and adds each newly observed same-origin route to the surface set. Routes the
  app lands on through router redirects or a `settle` hook's client-side click
  are captured without router-specific adapters; in-page `<a href="#…">`
  anchors never reach the observer. Discovery is bounded (64 observed routes,
  3 passes), logged, reconciled by the `expected`/`exclude` coverage guard, and
  can be disabled with `observeNavigation: false`.
- Known-truth browser oracles now cover light/dark color scheme, flex/grid layout,
  `:focus-visible` with `:focus`, box shadow/radius, and transform/opacity fidelity.
  Each fixture fails closed on missing or wrong exact computed values. (#626, #627,
  #628, #629, #630)
- **Dogfood approve stub.** StyleProof now ships `.github/workflows/styleproof-approve.yml`,
  the same thin caller adopters get from `styleproof-init`, pointing at
  `styleproof-approve-reusable.yml@main`. Reviewer ticks stay inert until advisory
  dogfood enables `require-approval`. Does not change evidence confidence. (#644)
- **StyleProof-on-StyleProof dogfood.** Root `styleproof.config.ts` declares the
  real `example/demo` surfaces in advisory mode (`blocking: 'advisory'`,
  `requireApproval: false`). Same-repo PRs run `.github/workflows/styleproof-dogfood.yml`:
  capture those surfaces, publish maps to `styleproof-maps`, and run the Action
  with `fail-on-diff: false` / `mode: advisory` so a report comment links the
  run's report artifact. This check is advisory and is not part of hosted
  required CI. The synthetic `action-dogfood.yml` contract suite is unchanged.
  (#642, #643)

- **Action `comment-marker` input.** Defaults to `<!-- styleproof-report -->`.
  Set a distinct marker when more than one StyleProof Action runs on the same
  pull request so the comments do not overwrite each other.
- **Critical state obligations.** Declare the state/surface IDs that must
  produce certifying evidence in `styleproof.critical-states.json`
  (`{"<surface>": {"owner": "...", "reason": "..."}}`), via
  `--critical-states`, `$STYLEPROOF_CRITICAL_STATES`, or
  `productState.critical` in `styleproof.config.ts`. When the obligation file
  is armed, a declared ID with unproven or incomparable paired evidence fails
  closed, a declared ID with no paired evidence (lost capture, removed
  surface, or unknown ID) fails closed, and a declared ID that is also
  coverage-excluded is contradictory policy and fails closed. Obligations
  only tighten certification; comparable pairs still certify and unasserted
  scopes stay unasserted — no score, tier, or denominator is manufactured.
  Missing explicit files, malformed entries, and unbounded owner/reason
  metadata exit 2. (#442)
- **Legacy product-state pair inventory.** Declare known-legacy pairs in
  `styleproof.product-state.json` (`{"<surface>": "<why>"}`), via
  `--legacy-pairs`, `$STYLEPROOF_PRODUCT_STATE`, or
  `productState.legacyPairs` in `styleproof.config.ts`. When that ledger is
  armed, undeclared unproven pairs fail closed and cannot certify; declared
  pairs stay advisory (`certifiesFully: false`). Matching `productState
{id, revision}` remains the only certifying declare path.
  `productState.requireIdentity` pins `--require-state-identity` in config.
  Live StyleProof-on-StyleProof arms the ledger (`styleproof.config.ts` /
  `styleproof.config.json` `productState.legacyPairs` +
  `example/styleproof.product-state.json` + `$STYLEPROOF_PRODUCT_STATE` on
  `styleproof-dogfood.yml`). The declare-file path resolves from the
  discovered config directory. Flag and `$STYLEPROOF_PRODUCT_STATE` override
  that config path (empty env unarms it) so the synthetic `action-dogfood`
  suite does not inherit the live `home` ledger and stale-fail
  identity-stamped fixtures. `classifyStyleProofVerdict` reads `legacyPairs`
  so undeclared pairs are `CERTIFICATION_FAILED` for CLI, Action, and
  comment — not a soft-green `NO_REVIEWABLE_STYLE_CHANGES`. (#649)

- **Coverage config manifest** (`coverage.manifest`): declare expected surfaces via
  an external JSON file instead of programmatic `expected`. The manifest format is
  `{ "version": 1, "surfaces": ["home", "dashboard", ...] }`. Manifest surfaces
  union with programmatic expected (neither can hide a hole); config exclude wins
  over programmatic for the same key. Also adds `coverage.strict` and
  `coverage.exclude` for config-level coverage settings. (#599)

- Optional `maxForcedStateElements` and `maxForcedStateScanWork` capture limits.
  Direct capture and explicit/crawl runners can increase or decrease resource
  allowances without dropping interactive targets. Runner, surface, variant,
  and live-state settings apply to primary captures, self-checks, and popups.
  Defaults remain 2,000 elements per read and 32,000 total element reads.

- **Config-driven prune schedule defaults.** Map store prune now reads
  `mapStore.pruneRetentionDays` (default 14) and `mapStore.pruneBudgetBytes`
  (default 1.5GB) from `styleproof.config.ts`. Report store prune reads
  `reportStore.pruneRetentionDays` (default 30) and `reportStore.pruneBudgetBytes`
  (default 2GB). CLI flags still override config values. (#596)

- **Approval reusable workflow.** `styleproof-init` now scaffolds a thin caller
  workflow (`styleproof-approve.yml`) that invokes the upstream reusable workflow
  at `BenSheridanEdwards/StyleProof/.github/workflows/styleproof-approve-reusable.yml@v7`.
  Logic updates ship with releases instead of drifting in copied files. (#598)

- **Lint-artifacts workflow.** `styleproof-init` scaffolds
  `styleproof-lint-artifacts.yml`, a belt-and-suspenders guard that fails the PR
  if map artifacts (`.json.gz`, `styleproof-manifest.json`) are accidentally
  committed to a PR branch. Mirrors the `.gitignore` patterns. (#597)

- **`liveText` declaration** on `defineStyleMapCapture` / `defineCrawlCapture`.
  Opt-in (`true` or `{ freeze?, selectors? }`) so live/age/clock copy is classified
  and, when `freeze: true`, fail-closed if it still drifts. Requires `captureText: true`.

### Changed

- **Report delivery defaults to workflow artifacts (#587).** The Action gains a
  `report-storage` input: `artifact` (default) uploads `styleproof-report/` as
  a workflow artifact on the run — the PR comment links the artifact entry, and
  `report-retention-days` (default 30) bounds its lifetime. Nothing is written
  to repository git history, and the generated scaffold drops the
  report-branch publish, the close-triggered and scheduled prune jobs, and
  `contents: write`. `report-storage: branch` keeps the proven
  `styleproof-reports` orphan-branch path with its commit-bound rendered link,
  receipt readback, and prune jobs — `styleproof-init --storage branch` emits
  it. The approval workflow verifies the same receipt either way: it reads
  `report.md`/`report.json` at the publication commit in branch mode, or out of
  the run's immutable report artifact in artifact mode, so reviewer approval
  never lowers the evidence bar. Approval callers now grant `actions: read`
  (artifact readback) and `contents: read` (branch readback) — adopters with a
  hand-written or pre-v7 approve caller should add both.
- **Adoption surface consolidated (#480).** `styleproof-init` now scaffolds the
  smallest honest gate by default: one `pull_request` workflow that captures
  base and head in the same job and diffs them, maps carried as workflow
  artifacts, and an advisory gate — no `styleproof-maps` branch, no report
  branch requirement, no pre-push hook, no approval workflow. Three explicit
  opt-ins reproduce the previous architecture: `--workflow split` (read-only
  capture job plus trusted `workflow_run` report job for fork/Dependabot PRs),
  `--storage branch` (map-store branch plus the pre-push publish hook), and
  `--mode certify|review-gate` (blocking diff or reviewer approval).
  `split + branch + review-gate` emits byte-identical files to the previous
  default. A `# styleproof-scaffold:` marker in the generated workflow records
  the chosen axes so `--check` and `--upgrade` verify that mode's file set;
  scaffolds created before the marker are inferred from their existing files.
- **`styleproof-ci --no-store`.** Skips every map-store restore probe and
  ancestor-baseline reuse, captures base and head in the same job, and implies
  `--no-upload`. The default single-workflow scaffold emits it.
- **Named binaries are compatibility aliases.** The unified `styleproof` CLI
  remains canonical; every `styleproof-*` binary documents itself as an alias
  for one major version.
- **`src/index.ts` trimmed to the public contract.** The package root now
  exports the spec API (`defineStyleMapCapture`, `defineCrawlCapture`,
  `defineConfig`, discovery/recipe/determinism/affected-surface helpers), the
  three core functions (`captureStyleMap`, `diffStyleMaps`,
  `generateStyleMapReport`), and their types. Internal machinery stays
  importable only through leaf modules. (#480)
- **README split.** The README keeps the quickstart, the two modes, and the
  certification boundary; the long-form contract moved to
  `docs/REFERENCE.md`. (#480)

- **Ancestor baseline reuse is now default-on (opt-out).** When the exact base
  commit has no map in the store, CI automatically falls back to the nearest
  ancestor whose bundle exists and is compatible. Configure via
  `ancestorBaseline.enabled: false` in `styleproof.config.ts` or
  `STYLEPROOF_ANCESTOR_BASELINE=0` to disable. The `ancestorBaseline.roots`
  config key (default `['src']`) controls which directories' changes count as
  capture-relevant. (#595)

- **Platform mismatch warning is suppressed by default.** The compatibility-key
  mismatch warning that fires when local and CI browsers differ is now quiet
  unless you explicitly set `suppressPlatformWarning: false` in config or
  `STYLEPROOF_SUPPRESS_PLATFORM_WARNING=0`. The warning was noisy for adopters
  who understood the tradeoff; the exit-code behavior is unchanged. (#600)

### Changed

- Generated report workflows, supported examples, the README, and repository skills
  now use the `v7` Action and reusable-workflow aliases.
- Package and lockfile metadata now identify version 7.0.0. Dependency resolution is
  unchanged.

### Fixed

- **`.ts` config package resolution uses the config file's package root.**
  Evaluating `styleproof.config.ts` resolves `styleproof` and peer packages from
  the config file's directory and the nearest `package.json` walking up from
  that file — not only `process.cwd()`. Linked `styleproof-ci` probe worktrees
  (no `node_modules` of their own) also search the main working tree's matching
  package roots so a host install stays visible. A subdirectory config with the
  package installed at the package root — or only on the host checkout — now
  loads. If the package still cannot be resolved, the fail-closed error lists
  the searched package roots. Unloadable `.ts` still does not fall back to
  `e2e/styleproof.spec.ts` or sibling JSON. (#659)

- **Action PARTIAL/DEGRADED_BASELINE copy names the real failure.**
  `PARTIAL_BASELINE` PR-comment, commit-status, and fail-echo strings now
  interpolate the receipt surface key and SHA instead of pointing at the report
  only. `DEGRADED_BASELINE` copy claims a base capture/recapture failure only
  when `base-capture-failed=true`; the head-only path with the flag false does
  not say the base capture failed. Fail-closed gates are unchanged. (#657)

- **Honest baseline-failure attribution.** When `base-capture-failed=false` and a
  baseline or compare fault occurs, report/audit/Action text names the failing
  **surface and SHA** and no longer implies that a base recapture failed. Public
  `baselineFailures` receipts now include the bounded baseline `sha`.
  `DEGRADED_BASELINE` (`base-capture-failed=true`) remains the head-only recapture
  failure. (#651)

- **Live/age/clock text no longer masquerades as a stylesheet regression.** Server-rendered
  ages (`open 102.1d` → `open 103.1d`) are clock/live data, not a product CSS change.
  Declare `liveText` (requires `captureText: true`) so age-only drift stays advisory and
  is not `STYLE_REVIEW_REQUIRED`. `{ freeze: true }` fail-closes with a visible
  `CERTIFICATION_FAILED` error when a freeze was declared but captured ages still
  drift — never a soft-green, never a style approval. Undeclared age-driven geometry
  still reviews as before; real stylesheet changes next to an age still gate.
- **`CERTIFICATION_FAILED` integrity reasons now ship an adopter-legible repair
  path.** `connector-partial`, `duplicate-id`, and `integrity-mismatch` stay
  unapprovable as style. The report, audit trail, and Action comment name what
  broke, what to fix, and how to verify. Dogfood fixtures reproduce each state.
  (#650)
- **Config discovery from a package subdirectory.** `styleproof-map`, `styleproof-ci`,
  and the shared config loader walk upward from cwd to the git root for
  `styleproof.config.ts` / `.mjs` / `.js` / `.json`. Relative file-path fields
  (`spec`, crawl setup/exclude/out, `coverage.manifest`, `affected.graph`)
  resolve from the config file's directory, not `process.cwd()`. A missing spec
  after that walk fails closed and names every config path searched — no silent
  fallback to `e2e/styleproof.spec.ts` when a parent config exists. A JS-shaped
  `.ts` (no type syntax) is evaluated on every supported Node, including 18/20.
  Node 22 type-stripping can evaluate typed files; if that file cannot be
  evaluated (unknown `.ts` extension, or `defineConfig` cannot resolve the
  `styleproof` package), the loader fails closed and names the path and reason.
  A sibling `styleproof.config.json` never overrides a discovered `.ts` for
  policy or spec. It never returns `{}` or the default `e2e/styleproof.spec.ts`
  while that file was found. A `.mjs` / `.js` that cannot resolve the package
  still fails closed. (#645)

- A forced-state capture that uses its exact work allowance on the final state
  is complete. Further required reads still fail closed, and truncation warnings
  name both the document and aggregate limits.

- `styleproof-init` now adds `styleproof-audit.json` to the consumer `.gitignore`,
  so machine audit output written by the pre-push hook can no longer turn a
  docs-only commit into a render-affecting capture; the quarantined pre-push
  dogfood E2E is restored. (#593)

- The README called its embedded StyleProof block "the unmodified product report". It is a
  genuine run, but not unmodified: `scripts/live-readme-report.mjs` feeds a hard-coded CSS
  string to the static `example/demo/index.html`, then reorders the report's element-level
  sections, drops `report.json` from the committed bundle, repoints the crop links, and
  appends the approval box — so the block is the PR **comment**, not the report. The preamble
  now states that provenance exactly. `test/readme-live-report-provenance.test.mjs` pins each
  disclosed fact to a detectable feature of the script in both directions, so the prose and the
  script cannot drift apart again, and the count of edits is asserted rather than described. (#479)

## [6.4.0] - 2026-09-10

> **StyleProof 6.4.0: Migration Mode**
>
> This release adds migration mode for framework and design-system migrations, where
> structural changes are expected and need review alongside style changes. New
> surfaces, changed surfaces, and new/removed elements appear in dedicated gallery
> sections. V2 evidence store improves artifact integrity, and the never-again guard
> prevents committed map artifacts from blocking CI.

### Added

- **Migration mode** (`--migration` / `mode: migration`): opt-in comparison mode for
  framework or design-system migrations where structural changes are expected. When
  enabled, `styleproof-diff` and `styleproof-report` include structure changes (new
  and removed elements) as reviewable evidence alongside computed-style deltas. The
  report renders three gallery sections — **Changed styles**, **New surfaces**, and
  **New/removed elements** — giving reviewers clear visibility into migration-specific
  differences. Default certify and review-gate modes are unchanged; structure remains
  advisory unless `--migration` is explicitly passed. (#564, #566)

- **V2 evidence store with v1 fallback**: map publication now dual-writes to a v2
  evidence store layout alongside the existing v1 store, and remote reads prefer v2
  with transparent fallback to v1. This prepares for future artifact integrity
  improvements without breaking existing baselines or requiring immediate migration.
  (#553, #554)

- **Never-again guard** for committed map artifacts: CI and `.gitignore` now reject
  any committed `styleproof-maps/` or `.styleproof/` artifacts that would block
  clean-checkout builds. The guard runs in CI before tests and documents the
  recovery path for repositories that accidentally committed capture artifacts.
  (#558)

- Run browser tests in two file-level shards, with a required aggregate that verifies
  the complete test inventory and determinism receipt before passing. Retain both
  shard results and the inventory as downloadable evidence. (#500)

- Add HumanLayer's repository-scoped `show-me` skill with pinned provenance,
  MIT attribution, and StyleProof-specific review guidance. Compact views must
  stay tied to real source and evidence, preserve uncertainty, and never replace
  tests, StyleProof reports, screenshots, or exact-head CI. (#487)

- Add a source-bound, fail-closed detection benchmark runner and frozen four-case #447
  pilot corpus. The committed receipt covers two computed-style changes, one
  cross-element hover change, and one equivalent-color no-op, with exact artifact
  hashes and atomic publication checks. This is diagnostic repository tooling only:
  it does not claim the full #447 corpus, class-wide recall, whole-application
  coverage, or a package release.

- Baseline capture failures now survive as bounded `{ key, reason }` receipts in diff JSON and `report.json`, while raw exception text stays private. Markdown renders from that same receipt within its display budget, matching failed baseline surfaces are labeled and counted as repair debt instead of first adoption, and unrelated head surfaces stay genuinely new. `styleproof-diff` fails closed with exit 1 for any partial baseline, never reports repair debt as clean or fully certified, and the Action rejects missing, malformed, or contradictory receipts before publishing its trust state. (#491)

- `styleproof-map --prove-determinism` runs the #400 five-run oracle over your own
  captures. It captures the declared surface set five times in fresh contexts, requires
  every canonical map hash to match, writes `styleproof-determinism.json` beside the maps,
  and records the new `determinism: oracle-proven` basis in the coverage ledger — strictly
  stronger than `self-checked`, and accepted by the gate exactly like it. A flake discards
  the bundle before the manifest is stamped, so a nondeterministic capture can never become
  a baseline; the four scratch bundles are always cleaned up. Opt-in, because it costs five
  capture runs. `determinismRunReceipt(entries)` is exported so every producer builds run
  receipts through one key-sorted code path. Until now the oracle ran only over StyleProof's
  own browser fixture in CI: it was exported and CI-exercised, but no consumer could get the
  five-run proof for their own surfaces, and nothing in `src/runner.ts` or `bin/*.mjs`
  called it. (#476)

- Opt-in pixel gate (`styleproof-diff --pixels`, `diffStyleMapDirs({ pixels: true })`):
  the screenshots every capture already writes (`<surface>.png` plus the forced
  `:hover` / `:focus` / `:active` layers) are compared pixel for pixel, and every
  changed region is attributed to the captured elements under it, smallest box first.
  Pixels are the rendered effect, so the gate sees what computed styles cannot —
  image content, canvas paint, font rasterisation — and needs no base/head element
  correspondence. Anti-aliasing noise is tolerated (YIQ threshold, minimum region
  size); a region or a screenshot layer present on one side only exits 1. Results
  land in `--json` under `pixels`, never in the computed-style counts. (#473)

### Removed

- **BREAKING.** The Phase 0 truth contract and the Release Confidence layer are
  deleted: `src/phase0-contract.ts`, `src/release-confidence-manifest.ts`,
  `src/release-confidence-project.ts` and `src/release-confidence-summary.ts`,
  about 3,300 lines that validated a JSON document against itself and then wrapped
  it in a digest. They produced one Markdown line and one JSON sidecar that this
  same repository re-parsed; no external consumer existed. They also could not
  certify a real two-directory compare, so the fail-closed default read as a
  finding on clean runs. Removed with them: every `phase0*` / `releaseConfidence*`
  package export, the `releaseConfidence` field in `report.json`, the
  `styleproof-release-confidence.json` sidecar, the `--manifest-digest` flag on
  `styleproof-publish-report`, and the Action's `release-confidence-digest`
  output. `src/confidence-ledger.ts` — the reviewer-facing completeness signal the
  layer duplicated — is untouched, as is `docs/product-state-comparability.md`.
  ADRs 0003 and 0004 are marked superseded rather than deleted. (#475)

  Three consequences for the gate, all intended:
  - `styleproof-report` no longer exits 1 merely because no manifest accompanied
    the compare. It now states the rule it had been inheriting: an **unverified
    source binding** (no `--expected-before-sha` / `--expected-after-sha`) exits 1
    and is labelled `⚠ UNVERIFIED DIAGNOSTIC`, matching what it already printed.
    A fully bound, clean compare is now green in `styleproof-diff` **and**
    `styleproof-report`; previously the two disagreed on the same directories.
  - A **new surface with no baseline** is `STYLE_REVIEW_REQUIRED`, a reviewable
    state a reviewer can approve ("approve it before it becomes the baseline"),
    instead of the unapprovable `CERTIFICATION_FAILED`.
  - A **ledger-explained missing baseline** is `PARTIAL_BASELINE`, the state
    designed for it, which reviewer approval still cannot clear.

  Every other certification axis is unchanged: source binding, coverage basis,
  determinism status, inaccessible confidence, product-state comparability,
  report/diff consistency, inventory removals and data residue all gate exactly
  as before. The publish read-back still binds a published report to its run
  through the receipt marker in `report.md` (head SHA, run id, run attempt) and
  still requires `report.json` to parse with no duplicate keys.

- This supersedes the unreleased #474 wording fix: the line it reworded no longer
  exists.

### Fixed

- Map-store compaction atomically requires the expected branch tip before replacing
  it, so a concurrent publication is retained after a bounded retry instead of
  being discarded. GraphQL errors fail closed without an unconditional fallback. (#501)
- Approval now requires the canonical bot publication, immutable report identity and `STYLE_REVIEW_REQUIRED` machine verdict. Copied comments, stale receipts and untick-retick laundering cannot grant a success status. Private-repository rollout requires a separately approved `contents: read` grant on the approval workflow; this patch does not change permissions.

- Incomplete interaction evidence on either comparison side now fails certification independently of style approval. The CLI and Action share one typed verdict policy.
- Forced hover, focus, and active capture now records sibling and ancestor CSS effects with bounded scanning. Omitted or disabled evidence fails closed. Regenerate baselines after upgrading.
- Setup rejects uninferable production server commands before dependency installation or scaffolding. Explicit `--server-command` and `--external-server` choices support custom applications without inventing missing package scripts. Setup and generated commands share package-manager detection, including declared-manager precedence and invalid-metadata rejection. This is static command validation, not a runtime readiness claim.
- The navigable-removal gate reported a check it never ran. With no captured map
  carrying an inventory, the audit is an empty diff of two empty sets —
  indistinguishable from "nothing was removed" — so the report claimed
  `Inventory — ✓ navigable set unchanged` and the Action printed a reassuring notice
  and exited 0. A repository that never set `inventory: true` got a green inventory
  gate that gated nothing. The report now reads `⚠ not checked`, naming the cause, in
  the same spirit as determinism's `⚠ unknown`; the Action names it a COULD-NOT-RUN
  warning instead of a notice. `hasCapturedInventory` is exported as the one
  definition of "the gate had data to run on", and both the report and
  `styleproof-diff` now ask it, so the two cannot drift. The gate itself is unchanged:
  a captured inventory with a real removal still fails hard, and the armed-but-empty
  case still exits 0, because the README scopes the gate to `inventory: true` and
  failing closed would break every capture spec that predates it. (#478)

- Selective remap preserves every surface sharing an entry module, so edits to a
  page or its dependencies recapture all associated states instead of reusing
  stale maps for all but the last declared state. (#495)

- Selective remap includes nested modules under a computed import's static
  directory, preventing stale base-map reuse for dynamic consumers when a nested
  component or its scoped stylesheet changes. Sibling directories remain outside
  the context. (#496)

- Embed deterministic `BEFORE`/`AFTER` and product-state `BASE`/`HEAD` labels inside every comparison PNG so report evidence remains directional when opened outside Markdown.
- The approval gate let a pull request author sign off their own visual changes.
  `example/styleproof-approve.yml` checked write access and the reviewed commit but
  never compared the approver with the author, so any author with write access could
  tick their own **Approve all changes** box and the audit trail recorded a
  self-approval as a review. It now refuses: the box is put back to unticked, the
  `StyleProof` status stays red with `Needs a reviewer other than @author`, and the
  workflow replies once per reviewed commit. The rule holds however the author reaches
  a ticked box, including editing a comment a reviewer already ticked — which
  previously transferred the sign-off to the editor. An unticking author is still
  allowed, because withdrawing a sign-off only moves the gate red, and an unresolvable
  author fails closed. Solo repositories opt in with
  `STYLEPROOF_ALLOW_SELF_APPROVAL: 'true'` in the workflow's `env:` block; any other
  value refuses, so a typo fails closed. The rendered comment caption and the README
  comment-states section now state the rule. (#477)

- A restyle on an element that a pull request re-nested (a wrapper added around it,
  or removed from around it) was certified clean: certification excludes structure,
  the element's structural path changed, and the real computed-style delta vanished
  with the advisory remove+add. The certification diff (`styleproof-diff`, the
  report counts, and the Action gate) now runs the same before-map correspondence
  the report already used for presentation — nth-child shift first, then geometry
  among one-sided elements — and pairs a re-nested element back onto its head path
  by tag, rect, and own-text length, whether or not the paths share an ancestor.
  Ambiguous signatures and replaced hashed identities (`id`, `data-testid`,
  `data-style`) stay one-sided and fail closed as before; a wrapper-only change
  still certifies as no reviewable change. (#472)

## [6.3.0] - 2026-09-02

> **StyleProof 6.3.0: Release Confidence Manifest**
>
> This release makes exact-source release confidence a first-class, Action-gated
> artifact and expands bounded capture evidence for substantial browser projects.

### Added

- Release Confidence Manifest v0.1 kernel with exact-source and compatibility binding,
  derived exclusions and gaps, canonical insertion-order-independent bytes, bounded
  duplicate-key-aware parsing, hostile reflective-object closure, public package APIs,
  and a packed public contract.
- Report and Action Release Confidence gating: the report CLI projects and publishes
  the canonical manifest sidecar, Markdown and `report.json` carry one bounded validated
  summary, the Action rejects every non-certifying or mismatched state before approval,
  and publication re-reads all three artifacts at the exact advertised commit.

### Changed

- Capture compatibility now separates the Playwright sensor/runtime descriptor from
  the application's full lockfile hash. Frontend dependency migrations can compare
  normally when the capture runtime is unchanged, while manifests and diff/report
  source-binding receipts retain both lockfile hashes as explicit provenance.
- Forced pseudo-state capture now retries one stale CDP node through the same unique
  temporary marker, fails closed when that marker is missing or ambiguous, and clears
  already-applied states before detaching after unrelated protocol failures.
- Advisory content evidence now frames the nearest useful shared control, outlines changed content on the side where it exists (including removals displaced by shifted siblings), and adds nearest-neighbor zoom for small labels without changing certification. `maxCrops` bounds generated advisory image sets as well as computed-style crops.
- Capture-evidence receipts now accept bounded trees up to 512 MiB, while retaining
  the 100,000-file, 16 MiB per-file, regular-file, and no-follow safety checks.
  Exact-boundary coverage accepts the ceiling and rejects one byte above it.
- The transitive `fast-uri` development dependency is refreshed to `3.1.7`, clearing
  the newly disclosed host-confusion and SSRF advisories from the CI audit gate.
- CI reuses each successful TypeScript build for unit and browser tests instead of
  recompiling through nested npm scripts. All Node-version, cross-platform, static,
  security, unit, browser, and determinism gates remain enabled.
- Action report delivery now uses one commit-bound GitHub blob link for both public
  and private repositories. Crops stay relative to the committed report; private
  viewers authenticate through GitHub, and failed publication emits no new delivery
  claim for that run.

## [6.2.2] - 2026-08-29

### Fixed

- **Action steps no longer trip `set -u` on empty argument arrays** (#457): the
  report step ran under `set -euo pipefail` and expanded
  `"${state_identity_arguments[@]}"`, which is EMPTY whenever
  `require-state-identity` is false — the default. bash 4.4 tolerates that;
  **macOS ships bash 3.2**, which raises `unbound variable`. Every consumer on a
  macOS self-hosted runner therefore lost its report step, skipped publication,
  and terminated as `CERTIFICATION_FAILED` — a verdict that points at coverage
  and determinism, both of which log green immediately above the real failure.
  A downstream consumer measured 100% of visual jobs failing this way from the
  6.2.1 pin onward. Both the diff and report steps now use the portable
  `${arr[@]+"${arr[@]}"}` idiom, which expands to nothing instead of erroring;
  the diff step is guarded too, since it carried the same expansions and was one
  `set -u` away from the identical outage. `test/action-bash-portability.test.mjs`
  executes the real `run:` bodies from `action.yml` under `bash -u` with the
  empty-array configuration, so the guard cannot regress.

### Added

- Phase 0 v0.1 truth-contract kernel (`assessPhase0Contract`) with closed layered
  identities, enumerated denominator, authority matrix, exact artifact closure,
  hostile-array object-path normalization, assertion run↔validity SHA binding,
  unique snapshot SHAs, capture/evidence join domains, exact required-surface
  comparability coverage, exact evidence identity binding, pre-decode 16 MiB
  byte limit, and bounded `comparability-mismatch`. `certifies` means contract
  conformance under internally bound authorities, not a release decision. See
  `docs/phase0-truth-contract.md`.

## [6.2.1] - 2026-08-28

### Changed

- Certification line **Failed data request** replaces **Data residue**. The report now
  says the page called an API that failed, so the screenshot is the fallback UI, not
  the real data. It names the surface, endpoint, and failure reason, and tells you to
  fixture the API or declare why the fallback is the intended capture. Machine field
  `dataResidue` is unchanged.

## [6.2.0] - 2026-08-27

> **StyleProof 6.2.0: Release Confidence**
>
> This release separates two questions that visual testing tools often blur:
> what changed, and how trustworthy was the capture that produced the answer?

### Honest confidence coverage

- **Incomplete UI now fails closed across capture, diff, reports, and the GitHub Action.** Exhaustive crawls detect privacy-safe form, empty-required-field, disabled/inert/ARIA-disabled, pointer-blocked control, and closed-disclosure residue. Unacknowledged gaps exit 6 and downstream reports classify them as `CERTIFICATION_FAILED`. Reasoned exclusions remain explicit limited scope, never manufactured full coverage. Hidden DOM leftovers are ignored, while raw values and rendered text never enter persisted evidence.

### Deterministic application states

- **Typed state recipes cover interaction, transient, and network-error UI.** Hover, focus, press, click, and one-shot route recipes carry stable map provenance. Transient observation fails closed when the state disappears before extraction. Mocked 400-599 outcomes are installed before navigation without persisting URL patterns. Reports list exact captured state coverage separately from route coverage, and `styleproof variants` emits bounded outcomes for captured, deduplicated, skipped, timed-out, and live-region `requires-fixture` states.

### Component catalog certification

- **Framework-neutral typed component manifests make isolated states auditable.** Static consumer registries prove declared component exports and provider default exports without dynamic imports, evaluation, AST execution, or remote loading. Stable catalog routes and deterministic serializable props connect component variants to capture surfaces.
- **Component inventory distinguishes declared, excluded-with-reason, and uncovered files.** The new `styleproof-components` command fails closed on uncovered components unless `--uncovered-ok` is explicit. Exclusions require reasons and cannot manufacture full certification.
- **`styleproof-init` can scaffold safe starter manifests.** `--manifest` plus `--component-roots` discovers candidate files and creates one default variant per component without inventing props or providers. Existing manifests are preserved unless `--force` is explicit, and invalid roots fail with bounded usage diagnostics before any partial scaffold is written.
- **A deterministic React reference catalog proves the integration without coupling the package to React.** Default, disabled, loading, error, modal-open, and empty states are exercised in browser tests. React remains development-only and is excluded from production bundles, runtime/peer dependencies, and the npm tarball.

### Verification

- The release candidate passed 987 unit tests, 199 Playwright tests, exact-SHA adversarial review, the complete pull-request check matrix, and post-merge CI, CodeQL, secret scanning, package-boundary, privacy, dependency, and dead-code gates.
- Existing specs and committed baselines remain backward-compatible. No regeneration is required solely because of this upgrade.

## [6.1.1] - 2026-08-27

### Fixed

- **Do not certify a computed-style restyle when the two captures are different product states.** If the content layer shows a wholesale label replacement (for example `WATCHING YOUR DRAFT` vs `AUTO IS DRIVING`) or a tree rewrite of eight or more add/remove entries, the report withholds that surface's style findings from the approval gate and names the mismatch. Small copy edits next to a real restyle still certify. The differ stays exact; this is report classification only (StyleProof#428).

## [6.1.0] - 2026-08-25

### Fixed

- **Reused capture directories no longer retain stale surface maps:**
  `styleproof-map` now runs `clearCaptureOutput` before Playwright on every
  non-restore capture, so a smaller second run cannot leave prior
  `surface@width` maps, screenshots, or reserved sidecars looking current.
  Unrelated user files remain preserved; malformed reserved paths fail closed.

### Fixed

- **Unasserted / unknown evidence no longer shares exit 0 with certified greens:**
  `styleproof-diff` now fails closed (exit 1) when completeness is unasserted or
  determinism is unknown/unproven, matching incomplete coverage. Pass
  `--allow-unasserted` only for explicit diagnostic compares; JSON then reports
  `certifiesFully: false` and `diagnostic: true`. `certifiesFully` is true only
  when the run would exit 0 (coverage complete, determinism proven, and no
  inventory/residue/style/DOM/new-surface failures). This closes the filtered
  one-surface false-green path where a grepped capture warned then exited 0.

### Security

- **Untrusted PR capture no longer receives write credentials (P0):** generated
  `styleproof-init` CI is split into a read-only `StyleProof capture` workflow
  (`contents: read`, `actions: read`, `persist-credentials: false`,
  `styleproof-ci --no-upload`, artifact upload only) and a trusted default-branch
  `StyleProof report` workflow (`workflow_run`) that downloads the artifact and
  publishes with write permissions without checking out or installing
  PR-controlled code. Close/sweep maintenance jobs keep write access but check
  out the repository default branch, not the PR head. `styleproof-ci` gains
  `--no-upload` so cold-path capture can stay local when the job must not hold
  map-store write credentials. Capture also writes `styleproof-ci-outputs.json` so the
  trusted report stage can still honor `base-capture-failed` without job-output bridging.
  Init guidance states the report workflow only publishes after the scaffold reaches
  the default branch.

### Added

- **`styleproof-prune-maps`** (#423): bound the sha-keyed map store branch,
  which was append-only in both dimensions — every publish added a bundle
  folder nothing ever deleted, and a commit nothing ever squashed (measured on
  a real consumer: 1,475 map commits and 12+ GiB of branch history carried by
  every clone fetching `refs/heads/*`). The new CLI prunes stale bundles by
  `--retention-days` (default 14) and a `--max-bundles` cap (default 40),
  newest first, then rewrites the branch as a **single orphan commit** holding
  only the retained bundle trees — the map store is a cache keyed by commit
  SHA, so bundles for commits the base branch moved past can never be restored
  again, and nothing links into the branch's history (unlike the report
  branch, whose history PR comments pin into and which therefore keeps its
  fast-forward-only prune). All through the GitHub git-data API, never a
  clone; retained bundles are referenced by their existing tree SHAs so no
  content re-uploads. Bundle ages come from the publish commit log merged over
  a `styleproof-map-store-prune.json` sidecar that carries retained-bundle
  dates across squashes; undated (pre-tool legacy) bundles sort oldest and
  prune first. A quiet, already-compact branch (`--history-limit`, default 30
  commits) is left untouched, so a scheduled run never force-pushes for
  nothing. A publish landing in the seconds between the tip read and the
  forced ref update loses that one cache entry — logged, self-healing (the
  next run recaptures), and accepted by design. New export:
  `compactMapStoreBranch` (+ `selectMapBundlesToRetain`,
  `MAP_STORE_PRUNE_SIDECAR`).
- **Single-config crawl setup and auth-boundary exclusions:** `styleproof.config.json`
  accepts a closed-world `crawl` block (`baseUrl`, `routes`, `setup`,
  `authBoundaryExclude`, `strict`, viewport/out knobs). **`styleproof-capture`**
  projects `setup` / `authBoundaryExclude` with precedence flag > env > config,
  resolves paths from the repo/config root, and fails loudly on missing files.
  **`styleproof-map` refuses those auth knobs** (exit 2 with a pointer to capture) —
  the spec-driven path does not run setup/exclusions. Setup files still use
  `${ENV_VAR}` placeholders only. Example ships companion setup/exclude files.
  CLI e2e proves config-only setup unlocks a password wall and config-only
  reasoned exclusion yields limited (never secret-bearing) evidence.
- **Five-run state-class determinism oracle** (#400): new public
  `hashDeterminismMap` canonicalizes object-key order before SHA-256 hashing, and
  `assessDeterminismOracle` returns `deterministic` only for exactly five valid,
  matching receipts; every wrong-count, malformed, or divergent input is an
  explicit `flake` with a machine-readable reason. The promoted
  hover/focus/press/click capture fixture now runs in five fresh browser contexts
  and records exact 5/5 keys and hashes; one to four matching runs cannot certify.

- **First-class confidence ledger** (#399): `styleproof-confidence.json` is
  bundled next to the maps and assigns every surface one status — `captured`,
  `excluded-with-reason`, `inaccessible`, `unknown`, or `unproven-determinism` —
  each non-captured status carrying a named producer (`coverage`, `determinism`,
  `auth-boundary` from #390, `incomplete-ui` reserved for #398) and a non-empty
  reason. The report's certification block gains a **Confidence** line with a
  completeness badge (`complete` / `limited` / `unasserted` / `unknown`) kept
  separate from the visual verdict — never one green — and `report.json` and
  `ReportResult` carry the same summary machine-readably (`confidence`). Crawl
  captures (`styleproof-capture --crawl`) persist the ledger — including on the
  fail-closed auth exit — so console-only auth verdicts now travel with the
  bundle; spec captures derive it from the coverage ledger + captured maps.
  Bundles from before the ledger degrade to `unknown` and never block
  retroactively; no coverage percentage is ever invented for un-enumerable
  surfaces. New exports: `CONFIDENCE_LEDGER`, `buildConfidenceLedger`,
  `summarizeConfidence`, `writeConfidenceLedger`, `readConfidenceLedger`,
  `resolveBundleConfidence` (+ types). Resolution now validates advisory coverage
  and confidence sidecars structurally, treats present-but-malformed provenance
  as `unknown` rather than deriving a false complete result, renders that malformed
  sidecar state explicitly in Markdown, and requires an explicit `self-checked` or
  `replayed` determinism basis before a captured surface can claim complete confidence.
  It follows the asserted registry vocabulary for expanded captures in both report
  coverage and confidence, rejects empty producer surfaces, prototype-key statuses,
  inherited exclusions, and impossible producer/status pairs, and marks crawl maps
  without self-check/replay provenance as `unproven-determinism`. It trusts persisted
  crawl producer truth over partial files, preflights and clears every crawl-owned
  sidecar plus the reserved `@<width>` artifact namespace before refreshing a reused
  output directory without following symlinks, while preserving non-reserved files.
  It derives the captured set from complete maps written by that run, keeps every
  discovered-but-uncaptured crawl surface as a named `unknown`, records linked pages
  that fail or remain queued at `--max-states` as explicit scope gaps, and removes
  partial multi-width artifacts when a later width fails.

- **State recipe capture integration** (#391): `Surface.stateRecipes` (and the
  same field on `defineCrawlCapture` options) expands each validated recipe into
  an independent capture surface `<surface.key>-<stateKey>`. Expansion calls
  `parseStateRecipes` for unique keys + deterministic sort, fails closed on
  invalid/unsafe _declared_ recipes before browser tests register, then runs
  parent `surface.go` followed by `applyStateRecipe` (no choreography). Maps
  persist `variantKind: 'state-recipe'` plus report-only provenance (stable key,
  action, validated selector, optional press key/label) ignored by the
  certification diff. `assertUniqueExpandedKeys` names recipe collisions with
  variants/liveStates without leaking selectors. Coverage translation and crawl
  ledger expansion include recipes; absent `stateRecipes` preserves prior
  variants/liveStates behaviour exactly. Still deferred: automatic discovery,
  config-file recipe parsing, transient windows, network recipes, live-region
  promotion, and state-coverage UI.

- Typed **state recipes** contract (#391 production PR #2): closed-world schema
  validation and Playwright drivers for independent `hover` / `focus` / `press` /
  `click` variants. Allowed fields are exactly `action`, `selector`, `key`,
  `label`, `stateKey`. Stable keys come from declared `stateKey` / label /
  selector (never live DOM labels); `parseStateRecipes` rejects duplicate derived
  keys and returns deterministic key-sorted collections. Every action — including
  `press` — requires an explicit value-free selector (attribute-equality,
  controls/bidi, query/credentials, and oversized selectors are rejected without
  echoing secrets). `press` accepts only a conservative disclosure/navigation
  vocabulary (`Enter`, `Escape`, `Space`, `Tab`, arrows, `Home`, `End`) —
  modifiers, chords, and free-text are rejected; the driver focuses the target
  then presses (no ambient keyboard). Declared and live accessible labels both
  feed the shared destructive-action guard. Drivers settle via an equivalent
  real-clock DOM settle implementation (`realNow`), matching crawl behaviour
  without sharing a crawl primitive. `stateRecipeGo` returns
  `(page) => Promise<void>` for `SurfaceVariant.go`. Surface/`defineCrawlCapture`
  expansion wiring landed in a follow-up Unreleased entry. Still deferred:
  network/route recipes, automatic discovery, transient observation, live-region
  promotion, report state-coverage UI, and config-file recipe parsing. New exports: `ALLOWED_PRESS_KEYS`, `isAllowedPressKey`,
  `validateStateRecipe`, `parseStateRecipes`, `stateRecipeKey`,
  `classifyStateRecipe`, `applyStateRecipe`, `stateRecipeGo`,
  `isUnsafeStateLabel`, `StateRecipeError`.
- Framework-neutral component manifest and catalog coverage (#392): typed
  declarations for module/export, deterministic variants, serializable props,
  optional providers, viewports, and exclusions-with-reason; static-registry
  diagnostics for missing exports/providers; exact declared / excluded /
  uncovered inventory through `styleproof-components`; and
  `styleproof-init --manifest --component-roots` scaffolding with one explicit
  default variant and no invented props. The React reference catalog remains a
  development-only fixture. Bundle and packed-tarball oracles prove React and
  the fixture stay out of production unless the consumer imports them.
- Public `classifyAuthBoundary` helper classifies password fields, credential
  autocomplete, auth form actions, and auth redirects from redacted DOM
  metadata. It never records field values, cookies, or query strings, and it
  does not treat generic `/account` routes as authentication walls (#390).
- Crawl confidence contract (#390 production integration): `crawlAndCapture`
  observes authentication boundaries via the classifier, attaches
  `CrawlReport.confidence` with status `complete` | `incomplete-auth` |
  `incomplete-unknown` (resolver-only via `unknownIncompleteness`; not
  auto-produced by crawl today), and fail-closes when walls are unacknowledged.
  Reasoned exclusions (`authBoundaryExclude` / `--auth-boundary-exclude`)
  require non-empty reasons, mark scope explicitly limited, and never claim
  full certification. No coverage percentage is invented for inaccessible
  surfaces. Secrets are never recorded. CLI prints confidence and exits 5 on
  an unacknowledged auth boundary.
- Public `classifyIncompleteUi` helper names blocked continuation: forms,
  disabled or inert controls, empty required inputs, and closed disclosures.
  It never records field values. Auth walls stay in `classifyAuthBoundary`
  (#398).
- README leads with a real StyleProof PR comment of the demo `Save`
  button, report inlined (style, size, hover, focus, active). Isolated
  component surfaces stay tracked as #392.

### Changed

- Report crops now lead with one line per property change above the picture.
  GitHub hard-breaks (`<br>`) so they stay stacked, not one wrapping
  paragraph. No bullets, no blank lines. The details diamond still holds
  the full tables.
- README live report is the unmodified product report. Hover, focus, and
  active are forced-state layers (`*.hover.png`) cropped hover-versus-hover,
  not rest-versus-rest.
- Captures now write `*.hover.png`, `*.focus.png`, and `*.active.png` next
  to the rest screenshot so the report can compare both sides in that state.

### Fixed

- Surface timeout no longer leaves abandoned capture work able to write maps or
  screenshots after rejection. `runWithSurfaceTimeout` now hands the callback a
  run fence whose `isActive()` flips false at the deadline; the runner refuses
  artifact writes once inactive (#420).
- Expanded capture keys used as map filenames are validated as a single safe path
  segment before uniqueness checks and before any write. Traversal, separators,
  drive-relative, absolute, and NUL-bearing keys fail closed across runner, URL
  capture, and crawl paths (#421).

- First-adoption workflows now detect when the base commit predates either the
  capture spec or the dedicated `playwright.styleproof.config.ts`, and source the
  PR head's generated harness for the base render. The `--spec-ref` overlay uses
  the generated production server without replacing an existing base config
  (#408).
- First-adoption workflows now detect when the base commit predates the capture
  spec and source the PR head's generated harness for the base render. The
  `--spec-ref` overlay also supplies `playwright.styleproof.config.ts` when the
  checkout lacks it, so the first base capture uses the generated production
  server without replacing an existing base config (#408).
- First-adoption harness selection now lives in packaged `styleproof-ci`, which
  treats the capture spec and `playwright.styleproof.config.ts` as independent
  requirements. When either is absent from the base, `--spec-ref-if-missing`
  sources the complete PR-head harness while rendering the base application;
  generated workflow shell carries no path-dependent inventory logic (#408).
- Generated report workflows now run the installed release's
  `styleproof-init --check` before capture. Custom spec paths travel only as
  base64-encoded environment data, are decoded and repository-bound in Node,
  and never become generated YAML expressions or shell command source. Package
  upgrades fail CI with the existing `--upgrade` remedy when machine-owned
  workflow, approval, or hook templates are stale (#410).
- `styleproof-init` now activates its generated `.githooks/pre-push` shim only
  when the effective Git configuration has no hook path and the default
  pre-push hook is absent. Hook ownership requires exact generated bytes;
  symlinked leaf destinations or parent directories, dangling links, directories,
  unreadable, malformed, or ambiguous hook states fail closed and are never
  followed or overwritten. Effective
  system/global/local/worktree/custom/Husky precedence is preserved without
  enabling `extensions.worktreeConfig`, while verified matching hooks remain
  non-destructive under init, `--hook`, `--check`, and `--upgrade`. Default Git
  hook parent components are classified without following links inside the Git
  common directory, so malformed `.git/hooks` parents cannot be mistaken for an
  absent hook and trigger activation. Hook status checks use the same boundary, so
  an executable behind a symlinked generated parent is never reported as an active
  repository-owned hook. Generated `.gitignore` updates use the same no-follow
  classification and exact UTF-8 byte validation, so symlinked, dangling,
  directory, unreadable, read-only, malformed, or permission-denied destinations
  are left byte-for-byte unmanaged. All generated writes catch residual filesystem
  denial rather than crashing. Normal init also reports unsafe spec, config,
  and workflow destinations explicitly as unmanaged rather than ordinary existing
  files (#409).
- State recipes (#391): replace polynomial selector/label regex paths with
  bounded linear character scanners (slug builder, pseudo/arg validators,
  bracket equality scan, credential/scheme token scans, manual `:ident()`
  parser). CodeQL `js/polynomial-redos` shapes (hyphen/space/`[`/`[=`/`+`/`:`/
  nested-paren runs) complete boundedly without secret echo; public contract
  unchanged.
- State recipes (#391): close remaining selector/key privacy bypasses — public
  `stateRecipeKey` runs full `validateStateRecipe` then shared internal key
  derivation (closed world, press-key rules, no partial-validation drift;
  cast/JS secret selectors throw policy-only errors with no secret in
  message/stack); CSS-only selector policy rejects quotes, engine prefixes
  (`text=`, `xpath=`, …), Playwright locator chaining (`>>` / `button >> …`;
  single CSS `>` remains allowed), value-carrying functions (`:text()`,
  `url()`, …), and escapes; unknown field-name errors never echo hostile keys;
  labels/`stateKey` are bounded and control-sanitized and must produce a
  non-empty safe slug fragment (emoji/CJK/punctuation-only labels fail pure
  validation / preflight before browser I/O); E2E identity asserts equal
  normalized baseline-to-state deltas across independent fresh contexts (not
  whole-map equality); compile fixture proves `go` only.

- Auth crawl confidence (#390): intermediate HTTP auth redirects are dropped when
  setup leaves the auth boundary; auth is re-observed on every newly recorded
  crawl state (late-mounted gates); setup E2E loads steps via `loadSetupSteps`
  with env interpolation and asserts secrets never appear in serialized
  confidence.
- Auth crawl confidence (#390): only document navigation 3xx responses count as
  auth-route redirects (fetch/XHR session 302s no longer false-block); merge
  never falls back to raw unredacted routes; CLI exclusion/diagnostic lines are
  control-safe; coverage exit 4 intentionally wins over auth exit 5; auth
  observation failures after a recorded surface are fatal (not swallowed into a
  false `complete`). `incomplete-unknown` remains resolver-only via
  `unknownIncompleteness` — the crawl path does not auto-produce it.
- Data-residue boundaries now match Playwright URL-glob punctuation, escaping,
  brace alternation, and `**/` semantics, so literal bracket and comma paths are
  neither missed nor widened during certification (#382).
- Report pruning now rejects invalid retention, budget, and pull-request values
  before contacting GitHub, preventing malformed numeric limits from selecting
  every closed report folder (#383).
- The public report publish and prune CLIs now support `--help` and the documented
  `--flag=value` form, with both binaries covered by the packed-package smoke test
  (#384).
- Nearest-ancestor baseline reuse now treats the Playwright capture config as
  capture-relevant, so changing the production server or browser setup always
  takes the full-capture path instead of restoring a stale ancestor map (#380).
- Selective remap now treats global selectors nested in at-rules or selector
  lists inside CSS Modules as unbounded, preventing stale map reuse on surfaces
  affected by rules such as `@media { body { ... } }` (#381).

## [6.0.5] - 2026-08-12

### Fixed

- Crawl URL normalization and automatic breakpoint discovery now handle
  malformed slash- or dot-heavy page input in linear time instead of allowing
  regular-expression backtracking to stall capture.

## [6.0.4] - 2026-08-12

### Added

- Opt-in nearest-ancestor baseline reuse for `styleproof-ci` (#367, conservative
  first step): with `STYLEPROOF_ANCESTOR_BASELINE=1`, a base cache miss walks up
  to 50 first-parent ancestors of `--base` for the nearest commit with a stored
  bundle, and — only when no path changed since it is capture-relevant (the
  capture spec's directory, `styleproof.config.json`, package
  manifests/lockfiles, or an app source root declared via
  `STYLEPROOF_ANCESTOR_BASELINE_ROOTS`) — restores that bundle byte-for-byte as
  the baseline instead of a full cold recapture. Any error or doubt falls back
  to the existing capture path, and with no declared source roots every changed
  path counts as relevant. Reuse is never silent: the run appends
  `base-restored-from-ancestor=<sha>` to `$GITHUB_OUTPUT`, records a
  `styleproof-baseline-provenance.json` sidecar, and the report
  (`report.md`/`report.json`) and `styleproof-diff --json` state whether the
  baseline was restored from the exact SHA, reused from ancestor `<sha>` (with
  the changed-path-count proof), or captured fresh. Default behavior is
  unchanged when the variable is unset.
- `styleproof-ci` now verifies the pinned Playwright browser build exists
  before every capture, resolving the executable through the consumer's own
  Playwright (`browserType.executablePath()`) — webkit too when the capture
  Playwright config mentions it. A healthy host logs one `verified` line per
  browser and skips the install; a missing build (e.g. a re-provisioned
  runner with an empty ms-playwright cache) self-heals with one
  `playwright install`, and a failed heal exits non-zero within seconds,
  naming the missing revision and the exact `npx playwright install …`
  remedy instead of dying minutes later at `browserType.launch: Executable
doesn't exist`. Opt out with `STYLEPROOF_SKIP_BROWSER_PREFLIGHT=1`.
- Per-surface progress heartbeat: every completed surface capture logs one
  stable, greppable line — `styleproof: surface 17/41 (factory@1280) captured
in 42.1s (self-check 12.3s)` — so a slow capture run on a saturated runner is
  distinguishable from a hung one (#365).
- Per-surface capture timeout: `surfaceTimeoutMs` in the capture spec (env
  override `STYLEPROOF_SURFACE_TIMEOUT_MS`, default 300000 ms). A surface
  exceeding the ceiling fails loudly, naming the surface and the phase in
  flight (navigate / settle / capture / self-check), instead of letting one
  stuck surface silently consume the whole job budget (#365).

### Changed

- Generated capture-test budgets now derive from the per-surface ceiling
  (ceiling + 60 s slack per surface×width, 180 s floor) instead of a flat
  180 s per test and 60 s per crawled width, so the named per-surface timeout
  always fires before Playwright's anonymous test timeout.

### Fixed

- Cached `styleproof-diff` and `styleproof-report` lookups now derive the base
  bundle key from a detached base worktree and the head bundle key from the
  current checkout. A lockfile change can no longer make the already-published
  base bundle unreachable by looking it up under the head's compatibility key
  (#341).
- A late-arriving PR-comment delivery from an earlier attempt of the same
  workflow run (for example a network retry from attempt 1 landing after
  `rerun_failed_jobs` already published attempt 2) can no longer overwrite the
  newer attempt's report comment or commit status. The comment now records the
  run id and run attempt that wrote it, the upsert refuses to replace a comment
  written by a later attempt of the same run, and the commit-status step is
  skipped for such stale deliveries. Rerun supersession — attempt 2 replacing
  attempt 1's comment and status while attempt 1's durable report stays
  retrievable at its own commit — is now pinned by tests.
- `styleproof-ci --spec-ref` can now source the capture spec and its colocated
  harness from a dedicated ref when neither product commit tracks those files.
  The same external harness is overlaid for base and head restore probes and
  captures, then removed, so visual-test maintenance does not need to create a
  shared conflict-prone file in every product pull request.
- A sibling removal or insertion above repeated same-shaped elements no longer
  reports every shifted row's subtree as phantom removed+added content changes:
  count-preserving signature groups now pair in document order, so only the
  genuinely added/removed elements surface. A consumer report shrank from 420
  phantom entries to the 4 real removals.
- Content-change crops whose location renders identically on both sides (an
  element inside a collapsed `<details>`, for example) now say so instead of
  presenting the same pixels twice as before/after proof.
- Release runs now serialize without cancellation, so rapid main pushes cannot
  race the same npm version and leave tagging or release publication partially
  failed.
- Data residue is now attributed to the surface that initiated the request. A
  request still in flight when the shared-page walk hands off to the next
  surface (for example a long-lived EventSource) is aborted by the handoff
  navigation, and the abort was previously charged to whichever surface's
  watcher happened to be armed — a timing lottery that produced random
  `DATA_RESIDUE_UNACKNOWLEDGED` failures. The watcher now only records failures
  for requests initiated inside the current surface's own window (after the
  watcher armed, and not orphaned by a later cross-document commit); leftovers
  from a previous surface or a torn-down document are excluded as handoff
  artifacts. Genuine failures initiated by the current surface — including
  single-page-application surfaces that never navigate — are still recorded.

## [6.0.3] - 2026-08-11

### Fixed

- Advisory-mode PR comments now describe clean reports as clean and changed
  reports as advisory instead of incorrectly telling reviewers to rebuild maps.
- Complete coverage reports now distinguish surfaces that were captured from
  surfaces that were explicitly excluded instead of claiming every registered
  surface was captured.
- EventSource's protocol-level HTTP 204 shutdown no longer becomes false data
  residue when Chromium follows the successful response with
  `requestfailed(ERR_ABORTED)`. Aborts without that terminal response and
  interrupted HTTP 200 streams remain fail-closed.
- Reports no longer present unrelated on-screen pixels as proof for a changed
  element that sits fully outside the captured page. Off-canvas findings keep
  their property audit and are explicitly marked as having no visual evidence.
- The action dogfood workflow now labels its deliberately failing fixture as
  synthetic evidence, so a green contract test cannot look like a certification
  failure for the pull request that triggered it.
- Map-store restores now apply Git's `tree:0` partial-clone filter to the
  restore-only sparse checkout, so fetching one exact-SHA bundle from a
  long-lived store branch no longer downloads every tree at the branch tip and
  no longer exhausts the bounded network timeout as a false infrastructure
  failure.

## [6.0.2] - 2026-08-09

### Fixed

- **A nondeterministic baseline can no longer be published as a tolerated partial
  capture.** Self-check failures now leave a separate fatal run marker, so an
  unrelated per-surface failure cannot launder the failed determinism check.
  StyleProof discards every map from that run and refuses cache publication.

## [6.0.1] - 2026-08-09

### Fixed

- **Exact-SHA map restores no longer miss solely because detached probe
  worktrees omit `node_modules`.** Cache keys now use the lockfile hash as the
  stable dependency-graph fingerprint while manifests continue to record the
  installed Playwright version as runtime evidence. A successful cold capture
  is therefore reusable on the next CI run instead of silently paying another
  full base-and-head browser capture.

## [6.0.0] - 2026-08-09

### Changed

- **Clean style certification no longer claims visual or DOM identity.** The
  report and CLIs now say that no reviewable computed-style changes were found
  among semantically matched elements, and explicitly disclose when
  content/structure was not evaluated. This keeps a style-only green verdict
  honest when screenshots, element counts, copy, or content-driven geometry
  differ.
- **Action trust states now name the evidence they represent.** Replace
  `NO_VISUAL_CHANGES` with `NO_REVIEWABLE_STYLE_CHANGES` and
  `VISUAL_APPROVAL_REQUIRED` with `STYLE_REVIEW_REQUIRED` in consumers of the
  `trust-state` output. Generated workflows and public examples now pin the
  `v6` Action alias.

### Added

- **The Action can persist advisory content/structure evidence.** Set
  `include-content: true` to pass the existing opt-in content layer through the
  composite Action into its exact-run durable report. The new
  `content-changes` output exposes the rendered advisory count without changing
  `changed`, the style gate, or the process exit code.
- **`report.json` records whether content was evaluated.** Its new `content`
  receipt contains `evaluated`, `changes`, and `advisory`, so a report consumer
  can distinguish zero content changes from content analysis being disabled.

## [5.0.2] - 2026-08-08

### Fixed

- **Content correspondence now preserves semantic identity across the whole
  path.** Report-time sibling-shift pairing normalizes only numeric
  `nth-child` positions and retains every privacy-safe semantic hash. A
  developer-authored account summary can therefore never be paired back to an
  ordinary credential row merely because its tag, class, and text length happen
  to match. Genuine sibling insertions still align, while semantic replacements
  stay in the advisory structure layer.

## [5.0.1] - 2026-08-08

### Fixed

- **Semantic element replacements no longer masquerade as restyles.** The first
  token of a unique developer-authored `data-style` value now contributes to
  the privacy-safe, hashed capture path. Replacing a positional row, card, or control with a
  different semantic variant is therefore structural advisory evidence instead
  of a before-to-after computed-style comparison against the displaced node.
  Later state tokens do not affect identity, so `status ok` → `status warn`
  remains a matched-element style comparison and still gates.

## [5.0.0] - 2026-08-08

### Changed

- **DOM structure is now part of the opt-in advisory content layer, not the
  default style-certification gate.** Element additions, removals, retags, and
  their one-sided style/state inventories no longer fail `styleproof-diff` or
  create highlighted style-report findings while content comparison is off.
  `--include-content` renders those changes in the separate advisory content and
  structure section. Surface additions/removals, coverage, determinism,
  navigable-inventory removals, and data-residue controls remain fail-closed.
- **Captures now retain a compact CSS Typed OM computed-value signal.** When
  CSSOM's used pixels move but the computed value remains unchanged (`auto`, a
  percentage, or fractional grid tracks), StyleProof classifies the delta as
  layout reflow rather than a stylesheet change. A real computed-value change
  still gates. Legacy maps without the signal remain fail-closed; adopters must
  regenerate both baselines after upgrading to receive the new behavior.

### Fixed

- **Content-only structural reflow no longer produces unrelated magenta boxes.**
  Labels pushed by `margin-left: auto`, percentage-sized descendants, and other
  layout-used values stay out of the default report when their CSS computed
  value did not change.

### Security

- Updated the transitive development dependency `js-yaml` from 4.3.0 to 4.3.1,
  resolving CVE-2026-59870. `npm audit --audit-level=high` reports zero
  vulnerabilities.

## [4.7.6] - 2026-08-06

### Fixed

- **Report-only correspondence can no longer erase reviewable certification
  evidence and render a false “all surfaces identical” result.** If unique path
  pairing collapses every presentation finding while the raw differ still has
  reviewable DOM/style/state evidence, `reportConsistency` now fails closed as
  `presentation_collapsed_while_raw_reviewable`. The report explains the
  contradiction and the Action maps it to `CERTIFICATION_FAILED`, which visual
  approval cannot clear.

## [4.7.5] - 2026-08-06

### Fixed

- **Durable reports now publish their exhaustive `report.json` source of truth.**
  The report branch previously received only `report.md` and crop PNGs even when
  a byte-capped Markdown report directed reviewers to `report.json`. Publication
  now includes the generated JSON alongside the Markdown and crops.
- **Report-only path correspondence surfaces real before→after deltas across path
  churn.** When a DOM-removed base path and a DOM-added head path share a unique
  privacy-safe signature (tag + rect x/y/width + ownTextLength) under a meaningful
  shared structural prefix, presentation rewrites the before path onto the head
  path and re-runs the existing differ for the report only. Unchanged wrapper
  moves collapse; true paired property deltas (e.g. font-size, height geometry)
  show as restyles; ambiguous duplicate signatures stay unpaired. Raw findings,
  `rawCounts` / `reviewableCounts`, exit codes, and approval gates stay on the
  concrete-path certification differ.

- **Report taxonomy no longer bills added-node style inventories as restyles.** A
  brand-new element still emits its full resting/state inventory (raw findings and
  exit codes unchanged), but presentation counts and copy reserve
  "computed-style difference(s)" / "state-delta difference(s)" / "restyled" for
  matched-path before→after changes. Added-node tables are labelled
  **Style inventory (head-side — no baseline)** with value-only rows, so wrapper
  / path-churn inserts read as DOM adds and removals — never as a pile of
  restyles. `report.json` `counts` follows the presentation taxonomy;
  `rawCounts` / `reviewableCounts` keep the full certification tallies.
- **Dependency audit is green again.** Updated the transitive `fast-uri` development
  dependency from 3.1.4 to 3.1.5, closing GHSA-7p8r-x3mc-p8w7 without changing
  the shipped runtime package.

- **`styleproof-map` no longer selects consumer tests that merely mention "styleproof
  capture".** Playwright compiles a plain `--grep` string as `new RegExp(pattern, 'gi')`
  — case-insensitive — and matches it against the whole title path, so the bare
  `styleproof capture` selector swept in any spec whose title mentioned StyleProof
  capture in prose. Combined with `styleproof-ci --spec-ref`, which overlays the head
  harness onto the base checkout, such a spec then ran against the base application,
  failed, and took the entire base capture down with it — leaving every surface without
  a baseline while the head capture reported success. The selector is now a
  case-sensitive, word-bounded regex literal, and it lives beside the `test.describe`
  titles it has to agree with rather than being a second independent string literal.

## [4.7.4] - 2026-08-01

### Fixed

- **Forced interaction states are sampled in the CDP session that applies them.**
  The computed-style subtree read no longer crosses into Playwright's separate
  protocol session after forcing `:hover`, `:focus`, or `:active`. This removes
  intermittent phantom state deltas on unchanged controls in hydrated apps.

## [4.7.3] - 2026-08-01

### Fixed

- **Forced interaction states settle before their computed styles are read.**
  Capture now flushes each `:hover`, `:focus`, and `:active` transition through
  the same CDP session that applied it before reading the page. Independent
  base and head processes can no longer disagree about unchanged interaction
  styles because a CDP state transition was still pending.

## [4.7.2] - 2026-07-31

### Fixed

- **Cold npm base captures use one Playwright module instance.** The isolated
  exact StyleProof runtime now shares the adopter base worktree's locked
  `@playwright/test` package. The Playwright CLI, adopter config/spec, and
  StyleProof runner therefore cannot load two package instances and collapse a
  valid baseline into an all-new-surface report.

## [4.7.1] - 2026-07-31

### Fixed

- **Cold npm base captures no longer re-resolve unrelated application dependencies.**
  `styleproof-ci` now installs its exact capture runtime under the ephemeral
  session directory and links only the `styleproof` package into the base
  worktree. The adopter's dependency tree remains exactly as produced by
  `npm ci`, so a ranged dependency cannot drift on the base side and be
  misreported as a pull-request visual change.
- **Demo font settling no longer deadlocks its map-store dogfood capture.**
  Font readiness now has an external five-second bound instead of consuming
  the full capture timeout when Chromium leaves its readiness promise pending.
- **Generated scroll settling no longer awaits page-owned timers.** The helper
  now advances scrolling from the Playwright process with a fixed traversal
  bound, preventing a stalled page clock from deadlocking crawl capture.

## [4.7.0] - 2026-07-22

### Added

- **Reports publish through the git-data API.** The Action now writes each
  report to the report branch through GitHub's git-data API — upload the blobs,
  build a tree on the branch tip, advance the branch with a single fast-forward
  — instead of a working-tree commit. Publication no longer checks out the
  report branch, and the publish path is factored into small helpers that are
  covered on their own.
- **`styleproof-init` prunes reports by API with a retention and size-budget
  sweep.** Report branches grew without bound. A new prune pass removes reports
  older than a retention window and then trims the branch back under a size
  budget through the same git-data API, so the report store stays cheap to
  fetch and hold. The prune feature is self-contained and independently tested.
- **`CERTIFICATION_FAILED` is now dogfooded end-to-end.** The action-dogfood
  workflow exercised six of the eight trust states; `CERTIFICATION_FAILED` was
  not one of them — which is precisely why 4.6.2's content-geometry regression
  (it wrongly routed copy-editing PRs into that state) shipped undetected. A new
  `certfail` fixture pair with unproven determinism now drives the Action to
  `CERTIFICATION_FAILED` and asserts it hard-fails, so a regression in that
  branch can never merge silently again.

### Security

- **Cleared two high-severity transitive advisories.** `brace-expansion`
  5.0.6 → 5.0.7 and `fast-uri` 3.1.3 → 3.1.4 (GHSA-v2hh-gcrm-f6hx, host
  confusion via a literal backslash authority delimiter). Both were
  lockfile-only bumps with no code or manifest change; `npm audit
--audit-level=high` is back to zero vulnerabilities.

## [4.6.3] - 2026-07-20

### Fixed

- **Content-driven geometry is reviewable evidence, not an unapprovable
  state.** 4.6.2 mapped any geometry drift whose element's own text length
  changed to `CERTIFICATION_FAILED` — the state the approval box cannot clear —
  so every copy-editing PR became an unclearable red, one such finding poisoned
  runs that also carried clean reviewable changes, and the report claimed "no
  reviewable crops" while crops rendered. Content-driven geometry now stays in
  the display set, counts as reviewable, and gates as
  `VISUAL_APPROVAL_REQUIRED`; the legacy `'unknown'` signal falls back to
  ordinary casualty/resurrection semantics so compares against pre-4.6.2
  bundles stay usable.
- **`--spec-ref` overlay bundles are restorable.** The published base bundle's
  spec hash is the head spec's bytes, but restore probes hashed the base's own
  spec — the bundle could never restore (every push silently repaid the full
  cold rebuild), while a hit on a non-overlay bundle skipped the overlay
  entirely, comparing base-spec renders against head-spec renders. The base
  restore probe now applies the same overlay before hashing.
- **A config-only spec move plus `--spec-ref` no longer exits 2.** The overlay
  skips with a log line when the spec path differs between base and head.
- **Harness overlay paths are listed in root-relative coordinates
  (`--full-tree`),** fixing a mis-strip when a harness path's first segment
  matched the working directory's own name (aborted capture, or a silently
  wrong overlaid blob).
- **Overlay publish allowances are per-file, and porcelain parsing handles
  quoting/renames.** The whole-harness-directory allowance could publish a
  bundle stamped `dirty: false` over unrelated mid-capture dirt; quoted paths
  (spaces) never matched allowances, and renames were one opaque token.
- **`Date.now()` advances monotonically from the frozen origin.** A fully
  frozen clock turned every elapsed-time budget into an infinite spin —
  consumer `--setup` deadline loops never expired (surfaces failed by the tool
  itself, then ledgered as a partial baseline) and Playwright's bundled
  graceful-fs retry could spin forever on Windows. Zero-arg `new Date()` and
  bare `Date()` stay exactly pinned, keeping fixture constants byte-identical
  across runs. An empty `STYLEPROOF_CLOCK_TIME` now means "default" instead of
  crashing every capture at import.
- **Durable report publication now retries transient report-branch clone failures.**
  A failed `git clone` no longer escapes the existing five-attempt publication
  loop under `set -e`. Each failed attempt removes its partial checkout, waits
  with bounded backoff, and retries from a fresh directory before failing closed
  as `REPORT_PUBLICATION_FAILED`.

## [4.6.2] - 2026-07-20

### Fixed

- **Content-length reflow no longer produces a blind visual-approval gate.**
  Captures now persist only each element's normalized own-text length, including
  explicit zeroes (never its text), so the diff can distinguish content-driven
  geometry drift from a real sizing-rule change. Geometry deltas paired with a
  changed text length, or with a legacy map where length is unknown, now fail
  closed as `CERTIFICATION_FAILED` instead of asking reviewers to approve an
  empty or misleading CSS report; known same-length geometry remains reviewable.
- **`freezeClock` now pins the spec process's clock, not just the browser's.**
  A capture spec that computed a fixture at module level —
  `const GENERATED_AT = new Date().toISOString()` — ran on the live Node clock,
  outside the browser freeze, so each capture run baked its own wall clock into
  the data it served. Any surface rendering that stamp as text drifted in width
  between the base and head runs and was reported as computed-style changes on
  PRs that never touched those surfaces. The in-run self-check cannot catch this
  class: both of its captures share one spec process and therefore one stamp.
  `styleproof-map` now sets `STYLEPROOF_FREEZE_SPEC_CLOCK=1` for the Playwright
  run it spawns, and importing `styleproof` under that env swaps `globalThis.Date`
  for a frozen twin (zero-argument construction, `Date.now()`, and bare `Date()`
  report the fixed instant; explicit-argument construction, `Date.parse`/`Date.UTC`,
  and instance methods stay real) before the spec's own constants evaluate.
  The instant follows `STYLEPROOF_CLOCK_TIME` (default `2025-01-01T00:00:00Z`,
  matching the browser freeze); `STYLEPROOF_FREEZE_SPEC_CLOCK=0` or
  `freezeClock: false` opts out, and a `clockTime` that disagrees with the
  frozen instant is warned about rather than silently ignored. StyleProof's own
  elapsed-time bookkeeping (settle windows, popup deadlines, `createdAt`
  manifest stamps) reads the real clock throughout.

- **`styleproof-ci --spec-ref` now overlays the spec's colocated test harness.**
  A head spec that imported a head-only fixture failed cold base capture with
  `Cannot find module`, producing a degraded head-only receipt. The base render
  now receives the head harness while application code and package metadata stay
  pinned to the base commit, and every overlaid path is restored before head
  capture. When the consumer command runs from a repository subdirectory, the
  temporary harness allowance is normalized to repository-root coordinates so
  `git status --porcelain` does not misclassify the intentional overlay as a
  dirty base tree.

## [4.6.1] - 2026-07-18

### Fixed

- **Captures declare `prefers-reduced-motion: reduce` before navigation.**
  `FREEZE_CSS` only reaches CSS-declared motion; JS animation libraries
  (framer-motion, react-spring…) write inline styles from rAF loops that no
  stylesheet can override — but they all honour reduced motion, and they read
  it at mount. A short entrance animation (blur/opacity/transform) racing the
  settle produced the "surface is non-deterministic — N computed-style
  difference(s) between two captures of the same commit" self-check failure on
  real consumer apps. `captureSurface` and `captureUrlToDir` now emulate
  reduced motion before the first `go()`/`goto` (persisting across every later
  navigation in the flow), and `captureStyleMap` declares it defensively for
  direct library users. Consumers whose components branch on reduced motion
  will see a one-time baseline shift to the motionless final state — the
  deterministic state a style gate should certify.

## [4.6.0] - 2026-07-18

### Added

- **Yarn Berry support in the cold path.** `styleproof-ci` pinned yarn 1 for any
  `yarn.lock`; on a Yarn 2+ repo that either refuses (the `packageManager`
  field) or cannot parse the lockfile, so every base-miss run failed. A
  `.yarnrc.yml` or a `packageManager: "yarn@2+"` pin now routes installs
  through corepack (`corepack yarn install --immutable`), which provisions the
  repo's own pinned release.
- **`styleproof.config.json` warns on unknown keys.** A typo'd `dirtyallow` or
  `cache_branch` was silently dropped — exactly the "config the user wrote must
  never be silently dropped" failure the validator forbids. Unknown top-level
  and `affected` keys now produce a loud stderr warning listing the known keys
  (a warning, not an error, so a newer release's key doesn't brick older CLIs
  during version skew). `styleproof-map --help` also now documents that
  `dirtyAllow` accumulates across config + env + flags instead of being
  overridden.

### Fixed

- **`styleproof-ci` reads project config from the HEAD checkout, and each side
  resolves its own spec.** Config was loaded before the flow pinned the
  consumer to `--head` — in the generated workflow that pre-checkout tree is
  the PR _merge commit_ — so a head that moved the spec via
  `styleproof.config.json` ran with the stale path and failed exit 2 with the
  cause invisible. Config now loads after the head checkout, and when `--spec`
  is not explicit, base-side probes and captures resolve the spec from the
  BASE checkout's own config while head-side ones use the head's — a
  config-only spec move now works end to end.
- **`styleproof-ci` failure taxonomy tightened.** A required upload's
  map-store/network fault exited 2 — the code reserved for usage errors — so
  exit-code triage retried the wrong thing; store faults now exit 5 (the same
  retryable class as restore faults) while consumer-state preconditions (dirty
  tree, missing manifest) keep 2, since retrying those can never succeed. A
  failed `styleproof-map --restore` _spawn_ (ENOENT) now prints the underlying
  error instead of "fault (exit null), re-run the job". Worktree residue from
  hard kills is reclaimed: every session start runs `git worktree prune`, and
  SIGINT/SIGTERM now dispose live worktrees before exiting.
- **`styleproof-affected --root` works from a monorepo.** `git diff` prints
  repo-root-relative paths, which the CLI resolved against `--root` and matched
  against a package-relative graph — every changed file was unplaceable, so
  every monorepo invocation degraded to `'all'`. The `--root` prefix is now
  stripped when resolving git paths into the graph (files outside the package
  still fail closed), and `styleproof.config.json`, `--graph`, and
  `--surfaces` now load relative to `--root` instead of the invoking cwd.

- **`REPORT_PUBLICATION_FAILED` now names its actual failure domain.** The
  Action's terminal trust step treated any non-`success` publish outcome —
  including a merely skipped step — as a publication failure, and conversely a
  failed PR-comment or commit-status delivery after a successful publish
  reported the diff verdict as if the reviewer had seen it. The trust state now
  distinguishes publish `failure` (→ `REPORT_PUBLICATION_FAILED`), publish
  skipped/cancelled (→ the diff verdict, `CERTIFICATION_FAILED` when absent),
  and delivery failure after a successful publish (→
  `REPORT_PUBLICATION_FAILED`). The verdict's `DEGRADED_BASELINE` check also
  accepts `base-capture-failed` case-insensitively, matching the downstream
  GitHub-expression gate.
- **`--tolerate-surface-failures` no longer promotes unledgered failures.** A
  nonzero Playwright exit with maps on disk but NOTHING in the surface-failure
  ledger (a self-check, nondeterminism, or harness failure) used to publish as
  a "partial baseline"; promotion now requires at least one ledgered surface
  failure, and anything else keeps the failing exit. Ledger filenames also
  gained a content digest so two surface keys that sanitize to the same
  filename can no longer clobber each other's entries.
- **`styleproof-ci` discards base-capture debris instead of keeping it as a
  baseline.** With ledgered failures now exiting 0, a nonzero base capture
  exit means an UNtolerated failure — any maps left on disk have no
  publishable manifest, and keeping them reported real regressions as
  approvable "new surfaces". The base dir is cleared and the run proceeds as a
  bare baseline with `base-capture-failed=true` (`DEGRADED_BASELINE`).
- **`styleproof-init --check`/`--upgrade` now treat both generated workflows as
  marker-owned.** The CI and approval workflow templates carry an ownership
  marker (like the pre-push hook already did), so a consumer-authored
  workflow at the same path reports `unmanaged` and is never overwritten by
  `--upgrade`, instead of being flagged stale and clobbered.
- **The generated pre-push hook no longer bakes the default spec path.** With
  the default spec, the hook execs bare `styleproof-prepush`, which resolves
  the spec at run time (flag > env > `styleproof.config.json` > built-in) — so
  moving the spec via config alone can't strand a stale baked `--spec`. A
  non-default `--dir` is still baked explicitly.
- **Cold-base captures resolve Playwright from the base worktree's own install.**
  `styleproof-ci` built PATH once from the consumer head's `node_modules/.bin`,
  so the base capture ran the head's Playwright CLI against the worktree's
  `@playwright/test` library — a version-mixing failure ("did not expect test()
  to be called here") on exactly the PRs that bump rendering dependencies,
  silently degrading them to a bare baseline. Base-side spawns now prepend the
  cold-base worktree's own `node_modules/.bin`; head-side spawns keep the
  consumer's.
- **Symbolic `--spec-ref` values resolve in the consumer checkout.** Inside the
  detached base worktree `HEAD` _is_ `--base` (so `--spec-ref HEAD` silently
  overlaid the base's own spec — a no-op defeating the flag) and
  `FETCH_HEAD`/`MERGE_HEAD` are per-worktree pseudo-refs that don't resolve
  there at all. The ref is now resolved to a commit SHA in the consumer
  checkout before any worktree is entered, and an unresolvable ref fails loudly
  up front even when the base restore would have hit.

- **A derived-only change now renders as reviewable evidence instead of failing
  closed with none.** When a surface's only differences are size/position
  longhands (`width`, `inline-size`, `transform-origin`, offsets…) — typically
  content-length drift widening a text span, or a pure sizing rule change — the
  noise-cleaning strip removed every finding, so 4.5.3's consistency guard
  correctly refused to claim "identical" but classified the run
  `CERTIFICATION_FAILED` with nothing for the reviewer to look at. Cleaning now
  keeps a surface's findings when stripping would silence a gating change
  (`cleanFindingsForDisplay`), titles them "size/position only, no styling
  property changed (often content-length drift…)", and the truth contract counts
  them reviewable — so the verdict is `VISUAL_APPROVAL_REQUIRED` **with rendered
  evidence**. The raw-only `CERTIFICATION_FAILED` backstop remains for shapes
  that truly cannot render (state-strip-only deltas). Reflow casualties next to
  a real driver fold exactly as before; exit codes are unchanged.
- **Cached-map diffs now see the baseline's tolerated-failure ledger.** The
  no-arg/`<baseRef>` forms read the base manifest AFTER cached-restore cleanup
  had deleted the directory, so `surfaceCaptureFailures` always read empty and a
  `PARTIAL_BASELINE` run silently degraded into approvable greenfield "new
  surfaces" (exit 3). The manifest is now read while the restored dirs exist,
  matching every other ledger read.
- **A surface captured only on base renders as `REMOVED surface 🗑️`, not "new
  surface 🆕".** The report/summary previously framed a disappearing surface as
  an addition with approve-forward guidance; removals now get their own heading,
  summary line ("approving accepts the disappearance"), and `isRemoved` in
  report.json.
- **A fresh capture clears any stale surface-capture-failures ledger** in the
  reused output dir (same hazard class as the browser-build sidecar): a failure
  recorded by a prior run no longer stamps a phantom "partial baseline" into a
  healthy recapture's manifest.
- **`"gateInventoryRemovals": false` now reaches the verdict.** The opt-out
  previously only skipped the job-fail step while the classification and commit
  status stayed an unclearable red; removals now downgrade to ordinary
  approval-required changes when opted out.
- **`styleproof-diff` and `styleproof-report` read `styleproof.config.json`**
  (`spec`, `cacheBranch`, `remote`) like every other CLI — without it, a repo
  whose config moved the spec or store branch computed a different compatibility
  key on the compare side than the capture side, and the no-arg diff (including
  the pre-push advisory diff) always missed.

## [4.5.3] - 2026-07-17

### Added

- **`PARTIAL_BASELINE` trust state (#276).** When the diff JSON reports
  `partialBaseline` / `explainedMissingBaselineSurfaces`, the Action classifies
  ledger-explained missing baseline surfaces as repair debt — after residue,
  inventory, and certification failures, before `DEGRADED_BASELINE` and visual
  approval. `changed` stays false for baseline-only gaps; mixed greenfield runs
  still exit `3` but `PARTIAL_BASELINE` outranks `VISUAL_APPROVAL_REQUIRED`
  while explained gaps remain. Commit status and job block fail with repair-base
  guidance; the approval box cannot clear this state.

- **`styleproof-ci` ephemeral worktrees (#277).** Restore probes and cold base
  install/capture run in detached git worktrees under `RUNNER_TEMP` (or the OS temp
  dir), so the consumer checkout is never checked out to `--base`. Head capture may
  still run in the consumer at `--head`. Worktrees are always torn down on success
  and failure; invalid SHAs fail loudly before capture.
- **Canonical comparison truth (`assessComparisonTruth`).** Diff JSON, durable
  report, PR comment, and trust state share one assessment of raw vs reviewable
  findings so they cannot invent disagreeing verdicts.

### Fixed

- **Baseline `@auto` crawl failures match head capture widths in diff/report (#276).**
  Viewport-detection failures recorded as `surface@auto` now classify head-only
  surfaces as broken baseline capture (not greenfield new) for any width of that
  exact surface key; width-specific ledger entries stay exact (`about@1280` does
  not match `about@900`). Diff exit `3` applies only to genuinely new surfaces.
  Report Markdown escapes inline injection in failure reasons; manifest JSON keeps
  the original failure ledger keys.

- **Partial baseline capture on the base branch (#276).** `styleproof-map
--tolerate-surface-failures` (and `styleproof-ci` on cold base capture only)
  records per-surface failures in the manifest, publishes a partial bundle when at
  least one map succeeds, and leaves self-check / zero-map / head capture
  fail-closed. Diff and report surface repair-base warnings instead of treating
  ledger-explained surfaces as greenfield new.

- **Report headline and global-chrome banners now count surface bases consistently.**
  The summary line reports unique changed product surface bases and, when more
  capture keys exist than bases, adds a labeled variant count. Product bases prefer
  authoritative capture `metadata.surfaceKey` (live-state and popup expansions share
  their declared base); older captures without metadata still strip only `@width`.
  The global-chrome tier names **captured surface bases** (not raw variant keys). A
  one-line glossary beside the headline explains `@width` and state/popup keys as
  variants of a base.
- **Diff/report/verdict coherence for derived-only (reflow) deltas.**
  `styleproof-diff` can report raw computed-style differences while
  `generateStyleMapReport` strips size/position longhands and previously claimed
  "all surfaces identical" with no crops. That pair must never become
  `VISUAL_APPROVAL_REQUIRED` (no reviewable evidence). Both CLIs now emit
  `reviewableCounts` + `reportConsistency`; raw-only noise fails closed as
  `CERTIFICATION_FAILED` (action gate + status), the report headline names the
  consistency failure instead of "identical", and approval UI stays off.

## [4.5.2] - 2026-07-16

### Fixed

- **`styleproof-ci --spec-ref` now works from a repo subdirectory.** The overlay's
  `<rev>:<path>` lookups resolved the spec from the repo root, so a workflow
  running the CLI with `working-directory: hud` and `--spec tests/e2e/….spec.ts`
  failed with a false "missing at --spec-ref" even though the file exists (hit by
  a consumer's 4.5.1 migration on its first cold capture). The lookups now use git's
  cwd-relative `<rev>:./<path>` form, matching how the same spec path is used by
  every pathspec call and filesystem write in the overlay.

## [4.5.1] - 2026-07-15

### Added

- **`styleproof-ci --spec-ref <ref>`**: on a cold base capture, when the base commit
  already contains the configured `--spec` path, overlay that file's bytes from
  `<ref>:<spec>` for the base render only (app source and lockfile stay at `--base`).
  The overlay is hidden from the dirty-tree gate with a narrowly scoped
  `assume-unchanged` index flag and is always cleared before the head checkout,
  including after a failed base capture. Omitted `--spec-ref` preserves 4.5.0 behavior.
  Invalid refs, missing specs at the ref, or absolute/out-of-repo spec paths fail loudly.

## [4.5.0] - 2026-07-15

### Added

- **`styleproof.config.json` is now the single project-config surface.** Every
  CLI reads `spec`, `dirtyAllow`, `cacheBranch`, `remote`, and
  `affected.{surfaces,graph,base}` from it as the lowest-precedence default
  layer (flag > env > file > built-in), alongside the Action's existing
  gate-policy keys. A configured repo runs `styleproof-affected` bare, and
  dirty-allow paths live in config instead of being threaded through hook and
  workflow invocations. A malformed file or wrongly-typed key fails loudly.
- **`styleproof-init --upgrade` and `--check`.** The generated pre-push hook,
  report workflow, and approval workflow are machine-owned thin wrappers;
  `--check` reports drift against the current release's templates without
  writing (exit 1 — CI-able), and `--upgrade` refreshes them in place, never
  touching the user-owned spec or playwright config.

- **`styleproof-ci`** — the cache-first CI orchestration as one command:
  `--base <sha> --head <sha>` restores both exact-SHA bundles, captures just the
  head on a head-only miss (HAR replay when the base recorded data), and rebuilds
  the pair cold on a base miss under the head's exact StyleProof release, with
  package-manager commands detected independently at each checkout. A failed
  base capture now produces explicit head-only degraded evidence while head
  capture remains fail-closed. The
  init-generated workflow step is now a single invocation instead of ~80 lines of
  copied bash, and emits `base-hit`/`head-hit`/`capture-needed`/
  `base-capture-failed`.
- **`styleproof-prepush`** — the canonical pre-push capture→publish flow,
  packaged. The generated hook is a two-line shim that execs it, so the rules
  (pushed-refspec selection, docs-only skip, restore-before-capture) update with
  each release instead of drifting in a copied hook file. The shim invokes the
  installed local binary directly, so a missing install fails instead of falling
  through to a package-registry download, and
  `styleproof-init --hook` refreshes a stale hook in place.
- **`styleproof-affected`** — the selective-remap verdict as a CLI over
  `affectedSurfaces`: dependency-cruiser graph in, changed files from git (or
  `--changed`), reviewer-checkable skip list and `--json` verdict out; exit `0`
  scoped / `3` unbounded.
- **`--dirty-allow <path>`** on `styleproof-map` (and `STYLEPROOF_DIRTY_ALLOW`) —
  tracked files a dev tool rewrites on every run (e.g. `next dev` regenerating a
  `tsconfig.json`) no longer mark a capture dirty, generalizing the built-in
  `next-env.d.ts` allowance.
- **The Action self-verifies its published report.** After pushing the report
  branch it reads the report back at the exact advertised commit and requires the
  embedded receipt to name this run's head SHA, run id, and attempt — failing
  closed instead of shipping a green run with a dead or stale `report-url`, so
  consumers can drop their own post-action read-back checks.
- **Map-store dogfood runs the production roundtrip on every same-repo PR.** A
  real browser capture is published to a per-attempt scratch branch, restored by
  exact SHA, certified byte-identical, and checked for the exit-4 miss contract.
  Cleanup distinguishes an absent branch from an inspection or deletion fault,
  so leaked scratch branches cannot hide behind a green run.

### Fixed

- **Restore faults no longer masquerade as cache misses.** `styleproof-prepush`
  exits with the persistent map-store/network failure instead of attempting an
  unrelated capture, and fallback captures now preserve explicit map/base dirs.
- **`styleproof-init --upgrade` preserves repository-owned pre-push hooks.** It
  only refreshes hooks carrying StyleProof's ownership marker; replacement of a
  custom hook still requires the explicit `--hook` command.
- **Action configuration now fails loudly through the shared config loader.**
  Malformed policy is no longer warned about and silently replaced with defaults.
- **Generated pre-push hooks execute the installed local binary.** Missing
  installs can no longer fall through to a registry lookup for an unpublished
  package name.

- **Every Action run now publishes a durable report receipt.** Clean comparisons
  commit the no-change report and return its immutable URL, so consumers can
  verify publication for every completed run instead of treating missing
  evidence as a clean verdict.
- **The consumer-checkout publish fallback now works from a partial isolated clone.**
  The isolated map-store checkout is a blob:none partial clone, and Git refuses to
  lazy-fetch missing objects while serving a local fetch, so importing the new
  commit into the consumer checkout failed with "protocol error: bad pack header"
  whenever the store already held other bundles. The consumer now fetches the
  branch tip through its own credentials first, which narrows the import to the
  newly committed objects, and the fallback push fully qualifies its destination
  ref so it can also create the branch on first publish.
- **Explicit workflow authentication no longer duplicates the checkout header.**
  StyleProof clears any inherited GitHub HTTP authorization value before adding
  `STYLEPROOF_MAP_STORE_TOKEN`, preventing GitHub from rejecting cold-cache
  clones with `Duplicate header: "Authorization"` while retaining explicit-token
  precedence over stale checkout credentials.

## [4.4.22] - 2026-07-13

### Fixed

- **The compatibility key no longer depends on how `cwd` was spelled.** A
  relative `cwd` made the Playwright-version probe throw internally, silently
  dropping that field from the key — so a publish and a restore in the same
  environment could stamp different keys, and every cache lookup missed
  (a silent full-recapture tax, never an error). The key inputs now resolve
  `cwd` first, and a regression test pins relative/absolute equality.

## [4.4.21] - 2026-07-14

### Fixed

- **GitHub Actions map publication no longer sends duplicate authorization headers.**
  StyleProof now resets inherited checkout headers before applying the single
  effective credential to isolated map-store clone and push operations.

## [4.4.20] - 2026-07-14

### Fixed

- **Map-store network operations can no longer wedge CI indefinitely.** Remote
  lookup, clone, and push commands now have a bounded timeout, and a stalled
  isolated push falls through to the authenticated consumer checkout path.

## [4.4.19] - 2026-07-14

### Fixed

- **Generated cache restores now evaluate each map in its own commit context.**
  CI checks out the base before restoring the base bundle and returns to the head
  before restoring the head bundle, so lockfile-changing pull requests reach the
  browserless hot path after their first published pair.

## [4.4.18] - 2026-07-13

### Fixed

- **Generated cold-cache workflows now publish from a clean tracked tree.** Yarn,
  pnpm, and Bun restore only the package metadata changed by the temporary exact
  StyleProof install while retaining that release in `node_modules` for capture.

## [4.4.17] - 2026-07-13

### Fixed

- **Generated cache-first CI now preserves the installed StyleProof release across
  base checkouts.** Cold-cache capture installs the head's exact release into an
  older base checkout and invokes the installed binary directly, preventing package
  manager reconciliation from silently running the base's older capture logic.
- **Generated workflows now reuse checkout authentication for map publication.**
  The redundant map-store token environment variable is omitted; the persisted
  checkout credential supplies the existing least-privilege `contents: write` path.

## [4.4.16] - 2026-07-13

### Fixed

- **Map-store publication now retains failures that occur while preparing a retry.**
  If an authenticated push fails and the next clone also fails, StyleProof reports
  both errors with their attempt and phase instead of replacing the actionable push
  failure with the later setup error.

## [4.4.15] - 2026-07-13

### Fixed

- **Failed map-store uploads now retain every Git transport error.** The
  workflow-token credential retry is no longer hidden by a later fallback, so
  hosted CI reports the authenticated failure needed to repair publication.

## [4.4.14] - 2026-07-13

### Fixed

- **Workflow-token publication now uses Git's credential protocol for the final retry.**
  The token stays out of remote URLs and process arguments, while real Git credential
  lookup is covered directly instead of relying on an executable askpass script.

## [4.4.13] - 2026-07-13

### Fixed

- **Workflow-token publication now retries through Git askpass.** When GitHub
  rejects the temporary checkout's explicit HTTP header, StyleProof clears that
  header and supplies the token through Git's credential prompt protocol without
  placing the secret in the remote URL or command arguments.

## [4.4.12] - 2026-07-13

### Fixed

- **Map-store publication now survives an isolated push losing Actions
  authentication.** If the sparse temporary checkout is rejected, StyleProof
  imports its generated commit into the original checkout and retries the push
  through checkout-v7's authenticated Git context.

## [4.4.11] - 2026-07-13

### Fixed

- **Map-store pushes now receive workflow authentication directly.** The final
  `git push` uses the same explicit reset-and-token arguments as the isolated
  clone, so temporary sparse-checkout config cannot drop the Actions token after
  a successful cold-cache capture.

## [4.4.8] - 2026-07-13

### Fixed

- **Map-store restore now retrieves only the requested commit bundle.** Restore
  clones branch metadata without a checkout, sparsely selects the requested SHA,
  and, on partial-clone-capable remotes such as GitHub, downloads only that
  bundle's blobs. Large long-lived map stores therefore no longer make every
  cache lookup clone all historical bundles on supported remotes. Publishing
  uses the same sparse checkout and stages only the requested bundle plus the
  store README; Git's sparse index preserves unseen bundles without downloading
  their blobs, so cache misses no longer materialise the complete store either.

## [4.4.7] - 2026-07-13

### Fixed

- **Explicit map-store credentials take precedence over checkout state.** When
  `STYLEPROOF_MAP_STORE_TOKEN` is set, StyleProof now uses it before inspecting
  persisted Git headers, so stale `actions/checkout` credentials cannot break a
  cold-cache map upload.
- **Generated CI authenticates map publication explicitly.** `styleproof-init`
  passes the workflow's least-privilege `github.token` as
  `STYLEPROOF_MAP_STORE_TOKEN`, so cold-cache uploads do not depend on private
  `actions/checkout` credential-storage details. Local hooks continue to reuse
  normal Git credentials without requiring this variable.
- **Map-store uploads now reuse credentials from `actions/checkout@v7`.**
  Checkout v7 keeps its HTTP header in an included temporary config rather than
  directly in `.git/config`; StyleProof now explicitly enables Git config includes
  and falls back to its locally registered checkout config before carrying that
  header into the isolated clone and push.
- **Map-store uploads now reuse the HTTP authentication persisted by
  `actions/checkout`.** The isolated `styleproof-maps` clone carries the
  checkout's URL-scoped extra header through clone and push, so cache-miss
  captures publish successfully without every consumer wiring a token into the
  CLI step.
- **Map-store uploads from Git hooks no longer inherit the caller repository's
  Git location variables.** A cold `styleproof-maps` upload could otherwise run
  its temporary `git init` against the consumer repository, set
  `core.bare=true`, and reject the push after a successful capture. StyleProof
  now isolates every child Git process from hook-exported repository paths.

## [4.4.1] - 2026-07-13

### Changed

- **`styleproof-init` now scaffolds the least-work v4 map loop.** Pull-request
  CI restores exact base/head bundles from `styleproof-maps`; a compatible base
  hit plus head miss captures only the head, while a base miss rebuilds the
  pair. Every fallback capture is bound to its explicit commit SHA and
  published, so the same cold work is not repeated on later pull requests.
  Temporary CI maps live under `runner.temp`, outside the checkout, and the
  fallback installs Chromium before capture. The generated Action pin is `v4`.
- **The generated pre-push hook is restore-first too.** Re-pushing an already
  published commit restores its exact bundle and skips the browser; a real miss
  captures once and requires a clean SHA-keyed upload before the push proceeds.

## [4.4.0] - 2026-07-13

### Changed

- **Spec-driven captures now run in parallel across Playwright workers.** The
  capture describe declares `parallel` mode itself, so surface×width tests fan
  out over the consumer's `workers` even when the project pins
  `fullyParallel: false` for its behaviour suite. Every generated test was
  already independent (own page, own map/HAR files, own self-check; ledger and
  manifest tests mkdir and tolerate any order), so the maps are byte-identical —
  a real consumer's 150-capture run dropped from 24.5 to 6.0 minutes at 4
  workers on the same box. A spec file whose OWN sibling tests read the captured
  maps in file order can opt out with `parallel: false`. Found while
  dogfooding against a large single-route consumer app.

### Fixed

- **An absolute `STYLEMAP_DIR` (or `--dir`) is respected as-is.** It was joined
  under `baseDir`, so `STYLEMAP_DIR=/abs/path styleproof-map` stranded the maps
  at `.styleproof/maps/abs/path` where no consumer looks. Relative dirs nest
  under `baseDir` unchanged. Also found dogfooding against a consumer app.

## [4.3.0] - 2026-07-13

### Changed

- **A removed surface now blocks (exit 1) instead of riding the exit-3 "only new
  surfaces" path.** A surface captured only on the base side is a deleted route
  or a dropped width — a reviewable change, printed as `✗ REMOVED surface` —
  never an onboarding case the approve-all box waves through under a "new
  surfaces" banner. Exit 3 now means only NEW (head-side-only) surfaces.
- **Stale acknowledgements gate everywhere.** A stale `allowRemoved` entry in
  `styleproof.inventory.json` now blocks like a stale data-residue
  acknowledgement (and the Action's inventory hard-gate counts both), so a
  ledger entry left behind cannot pre-acknowledge the next removal of that key.

### Fixed

- **Crawls never capture an off-origin redirect target.** A same-origin link
  that 302s to another origin (SSO, `/out?url=…`) previously entered the map as
  a surface — third-party, nondeterministic content. The CLI sweep now skips the
  page loudly and continues; a spec-driven capture fails naming the surface; an
  entry URL that redirects off-origin is a hard error.
- **The gate now surfaces what it did NOT compare.** The diff prints (and
  `--json` carries) the count of auto-detected volatile subtrees excluded from
  the comparison, and warns when the forced-state layer was skipped on BOTH
  sides — previously a head-side volatile region or a twice-skipped state layer
  could hide a real change with zero trace in the output.
- **A corrupt coverage ledger is a hard error (exit 2), not a silent disarm.**
  Unparseable `styleproof-coverage.json` used to read as "no registry", quietly
  turning the coverage, determinism, and residue gates into warnings at once.
  The residue footer also no longer misattributes a ledger-less bundle to the
  `dataResidue: "warn"` opt-out.
- **The Action fails closed on unexpected diff exit codes.** A node crash, OOM
  kill, or missing file (127/137/143/…) previously fell through to
  `changed=false` — a green "No visual changes" status for a run that never
  compared anything.
- **Approval can no longer wave through certification failures.** The Action
  gained a post-approval hard gate (like the inventory gate) for incomplete
  coverage, unproven determinism, and armed data-residue failures — none of
  which are restyles the approve-all checkbox should clear.
- Stale `exclude` entries are printed with the coverage verdict, and "coverage
  complete" now says "captured or explicitly excluded".

## [4.2.0] - 2026-07-13

### Changed

- **`styleproof-capture --crawl` now follows same-origin nav links.** Every
  page the site links to is crawled like the entry page, keyed by its route
  (`about`, `pricing`, …), with class coverage aggregated across the pages that
  share stylesheets. Previously the CLI crawl drove controls but silently
  dropped links, so a multi-page site reported "1/1 surfaces, coverage ✓" while
  losing every other page. `--no-follow-links` restores the entry-page-only
  sweep.

### Fixed

- **A non-head checkout in CI is no longer stamped with the pull request's head
  SHA.** `currentGitSha` now trusts `git rev-parse HEAD` and relabels only a
  checkout of the synthetic `GITHUB_SHA` merge commit, so a base-branch capture
  (the scaffolded cache-miss job) can never publish a base-tree map under the
  head's store key — a store poisoning that made later restores diff
  base-vs-base and report a false green. `pull_request_target` payloads are no
  longer trusted for relabeling at all, and a malformed `STYLEPROOF_SHA`
  override now errors instead of silently falling back.
- **Annotation move-suppression now requires provable displacement.** A
  cross-path annotation match may suppress its magenta boxes only when the
  container where the two paths diverge gained or lost captured children, or
  when the element slid into a vacated slot in its own container. This fixes
  three truthfulness bugs at once: a size-changing duplicate restyle swap no
  longer loses all visual proof, a sibling insertion into a uniform-shell list
  (menus, navs) no longer re-boxes every unchanged displaced item, and an
  independent removal + identical addition in different containers no longer
  cancel each other's annotations to zero.
- **`styleproof-diff` no longer misreports fresh ad-hoc captures as predating
  the determinism ledger.** The unknown-basis warning now names the real cause:
  ad-hoc `styleproof-capture` output records no ledger; spec-driven captures
  self-check and do.

## [4.1.0] - 2026-07-12

### Fixed

- **Annotated report crops no longer paint path-shifted subtrees as visual
  changes.** When an unkeyed sibling insertion renumbers `:nth-child()` paths,
  the report reconciles exact-equivalent entries across paths for annotation
  only. Genuine additions and removals stay highlighted, while exhaustive
  structural findings remain in the certification and audit details.
- **Pull-request captures and reports now stay bound to the real head commit.**
  GitHub's synthetic merge SHA no longer becomes the map or report provenance,
  and published report links point to the immutable report commit.
- **Certify-mode report comments now carry their source head marker**, so stale
  comments can be distinguished from the current PR head.
- **Annotation reconciliation preserves duplicate additions, removals, and
  forced-state changes.** Matching is one-to-one within a structural
  neighborhood, and indistinguishable duplicate provenance is reported as a
  deterministic unmatched occurrence rather than guessed. Ambiguous duplicate
  restyle swaps retain visual proof on both sides.

## [4.0.2] - 2026-07-11

### Fixed

- **Inserting a semantic sibling no longer turns every following element into a
  false restyle.** Capture paths now prefer privacy-safe hashed identities from
  stable attributes (`data-styleproof-key`, IDs, test IDs, link destinations,
  and form names) when they are unique among siblings, falling back to
  `:nth-child()` only when no stable identity exists. Raw attribute values never
  enter the map.
- **Reports no longer publish an unchanged image as a misleading highlighted
  twin.** The annotated crop is omitted when every changed rectangle falls
  outside the rendered crop.
- **New-surface screenshots no longer preserve a blank full-page tail.** New
  captures record their viewport and reports show that top viewport when the
  full-page screenshot is taller.
- **Shared changes now choose exposed proof and suppress misleading crops.** When
  the same change appears on an ordinary page and a modal-open state, the report
  excludes modal-background DOM content before viewport width; if no captured
  state visibly paints the change, it retains the audit details without images.

### Changed

- **New pages, states, and surfaces render before element-level diffs.** A new
  page can no longer be buried beneath shared-frame changes in the report.
- StyleProof reports now lead with named new surfaces in the summary that PR comments quote, and render new-surface screenshots before existing-surface diff groups so new-page PRs do not read like broad restyle churn.

## [4.0.1] - 2026-07-07

### Fixed

- **Unset capture specs no longer inflate Playwright's skipped-test count.** When
  `defineStyleMapCapture({ dir: process.env.STYLEMAP_DIR, ... })` or
  `defineCrawlCapture({ dir: process.env.STYLEMAP_DIR, ... })` runs with no `dir`,
  StyleProof now returns before registering generated capture tests instead of
  registering one skipped test per surface. Static `expected` coverage guards still
  run in the normal suite. (#215)

## [4.0.0] - 2026-07-07

The first major since v3. Three breaking defaults make StyleProof strict out of
the box — an unapproved change **blocks**, a silently-failing data endpoint
**gates**, and a manifest-less map bundle is **refused** rather than compared on
faith. Pin `BenSheridanEdwards/StyleProof@v4` to adopt; `@v3` stays on 3.x. Each
breaking entry below carries its one-line migration.

### Removed

- **BREAKING: a manifest-less map bundle is no longer compared — it fails with exit
  `2`.** Before, a two-directory `styleproof-diff`/`styleproof-report` where a side
  shipped captured maps but no `styleproof-manifest.json` (the legacy committed-map
  workflow) printed a one-line stderr notice and **compared anyway** (the tolerance
  added in #200). The same-environment guard can't be enforced without a manifest, so
  captures from different browser builds or platforms could diff as false changes. For
  **v4** that tolerance is removed: a side that ships maps with no manifest now fails
  loudly with exit `2` (usage/capture error), naming the bare side(s) and the remedy —
  re-capture with current StyleProof; maps without a manifest are unsupported. A dir
  with _no maps at all_ is unchanged: it is "no baseline yet", still the first-adoption
  review path (exit `3`), not a bare bundle. **Migration:** re-capture both sides —
  `styleproof-map` for spec-driven surfaces, or `styleproof-capture` for a one-shot
  design diff; both now write a `styleproof-manifest.json` into their output dir
  (`styleproof-capture` previously wrote none, which would have made the design-match
  flow fail under this change — it now stamps one, degrading the git SHA/dirty fields
  gracefully when run outside a git repo).

### Changed

- **BREAKING: `dataResidue` now defaults to `'gate'` instead of `'warn'`.** A
  data-boundary request (`replayUrl`, default `**/api/**`) that fails during a
  spec-driven capture means the endpoint's _fallback_ branch shipped as the certified
  state — its response-driven states were never captured. Warn-only was the
  backwards-compatible launch choice, not the correct one; the default is now to BLOCK.
  `'warn'` remains fully supported as the explicit opt-out (record + warn without
  gating); the acknowledgement ledger and stale-acknowledgement rot protection are
  unchanged. **Migration:** if a capture now fails on a data endpoint you expect to be
  down, either acknowledge the intentional failures in `styleproof.data-residue.json`
  (`{"<surface·endpoint>": "why"}`), or set `dataResidue: 'warn'` in the capture spec to
  restore the previous non-gating behaviour. A capture with no failing data request is
  unaffected. (#205)

- **BREAKING: `blocking` now defaults to `true`.** In review-gate mode
  (`require-approval: true`), an **unapproved** visual change now **fails the
  report job** (red ✗) out of the box, so the check blocks a merge even on a repo
  without a branch-protection rule requiring the `StyleProof` status (which needs
  GitHub Pro or a public repo). Previously the default was `false` — advisory-only,
  where only the commit status went red. The approve→re-run flow is unchanged: tick
  **Approve all changes**, re-run the job, and the re-run sees the sign-off and
  passes. Certify mode (`fail-on-diff: true`) is unaffected. **Migration:** to keep
  the old advisory-only behaviour, set `"blocking": false` in
  `styleproof.config.json` at your repo root.
- **Pre-push guidance no longer commits maps to the PR branch** (docs and repo
  hygiene only; no change to the published package, CLI, or Action). The
  pre-push recipe previously ended with `git add stylemaps` + a map commit on
  the branch — so maps appeared as changed files in every PR, and because all
  PRs wrote the same `stylemaps/` paths, each merge forced every other open PR
  to rebase. The recipe now captures and publishes to the SHA-keyed
  `styleproof-maps` store branch (what `styleproof-map` already does outside
  CI) and never touches the PR branch; `stylemaps/` is gitignored as a
  guardrail, and the README states the maps-never-in-PR rule explicitly.

### Added

- **Data-residue guard — a capture that embeds an unprovoked data-fault state now
  says so.** During a spec-driven capture, any request matching the data boundary
  (`replayUrl`, default `**/api/**`) that FAILS — a network error, or a 4xx/5xx —
  means the captured state rendered that endpoint's _fallback_ branch, so the states
  its real responses would drive are uncaptured and unproven (the failure mode
  documented in #202). StyleProof now names each such failure on stderr at capture
  time (what failed, what it means, what to do: fixture it via `page.route`/
  `liveStates`, or acknowledge it), records it on the capture (`StyleMap.dataResidue`),
  and surfaces it in `styleproof-diff` and the report's certification block. **Gate by
  default:** an _unacknowledged_ failing endpoint blocks the diff (exit 1); acknowledge
  intentional ones in `styleproof.data-residue.json` (`key → reason`), and a stale
  acknowledgement (the endpoint no longer fails) also fails so the ledger can't rot — the
  same discipline as `exclude` and the inventory guard. Set `dataResidue: 'warn'` to opt
  down to record-and-warn without gating. A 2xx endpoint that merely wasn't fixtured is
  **never** flagged (recording mode legitimately records live responses). `--json` gains
  an additive optional `dataResidue` field. A capture with no failing data request is
  byte-identical whichever mode you run. Fixes #205.
- **`styleproof-init` now installs the pre-push publish hook by default.** The
  capture-locally/publish-to-store flow is the out-of-the-box path, not an
  opt-in recipe: init scaffolds a `pre-push` hook (into `.husky/` when present,
  else `.githooks/` with a one-line activation hint) that runs `styleproof-map`
  — capture this commit, publish the bundle to the SHA-keyed `styleproof-maps`
  branch — plus an advisory `styleproof-diff`, so CI restores by SHA and stays
  report-only. `STYLEPROOF_SKIP_CAPTURE=1 git push` skips a push that can't
  affect render. Never overwrites an existing hook; maps never get committed
  to the PR branch.
- **`styleproof-init` now installs the approval workflow.** The generated report
  workflow runs with `require-approval: true`, but the `issue_comment` handler
  that flips the `StyleProof` status when a reviewer ticks **Approve all changes**
  previously had to be copied from `example/` by hand — leaving the review gate
  inert until someone did. `styleproof-init` now scaffolds
  `.github/workflows/styleproof-approve.yml` alongside the report workflow
  (copied verbatim from the packaged example, never overwriting an existing file),
  so the gate is complete out of the box. It activates once the init PR merges,
  since GitHub runs `issue_comment` workflows only from the default branch.
- **Enforced quality gates and an agent context layer** (repository tooling only;
  no change to the published package, CLI, or Action). A `commit-msg` commitlint
  hook and PR-title/body validation enforce Conventional Commits; gitleaks
  (staged-diff hook + full-history CI, fail-closed), CodeQL, and
  `npm audit --audit-level=high` add secret/SAST/dependency scanning; a machine
  `pull_request` check validates the PR template shape. `AGENTS.md` is now the
  tool-agnostic source of truth (previously a symlink to `CLAUDE.md`, now a thin
  vendor adapter), with `.agents/project/` documenting architecture, conventions,
  tech stack, glossary, the gate matrix, PR quality, and the Definition of Done
  (moved from `.agents/DEFINITION_OF_DONE.md`). Adds `.agents/decisions/` ADRs, a
  root `TODO.md`, and a `.claude/` PreToolUse hook that blocks `--no-verify`.

### Docs

- **README catches up with the shipped gates.** A new _What a green certifies_
  section surfaces the coverage, determinism, and inventory verdicts (3.9–3.14)
  that previously lived only in the CLI reference bullet, linking
  `docs/what-it-catches.md` and `docs/inventory-guard.md`; `styleproof-capture`
  joins the CLI reference (with `--until-covered`); the policy table gains
  `gateInventoryRemovals`; and the layout-equivalent-margin wording reflects the
  one-sided-imbalance fix below. The repo's Claude Code skills
  (`.claude/skills/styleproof*`) are fact-checked against the current CLI/API
  surface: dead cross-references removed; the gate-contract exit codes, crawl
  `expected` guard, browser-build compatibility key, and ledger verdicts added.

### Fixed

- **A two-directory `styleproof-diff`/`styleproof-report` no longer skips the
  same-environment guard in silence.** The guard (`assertCompatibleMapDirs`) compares
  platform/arch/node/Playwright/browser-build across both maps, but no-ops when either
  side carries no `styleproof-manifest.json` — so a committed-map workflow that ships
  maps but no manifest (exactly the flow most likely to compare captures across
  machines) got zero protection with nothing said. Both CLIs now print a one-line
  notice to stderr naming the bare side(s) — `before`, `after`, or `both` — pointing
  at `styleproof-map` to record a manifest, then compare anyway. It is a notice, not a
  failure: **exit codes are byte-identical** (plenty of legitimate manifest-less flows
  exist, e.g. `styleproof-capture` one-shots), and a pair where both sides carry a
  manifest behaves exactly as before, silently. `--json` is unchanged.

## [3.21.0] - 2026-07-07

### Added

- **Shared-chrome tier in the report and the `styleproof-diff` CLI.** When one
  change rides the frame every view draws — a persistent sidebar nav, header, or
  footer that moved on every surface that renders it — it is promoted to a single
  "🧱 Global chrome change" callout at the top, with the detail folded beneath,
  instead of repeating across a long surface list on several entries. The reviewer
  reads "the nav changed everywhere" once. The threshold is **structural, not a
  tunable knob**: an element path is chrome only when it is hosted on more than one
  surface base and changed on _every_ base that hosts it (full coverage of its
  hosting surfaces). A change on merely some surfaces, or a view's own content
  change entangled with the frame change, is never promoted — the view-specific
  detail always stays visible. Purely presentational: grouping keys, findings,
  counts, exit codes, and `--json` are unchanged.

### Changed

- **`styleproof-diff` human output now reuses the report's grouping.** One real
  change no longer prints once per surface with its derived-longhand echo: the CLI
  groups surfaces that changed identically into one finding (with the per-surface
  count on the header line), summarises longhands into shorthands, and folds the
  size/position-derived longhands (`transform-origin`, `width`/`height`, cascaded
  ancestor heights…) behind a `(+N derived longhands)` count. A one-view button
  restyle at one width that used to fill dozens of raw lines now reads as a single
  grouped finding. `--json` stays the complete, byte-stable machine contract (every
  surface, every raw longhand); exit codes are unchanged.

### Fixed

- **The report's certification block no longer contradicts the diff on inventory
  additions.** For the same capture pair, `styleproof-diff` correctly prints a
  navigable addition (additive, non-gating), but `styleproof-report`'s certification
  block still read `Inventory — ✓ navigable set unchanged` — telling a reviewer the
  navigable set didn't change when it did. The inventory line now echoes additions as
  an informational, still-✓-class clause (`✓ N navigable affordance(s) added: <keys>
(additions don't gate)`), with the same truncation and key-escaping discipline as
  the removals line. Removals still drive the ⚠/✗ gate semantics; additions are
  appended. The diff and the report can no longer disagree about the navigable delta.
- **The unit suite no longer flakes on spawned-CLI tests (test-infra only, no
  consumer-visible change).** The package-smoke test packed the live checkout with
  `npm pack`, which runs the `prepare` lifecycle (`tsc`) even under `--ignore-scripts`.
  `tsc` truncates each `dist/*.js` to zero bytes before rewriting it, so a CLI spawned
  by a _different_ test running concurrently under `node --test` could read a
  half-written `dist` module and die with a static ESM link error
  (`does not provide an export named …`) — surfacing as an "impossible" exit code (a
  flag-rejection test that pins exit `2` seeing exit `1`, or a spawned bin printing a
  missing-export `SyntaxError`). The smoke test now packs a staged copy of the package
  whose manifest carries no lifecycle scripts, so pack can never rebuild — the shared
  `dist` is never mutated mid-suite. Same coverage (the packed tarball is still
  installed and its API + every bin's `--help` exercised); the packed artifact is
  identical.

## [3.20.0] - 2026-07-07

### Fixed

- **Crawl no longer double-captures `/` and `/index.html` as two surfaces.** On a
  static multi-page site whose nav links the `.html` files, `/` and `/index.html`
  (and `/dir/` vs `/dir/index.html`) are the same route but were captured twice as
  byte-near-identical maps — doubling the capture work and duplicating every finding
  in the diff. The crawl's dedup identity now normalizes a trailing `index.html` to
  its directory path, so they collapse to one surface (first-seen href keeps its
  original navigable form). Only the literal `index.html` filename normalizes — a
  genuine `about.html` stays a distinct surface from `about`.
- **`styleproof-init` now states exactly which files it wrote — and that it did NOT
  touch `package.json` or your lockfile.** Adopters attributed the `styleproof`
  dependency entry (added by their package manager's `install`) to init; init only
  ever reads `package.json` and writes the spec, the dedicated Playwright config,
  `.gitignore` lines, and the CI workflow. The summary now enumerates those files and
  says plainly that the manifest and lockfile were left untouched.
- **The no-comparison outcome of `styleproof-diff` / `styleproof-report` names both
  ways forward.** When the no-args (inferred-base) path can restore no base map — no
  map-store remote, no cached bundle — nothing is compared. That already exits `2`
  (never a soft `0` a newcomer could read as "certified clean"); the message now says
  "nothing was compared" and names the two working alternatives: run in CI (or a repo
  with the `origin` remote) where the base is restorable, or the two-directory form
  `styleproof-diff <beforeDir> <afterDir>`. A regression test pins the exit-2 contract
  in a remote-less repo for both commands.
- **README: the Next.js coverage guard is described accurately.** The docs conflated
  two behaviors. With the auto-wired spec, `surfaces` and `expected` both derive from
  the same `discoverNextRoutes()` call, so a new static route is captured and expected
  together — **auto-covered, never a guard failure**. The guard **fails** only on
  genuine divergence (a dynamic route, a hand-maintained registry, or a route dropped
  from `surfaces` while still `expected`). Rewrote the overclaiming passages and the
  generated-spec comments to state both behaviors.
- **Layout-equivalent margin suppression no longer drops a real one-sided margin
  change.** `dropLayoutEquivalentMarginProps` suppressed any horizontal
  `margin-left/right/inline-start/inline-end` change whenever the element's rect
  was unchanged — reasoning that a margin that doesn't move the box is cosmetic
  drift. But a one-sided change (e.g. `margin-left: 0 → 40px` with `margin-right`
  untouched) that leaves the rect identical only stayed put because _something
  else compensated_; that is a genuine restyle, and it was silently dropped. The
  suppression now fires only when there is no **demonstrable px imbalance**
  between a side and its opposite — balanced drift (both sides move together) and
  forced-state deltas are still suppressed exactly as before, but a one-sided
  real change surfaces. A residual, consciously-deferred corner remains (a
  perfectly _balanced_ change held in place by external compensation), documented
  inline; closing it needs cross-element layout reasoning.
- **`styleproof-init` no longer imports the whole library barrel (fixes a CI
  flake).** The scaffolder only needs `discoverNextRoutes`, but it imported it
  from `dist/index.js` — dragging capture, the crawler, the report renderer, and
  six Playwright-importing modules into a tool that writes files and captures
  nothing. Loading that oversized module graph concurrently (init's own suite
  spawns the CLI many times, alongside the rest of `node --test`) is what made
  init's tests flake in CI, red-flagging releases with no code cause. It now
  imports from the `dist/routes.js` leaf (`fs` + `path` only): init's transitive
  module graph drops from 21 dist modules to 1, with zero Playwright modules on
  its load path. Behaviour is unchanged; a regression test pins the leaf import.
- **Popup capture: verified reset + identity-bound triggers (no leaked-overlay
  contamination, no wrong-trigger keying).** On a surface whose `go()` doesn't
  navigate (SPA variants), the between-popups reset was Escape-only and assumed:
  a toast or `[role="status"]` overlay Escape can't dismiss leaked into the next
  popup's capture, and each reopen re-enumerated triggers positionally, so a
  shifted trigger set (e.g. a click that adds a button) could key a popup under a
  different trigger than the one originally enumerated. Triggers are now re-bound
  by the DOM identity recorded at first enumeration, and the reset is verified
  against the surface's pristine overlay set; a candidate that can't be opened
  safely is skipped loudly (a `styleproof:` warning naming the popup and the
  leaked overlay or missing trigger) instead of being captured contaminated,
  mis-keyed, or — with self-check on — saved unproven. That identity is the
  trigger's DOM path **and** its accessible label, not the path alone: for an
  id-less trigger the path ends in `:nth-of-type`, which is still position within
  a parent, so a same-tag same-parent sibling injected earlier in DOM order
  between enumeration and reopen would slide the recorded path onto a different
  trigger and key its popup under the wrong one — silently. Requiring the label
  (the same aria-label/name/text/title accessible name the crawler reads) to match
  too turns that mismatch into the same loud skip. Navigating surfaces are
  unaffected.

## [3.19.0] - 2026-07-06

### Added

- **Selective-remap wiring: `explainAffectedSurfaces` + the pre-push recipe.** The
  sound core (`affectedSurfaces`) shipped in 3.17.0 returns a bare `Set | 'all'` that
  names nothing; the new pure `explainAffectedSurfaces(result, allSurfaceKeys, reason?)`
  formatter renders the verdict as reviewer-checkable lines — which surfaces re-capture
  and which reuse their committed base map — so a pre-push hook or CI log can print the
  skip list before anyone trusts it. `affectedSurfaces`'s return shape is unchanged
  (backward-compatible; the helper takes the surface keys as a second argument rather
  than extending the sentinel). README's selective-remap section gains the helper, its
  output, and the full `git diff → dependency-cruiser → affectedSurfaces → capture subset`
  pre-push recipe. Opt-in and advisory throughout — the default full-coverage gate is
  untouched.

### Fixed

- **Report tables escape hostile CSS values (no Markdown breakout).** A property
  value carrying a `|` used to split a report table row, and a backtick used to close
  the code span and leak live Markdown (`content:"…"`, `url(…)`, `font` strings). The
  render boundary now escapes values instead of stripping them — `|` → `\|`, and the
  code fence widens past the value's longest backtick run — so hostile values render
  as one intact, readable cell. `report.md` only; the privileged review comment was
  never affected.
- **The navigable-removal guard now sees SVG `<a>` nav links.** The in-page harvest
  keyed anchors off `tagName === 'A'`, which is HTML-only (SVG reports lowercase `a`),
  so an SVG nav link never entered the inventory and its removal never gated. The tag
  check is now case-insensitive, the selector matches any-namespace `href`
  (`a[*|href]`), and the target falls back to `xlink:href` — an `<svg><a>` link now
  resolves like an HTML one.
- **Single-value `transform-origin`/`perspective-origin` jitter is suppressed.** The
  sub-pixel-origin equality check required at least two length components, so a
  one-value origin (`50px`) leaked rounding jitter as a false diff. One to three
  components are now all suppressed within `ORIGIN_EPSILON_PX`; a real, larger change
  still reports.
- **`styleproof-diff --json` exits 2 (not 1) when the file cannot be written.** A bad
  `--json` path is a usage/setup error, but the write sat outside the guarded blocks
  and let the failure fall through to exit 1 — which CI reads as a real diff. It now
  reports to stderr and exits 2.
- **Crawl flag docs corrected.** `--max-depth`'s default is documented as 16 (not
  "unbounded" in `--help`, not "3" in the JSDoc); `--until-covered` is now listed in
  `styleproof-capture --help`.
- **Crawl no longer silently drops surfaces to key collisions, and mapping no longer
  clicks title-only destructive controls.** Five soundness fixes across the crawl path:
  - `selectCrawlLinks` deduped by raw URL, so `/about` and `/about/` — one route — were
    two links that keyed identically and the second capture overwrote the first. Trailing
    slashes are now normalized in the dedup identity (root `/` and the query string are
    left intact), so a route is captured once.
  - Genuinely distinct surfaces whose derived keys collide (e.g. `/a/b` and `/a-b` both
    slugify to `a-b`) previously overwrote each other's map file. `selectCrawlLinks` now
    disambiguates with a `-2`, `-3`, … suffix (mirroring the surface crawler), so every
    surface survives.
  - `defaultLinkKey` joined query-param values in iteration order, so `?tab=a&x=b` and
    `?x=b&tab=a` — the same route — keyed as `a-b` vs `b-a` and flapped the coverage
    guard into phantom regressions. Params are now sorted by name before joining.
  - The surface crawler's clickable-candidate label omitted the `title` attribute, so an
    icon-only `<button title="Delete">` labeled as `button` and slipped past the
    destructive-action guard — mapping would click it. `title` is now part of the label
    input in both crawlers.
  - The variant crawler carried a weaker, divergent copy of the destructive-action word
    list (missing `revoke|reset|wipe|drop|rotate|provision|seal|regenerate|renew`). Both
    crawlers now share one `DANGER_SOURCE` constant, so mapping refuses the same set of
    destructive controls everywhere.
  - `defineStyleMapCapture` and `defineCrawlCapture` now assert every expanded capture
    key is unique before running: the `surface.key-variant.key` join is ambiguous
    (`a` + `b-c` and `a-b` + `c` both expand to `a-b-c`), which used to overwrite a map
    file with no error. The key format is unchanged (it's public — filenames and report
    identities); a collision now throws up front and names both origins so the author can
    rename one.
- **Sass `@use`/`@forward` in a CSS Module now fails closed to `'all'`.** A
  `.module.scss`/`.module.sass` that loads a partial via `@use`/`@forward` can pull in
  global rules the JS import graph can't see, so `classifyStyleChange` now treats any
  such file as global (`'all'`) — a sound over-approximation, no heuristics. A plain CSS
  Module with only class selectors stays `'scope'` as before.
- **Legacy Sass/CSS `@import` in a CSS Module now fails closed too.** The fail-closed
  load check missed the `@import` form, so a `.module.scss` loading a partial via
  `@import "vars"` — whose members merge in exactly like `@use` — classified as `'scope'`
  and could silently skip a re-capture. `classifyStyleChange` now treats any
  `@use`/`@forward`/`@import` load as global (`'all'`), covering both the Sass partial
  load and the plain-CSS pass-through (`@import url(x.css)`, whose selectors are not
  hashed into the module's per-file scope, so it escapes the module). Only ever widens
  toward `'all'`; a module with no load directive still stays `'scope'`.
- **`affectedSurfaces` now canonicalizes paths across all inputs, closing a silent
  unsound skip.** `surfaces` entries, `changedFiles`, graph edges, and `files` are now
  normalized to one spelling (strip a leading `./`, collapse `//`, resolve `.`/`..` as
  pure string math — no fs), so a `./pages/Home.tsx` surface entry no longer misses a
  reachability hit spelled `pages/Home.tsx` and gets dropped from the affected set. And a
  declared surface whose entry path appears in neither `files` nor any graph edge is now
  unplaceable → `'all'`, the same fail-closed rule as an unplaceable changed file.
- **Stale browser-build sidecar can no longer stamp a false fingerprint.**
  `styleproof-map` now deletes any prior run's `styleproof-browser.json` before Playwright
  runs, and `writeBrowserBuildSidecar(dir, undefined)` now removes an existing sidecar
  rather than leaving it. Previously a reused capture dir plus a run that recorded no
  browser version would fold the _previous_ run's build into this run's manifest, and
  `assertCompatibleMapDirs` would trust that false `browserVersion` fingerprint.
- **`captureStyleMap` no longer leaks its motion-freeze `<style>` onto a reused page.**
  The freeze injected for the base/forced-state reads was re-applied without a handle and
  never removed, so on a page recaptured **without a reload** (an SPA `go()` that doesn't
  navigate, multi-surface reuse, the self-check's re-run) the next capture's motion pass
  read the still-frozen transition/animation longhands (`none`/`0s`) as its baseline —
  phantom drift that surfaced as a **false "non-deterministic capture"** self-check
  failure. The re-applied tag is now tracked and removed in a `finally`, so throw paths
  clean up too. (No API change.)
- **`liveStates` + `expected` no longer reports a false coverage gap.** A surface with
  `liveStates` is captured only as its split expansions (`home-loading`, `home-loaded`) —
  the bare base key is dropped by design — but the coverage ledger recorded `expected`
  in base keys and the gate compared captured keys literally, so a fully-captured app
  failed the gate with `uncovered: ['home']` (live in 3.18.0). The ledger writer now
  records `expected` already translated through the same liveState expansion, and the
  suite-side guard maps each capture back to its originating `surfaceKey` — a precise
  mapping via real metadata, so an unrelated `home-banner` never satisfies an uncaptured
  `home`. Both the spec-driven and crawl capture paths are fixed consistently.

## [3.18.0] - 2026-07-06

### Added

- **Crawl coverage guard (`defineCrawlCapture` gains `expected` + `exclude`).** A
  link-crawled SPA can now reconcile its _rendered nav_ against a declared route
  registry, both directions: a rendered link with no `expected` entry fails as a new
  route with no owner, and an `expected` route the nav stopped linking fails as a nav
  regression. For such an app the nav is the route universe, so this is the spec
  guard's list-vs-ledger discipline with the nav as the source of truth. Because the
  link set isn't known until the page renders, the check runs _inside the capture
  test_ (fires when `STYLEMAP_DIR` is set), not in the plain suite like the Next
  guard. `exclude` (`key → reason`) opts out conditionally-rendered links (auth /
  feature-flag) so they can't flake the guard; an `exclude` key in neither `expected`
  nor the rendered nav fails as stale. Opt-in and backward-compatible: omit `expected`
  and the crawl behaves exactly as before (captures what the nav links to, asserts no
  completeness). New pure `crawlCoverageGaps` export for asserting reconciliation
  yourself. README's "protected out of the box" scoped to what's wired per framework.

### Fixed

- **`--crawl` now honours the fail-loud contract on unreadable CSS.** Three deviations on
  the crawl path let a page with a cross-origin stylesheet be certified without ever being
  fully looked at:
  - Breakpoint auto-detection swallowed the "unreadable stylesheet" throw and silently swept
    only 1280px — every other band certified unchanged without being rendered. The crawl now
    propagates the throw like every other entry point (`styleproof-capture` one-shot,
    `styleproof-map`); the message advises pinning `--widths` for a cross-origin-CSS page.
  - The coverage verifier read class vocabulary only from _readable_ sheets, so a design
    served cross-origin could pass `--require-full-coverage` with an artificially complete
    verdict. Unreadable sheets are now counted and surfaced as **named residue**: a plain
    crawl prints `N stylesheet(s) unreadable — class coverage not provable against them`, and
    `--require-full-coverage` treats them as residue → exit 4. (`CrawlCoverage` gains an
    `unreadable: string[]` field; purely additive.)
  - `--max-depth` had two different defaults (16 in `CRAWL_DEFAULTS`, 1000 in the CLI). The
    CLI default is now **16 everywhere** — the cap exists to bound append-generator UIs (a
    composer that appends a fresh-identity node per click, which dedup can't terminate); 1000
    made it decorative. Raise with `--max-depth` for a genuinely deeper nest.
- **The navigable-removal hard-gate now has data out of the box for new scaffolds — and
  says so when it doesn't.** The Action defaults the inventory gate _on_ (3.14.0), but
  inventory _capture_ defaults off, so on a spec that doesn't opt in, no map carries an
  inventory, the diff's `inventory` verdict is `null`, and the gate counted zero removals
  forever — armed, but with no ammunition. `styleproof-init` already scaffolds
  `inventory: true` in the generated capture spec (since 3.15.0's zero-config default), so
  **freshly scaffolded projects get the protection**; existing specs are untouched and stay
  opt-in. To make the mismatch impossible to miss on pre-existing specs, the Action's gate
  step now prints a `::notice::` — _"inventory gate is on but the captured maps carry no
  inventory — set `inventory: true`"_ — instead of silently passing green, and
  `styleproof-diff --json` emits an `inventoryNote` explaining the `null` verdict. Both are
  notices, never failures: a spec that deliberately omits inventory capture keeps working.

- **The compatibility guard now keys on the real browser build, not just the Playwright
  npm version.** Each capture records `browser().version()` (the actual Chromium build) in
  its manifest, and `styleproof-diff` / `styleproof-report` refuse to compare two maps whose
  builds differ (exit 2, both builds named). The npm `@playwright/test` version was only a
  proxy: the actual binary can change while it holds constant — a `playwright install`
  re-download after a cache wipe, a different `PLAYWRIGHT_BROWSERS_PATH`, or a CI image
  bump — and two maps captured under different Chromium builds used to pass the guard and
  then diff for real, walling the PR with false diffs the canonicalizer can't absorb.
  Backward compatible: the build is compared only when **both** manifests carry it, so
  bundles cached before this field keep comparing against each other; a build change now
  fires the scaffolded recapture fallback instead of a cross-build compare. Fonts are
  documented as an environment responsibility (too noisy across machines to fingerprint
  cheaply); see the same-environment note.

- **A missing map is now refused, not mislabelled as "all new surfaces".** When one dir
  held zero captures while the other held some, `styleproof-diff` used to mark every
  surface `missing` and exit `3` ("only new surfaces") — the Action then rendered the
  whole app as 🆕 new baselines a reviewer could approve wholesale. An empty **base** (a
  restore that "succeeded" into an empty dir, a wrong `--base-dir`, a contributor without
  the pre-push hook) meant approving a possibly fully-regressed head as the baseline; an
  empty **head** (a head capture that produced nothing) meant approving a head that
  rendered zero surfaces. Now: a bundle that claims to exist yet holds zero captures — a
  `styleproof-manifest.json` present alongside no maps, on either side — and any empty
  head exit `2` with their own named causes (`base map missing: restore it from the map
store or recapture both sides — refusing to treat every surface as new` / `head map
missing: the head capture produced zero surfaces — recapture the head side; refusing to
treat every surface as removed/new`), distinct enough that the scaffolded workflow's
  capture-needed fallback is the obvious remedy in CI logs. A truly **bare** base dir (no
  manifest, no maps) still means "no baseline exists yet" — the first-adoption flow where
  the base commit predates the capture spec — and keeps the exit-`3` new-surfaces review
  path. To keep that discrimination sound, `styleproof-map` no longer writes a manifest
  (or uploads) when a capture run produced zero surfaces. `styleproof-report` shares the
  load path and is refused identically, so it can't render the misleading all-new page
  either. Exit `3` keeps its meaning: no baseline for _these_ surfaces — new against an
  existing baseline, or the very first one.

### Security

- **Surface keys are escaped before they reach the privileged PR comment.** Surface keys
  originate from artifact filenames — attacker-controlled in the fork capture/report split
  — and flow into the bot comment (sliced from `report.md`'s headline). Markdown/HTML
  control characters (`` ` ``, `[`, `]`, `(`, `)`, `<`, `>`, `|`) are now stripped where a
  key is interpolated into the report headline, certification, and summary lines, so a
  crafted key can't inject a link, image, or table into the comment. (Crop filenames were
  already restricted to `[a-z0-9-]`; this is the display-side equivalent.) No code
  execution was possible; this closes a Markdown-injection surface.

## [3.17.0] - 2026-07-05

### Changed

- **`report.md` is bounded so GitHub can always render it.** A large redesign used to
  produce a `report.md` too big for GitHub's markdown viewer (it refuses to render past
  ~512 KB) — the reviewer clicked through and got _"we can't show files this big"_, so the
  report was useless exactly when the change was biggest. The generator now holds
  `report.md` to a byte budget (`maxReportBytes`, default ~400 KB): it emits full property
  tables greedily, then lists any remaining changed surfaces as one-liners (name · change
  count · crop link) under an announced banner. The exhaustive per-row detail is always in
  `report.json` and every crop in `crops/`, so nothing is dropped from the certification —
  only the inline detail is capped. A report a reviewer can't open isn't a source of truth.

### Added

- **`affectedSurfaces` — selective-remap core (opt-in, advisory).** Given the files a
  change touched, a declared surface→entry map, and a module graph (any tool's output
  in `{ from, to }` shape — dependency-cruiser maps directly), returns exactly the
  surfaces that could have rendered differently, or the sentinel `'all'`. Sound by
  construction: it over-approximates and resolves every uncertainty to `'all'` — global
  stylesheets/tokens, vanilla (unscoped) stylesheets, `createGlobalStyle`, design-system
  configs, unbounded `import(x)`, and unplaceable files all force a full re-capture;
  computed `import(`../dir/${x}`)` is recovered as a bundler context module (directory-
  level, never a miss). Ships with `classifyStyleChange`. Purely additive, adds no
  dependency, and never touches the default gate — the gate still captures every surface
  and lets the map be the oracle. New export; existing specs unaffected.

## [3.16.0] - 2026-07-05

### Added

- **The scaffolded PR workflow prunes its own report branch, out of the box.**
  `styleproof-init`'s `.github/workflows/styleproof.yml` now also runs on
  `pull_request: closed`: when a PR closes, a `prune` job removes that PR's `pr-<n>/`
  folder from the report branch (`styleproof-reports`), so the branch no longer grows
  without bound as PRs come and go — no adopter has to remember to garbage-collect it.
  The report job is unchanged, only guarded to skip the close event. Covered by the
  `styleproof-init` workflow test.

## [3.15.0] - 2026-07-05

### Changed

- **Computed values are compared canonically, so a re-serialization isn't a change.** A
  browser or build-tool version can serialize an _identical_ value differently — a Chromium
  bump rewrites `rgba(8, 18, 32, 0.62)` as `#0812209e`, a Tailwind migration reformats a
  font list's comma spacing — and StyleProof reported every one of those as a difference,
  drowning a re-baseline in changes that aren't changes (and blowing up the report). The
  diff now compares by a canonical form: colours are parsed to one `rgba()` (across
  hex / `rgb()` / `rgba()` / `hsl()` / `hsla()`, short and long hex, comma and modern space
  syntax) and comma/whitespace runs are normalised outside quotes. A green stops flickering
  red across browser versions — captures are serialization-independent.

  Safety: only _provably-equal_ values ever collapse. A value that can't be parsed with
  confidence (or lives inside a quoted string) is left byte-for-byte, so a real change —
  `#ff0000` → `#ff0001`, `0.5` → `0.6` alpha, a different font — always still surfaces. The
  report shows the real captured strings; only the equality test is canonical.

## [3.14.0] - 2026-07-05

### Added

- **The GitHub Action hard-gates on unacknowledged navigable removals, out of the box.**
  A removed route / tab / menu-item — a feature going unreachable — is categorically not a
  restyle, so it must not be waved through by the review-gate's "approve all changes" box.
  The Action now reads the diff's machine-readable inventory verdict (3.13.0) and, as a
  final step in **both** certify and review-gate modes, fails when
  `inventory.unacknowledged > 0`, naming each removed affordance — unless the removal is
  recorded (with a reason) in `styleproof.inventory.json`. Style diffs are unaffected
  (they stay report-only / sign-off). On by default; set `"gateInventoryRemovals": false`
  in `styleproof.config.json` to opt out. Covered by a new `action-dogfood` removal
  scenario (base offers `/a` + `/b`, head drops `/b` → the Action fails).

## [3.13.0] - 2026-07-05

### Added

- **`styleproof-diff --json` now carries the inventory verdict.** The structured output
  gained an `inventory` field alongside `coverage` and `determinism` — so all three
  source-of-truth axes are machine-readable, matching the report's certification block.
  Shape: `{ removed, added, unacknowledged, staleAcknowledgements }` (arrays of keys),
  or `null` when no capture carried inventory. Previously the inventory removals were
  printed to stdout but absent from `--json`, forcing a CI that wanted to hard-gate on a
  dropped nav item to grep human prose. Now it can read `inventory.unacknowledged.length`.

## [3.12.0] - 2026-07-05

### Changed

- **Inventory guard: target-based keying.** Source-of-truth step 4 (keying honesty).
  Tabs / menu items / nav buttons now key by the most stable identity the element
  exposes — a developer-authored `data-testid`, else a non-generated `id` /
  `aria-controls` — falling back to the label slug only when there's none. Previously
  they always keyed by `slug(accessible-name)`, so a wobble in the **label** (a live
  count badge like "COMMAND 5" → "COMMAND 3", a re-word) faked a `removed` + `added`
  pair. Links were already immune (they key by href); this extends the same
  target-based principle to the rest.

  Framework-generated ids (React `useId` `:r0:`, Headless UI `headlessui-…`, Radix,
  hashes) are rejected so keying on them can't _add_ churn. The design keeps the
  guard's safe failure direction: the label-slug fallback turns a wobble into a
  **surfaced** removed+added (a red you see and acknowledge), never a hidden real
  removal. Give a nav item a `data-testid` to key it immune to its own text.

  Note: an id-bearing affordance's key changes from `<role>:<slug>` to
  `<role>:#<id>`, so existing `styleproof.inventory.json` acknowledgements for such
  items need re-keying once (the guard names the new key).

## [3.11.0] - 2026-07-06

### Added

- **Report leads with the certification gates.** Source-of-truth step 3: the reviewer-
  facing `report.md` now opens with a **Certification** block — the three source-of-truth
  verdicts, so "is this green trustworthy?" is answered before the pixel details:
  - **Coverage** — ✓ complete / ✗ INCOMPLETE (names the uncaptured surfaces) / ⚠ not asserted;
  - **Determinism** — ✓ proven / ✗ NOT proven / ⚠ unknown;
  - **Inventory** — ✓ navigable set unchanged / ⚠ N affordance(s) removed (names them) /
    ✓ N removal(s), all acknowledged.

  These verdicts were previously visible only in the `styleproof-diff` CI logs; now
  they're in the artifact a reviewer actually reads. The block is omitted for an old
  bundle that carries no certification metadata, so nothing changes for legacy captures.

## [3.10.0] - 2026-07-06

### Added

- **Determinism provenance — a green needs a proven-deterministic capture.** Source-of-
  truth step 2: a clean diff of two _nondeterministic_ captures is meaningless (they
  might just happen to match). The capture now records its determinism basis in the
  ledger — `self-checked` (captured twice, styles matched — a drift would have failed the
  capture), `replayed` (rendered against a recorded HAR, deterministic by construction),
  or `unproven` (neither) — and `styleproof-diff`:
  - **blocks (exit 1) when either side is `unproven`**, even on an empty style diff;
  - prints `✓ determinism proven — base X, head Y`, `✗ determinism NOT proven …`, or
    `⚠ determinism basis unknown` (an older bundle with no field — degrades, never a
    false red). The record-then-replay flow (base `self-checked`, head `replayed`) is
    proven, as it should be.

## [3.9.0] - 2026-07-05

### Added

- **Coverage provenance — a green now states its completeness basis.** Source-of-truth
  step 1: a green from `styleproof-diff` used to silently imply completeness it couldn't
  back up (it certified only the surfaces it happened to capture). Now the capture writes
  a coverage ledger (`styleproof-coverage.json`) into the bundle — the declared
  `expected` registry, or `null` — and `styleproof-diff` reads it and:
  - **blocks (exit 1) when a registered surface was never captured**, even if the style
    diff is empty — the one failure the gate couldn't catch before (a green over a
    surface it never looked at). This checks the surfaces actually captured, so a
    declared surface whose capture _failed_ is caught here, where the suite guard (which
    checks the declared list) cannot see it;
  - prints the basis on every run: `✓ coverage complete — all N registered surface(s)
captured`, `✗ coverage INCOMPLETE — …`, or `⚠ completeness NOT asserted` (no
    registry — certifies only the captured surfaces, so declare `expected` to certify
    completeness). A crawl records `expected: null` honestly (it captures what the nav
    links to, not proven-every-route).
- `isMapFile` / `RESERVED_BUNDLE_FILES` (map-store) — one place that knows which bundle
  files are surface maps vs metadata sidecars, so a new sidecar can't read as a phantom
  "new surface".

## [3.8.0] - 2026-07-05

### Added

- **Zero-config out of the box** — `styleproof-init` now scaffolds a crawl-by-default
  spec for any non-Next.js app: `defineCrawlCapture({ from: '/', settle, inventory: true })`
  captures every surface the nav links to (the root plus each same-origin `<a href>`)
  with **nothing to hand-list** — the surface set is discovered from the rendered nav and
  can't drift from it. Next.js keeps filesystem route discovery; both variants now enable
  the inventory guard by default.
- **`defineCrawlCapture` auto-width** — omit `widths` and StyleProof detects each
  discovered surface's `@media` breakpoints and sweeps one viewport per band, the same
  zero-config behaviour explicit surfaces already had.
- **`defineCrawlCapture` `settle` hook** — run an app-specific step (e.g. trigger
  scroll-reveal) after navigating to each crawled surface, for parity with a hand-listed
  surface's `go`.
- **`inventory` spec option** — `defineStyleMapCapture` / `defineCrawlCapture` now forward
  `inventory: true` to the capture, so turning the inventory guard on (a removed nav item
  fails `styleproof-diff`) is a one-line opt-in from a spec, no manual `captureStyleMap`.
- The crawl now always covers its `from` root on an unfiltered crawl, so a home page not
  linked in its own nav — or a single-page app with no links — is still captured.

### Changed

- `styleproof-init` guidance now leads with "it runs on your first PR with no extra
  steps" (CI captures both sides on a cache miss); the local `npx styleproof-map`
  pre-cache is framed as an optional speedup, not a required first step.

### Tests / docs

- **Dogfood: the "100% surfaced" contract** — `test/pr-surfacing.e2e.spec.ts` runs the
  real capture → diff → report flow for every change class (resting style,
  `:hover/:focus/:active` drop, `::before/::after`, DOM add/remove/retag, a removed nav
  item via the inventory guard, a new surface, and a clean no-op) and asserts each is
  surfaced — the last two levels through the actual `styleproof-diff` / `styleproof-report`
  CLIs. Closes the four classes that previously had no end-to-end proof (`:active` drop,
  DOM removed, retag, pseudo-element change).
- **Dogfood: zero-config flow** — `test/cli-flow.e2e.spec.ts` runs `styleproof-init` on a
  real multi-page app and proves the generated crawl spec captures every page (root +
  pricing + about), multi-width, with the inventory harvested — no spec editing.
- **`docs/what-it-catches.md`** — states what StyleProof catches and its honest boundary
  (surfaces it never captured), so a green check is earned, not assumed.

## [3.7.0] - 2026-07-04

### Added

- **Inventory guard** — StyleProof can now assert the navigable UI doesn't silently
  shrink. Opt in with `captureStyleMap(page, { inventory: true })` and each surface's
  navigable affordances — internal route links, `role=tab`, `role=menuitem`,
  button-only nav — are harvested (keyed stably) into `StyleMap.inventory`.
  `styleproof-diff` then unions the reachable set across both sides and **exits 1 on
  any affordance present on base but absent on head** — a feature that stopped being
  reachable — unless it's acknowledged in `styleproof.inventory.json` (`{"<key>":
"<why>"}`, path overridable via `STYLEPROOF_INVENTORY`; a stale acknowledgement is
  flagged so the ledger can't rot). Closes the certification diff's blind spot for the
  information-architecture / replacement class: a redesign staged as a new surface, or
  a nav item / route that disappears, which a same-surface computed-style diff catches
  only incidentally. **Off by default (no map carries inventory ⇒ the CLI is
  byte-for-byte unchanged); the certification diff itself is untouched.** The
  programmatic entry point `auditRunInventory(baseMaps, headMaps, allowRemoved)`
  stays available for custom gates. See `docs/inventory-guard.md`.

## [3.6.0] - 2026-07-03

### Changed

- Crawl candidate collection collapses inherited-cursor subtrees to their
  OUTERMOST clickable. `cursor` is an inherited CSS property, so a clickable card
  makes every descendant compute `cursor: pointer`; each became its own candidate
  even though clicking any of them just bubbles to the card's handler (the same
  surface). Each redundant candidate paid a drive + verified reset — the dominant
  cost of a large crawl. Measured on a 241-class design: base candidates 557 → 22,
  whole coverage crawl ~40min → ~6min (240/241, unchanged). Semantic controls
  nested in a clickable container are still kept.
- `--until-covered` reaches deep coverage: it now terminates on the queue
  draining (or full coverage), not a fixed "N surfaces without a new class"
  plateau — a plateau cut the crawl off before a productive deep state (an
  automation whose expandable run row is its last candidate) was ever swept.
  Coverage mode also (a) prunes the queue to surfaces that add new render
  vocabulary — a structural repeat like the ninth agent's identical dossier is
  captured once but not re-drilled — and (b) uses the breadth-first queue rather
  than the depth-first in-place descent, so distinct components are reached fast
  and each drilled once via now-reliable resets. Measured on a 241-class design:
  240/241 (the one gap a post-decision state reachable only with a setup step),
  where a plateau-stopped crawl left the deep automation run-detail unmapped.

### Fixed

- Reset-replay to depth >= 2 no longer fails: the crawler's structural
  fingerprint counted StyleProof's OWN injected hover-sink `<div>` (added during
  a capture, so present when a state is captured in place but absent on a fresh
  reset+replay). Every such reset failed its fingerprint verification, so any
  surface reachable ONLY by re-driving from a deep state — a pairwise mode
  combination like a tab's edit view — was silently lost. The fingerprint now
  excludes the sink (and framework route-announcers). Measured: depth-2..5
  resets went from all-fail to all-pass.

### Fixed

- Report tables never show an equal-looking Before/After pair for a real diff.
  A colour embedded in a compound value (gradient, shadow) no longer stands in
  for the whole value — `toHex` only converts values that ARE a colour — and
  long value pairs (gradients, data URIs) are excerpted around the differing
  substring with a little shared context on each side.
- Report values render verbatim: display rounding of decimals is gone (alpha
  `0.18` was shown as `0.2`, and a real `0.18 → 0.2` change could be dropped
  as a no-op after rounding).

### Changed

- Crawl reset settle no longer waits on `networkidle`: it polls DOM-growth to
  detect the mounted app (unchanged) and then waits for `document.fonts.ready`
  specifically (fonts are part of the computed style the diff compares, so they
  must be loaded — but that is the deterministic signal, cache-warm on repeat
  loads). networkidle waited a 500ms idle window ON TOP of a cross-origin font
  sheet that lingered ~1s per load with no bearing on readiness; since every
  state reset re-navigates, that dominated crawl time. Measured: settle 911ms →
  105ms per reset (~8.7x), whole-crawl surface rate ~5/min → ~17/min.

- Crawl is now breadth-first (was depth-first): every shallow surface — nav
  tabs, opened panels, the tabs inside a dossier — is exhausted before drilling
  deeper. Depth-first starved breadth: one append-generator branch drilled past
  depth 20 while sibling tabs sat unvisited, so real surfaces (an OAuth card, a
  skills grid, a markdown editor) went uncaptured — measured live as 48 defined
  classes never rendered across ~12 surfaces. Dedup is set-based, so order
  changes only WHICH surface is found first, never the final set.
- `maxDepth` default 1000 -> 16: exhaustive for real UI (nothing human-navigable
  is 16 clicks from load) while terminating append-generator chains, whose every
  appended node is a fresh tag-path identity. The coverage verifier still names
  any class left unrendered, so a too-low cap fails loudly rather than lying.

- The never-click guard now also covers state-mutating verbs (rotate,
  provision, seal, regenerate, renew): mapping must not mutate, and a mutating
  control that persists after its click re-labels its surroundings with fresh
  data on every press — an unbounded mutation farm a crawl must not walk.
  Observed live: credential-rotation cells minted new identities per press,
  inflating a crawl past 470 surfaces at depth 23. Their render states are
  seed-data territory (and anything unreached is named by the verifier).
- Freshly-opened surfaces are swept IN PLACE (forward-drive), not only queued
  for a later reset+replay. Reaching a surface by a forward click is reliable;
  re-reaching it by reset is slow (a reset per candidate) and, at depth, starved
  — a dossier's many filter combinations flood the queue and bury the deep
  sweep, so an expanded run row inside an expanded job was captured 0 times
  despite being reachable (now 29). The descent drives only fresh controls new
  to the surface (excludes parent-present mode-switchers), so pairwise mode
  coverage is unchanged and the lattice stays pairwise.

### Added

- `--until-covered`: stop the crawl as soon as every class the page's
  stylesheets define has rendered (full coverage) or coverage stops improving
  (no new class for a plateau of surfaces). Turns an exhaustive crawl into a
  fast coverage check that stops once it has SEEN everything, instead of
  enumerating every combinatorial surface that adds no new vocabulary. Opt-in;
  exhaustive remains the default.

## [3.5.0] - 2026-07-02

### Added

- Parallel crawl: `--workers <n>` (default 4) sweeps queued states concurrently,
  each worker on its own browser context. The surface set is identical to a
  serial crawl — dedup sets are shared, and a state's children only join the
  queue when its sweep completes, so family retry never reads a half-built
  changer registry. Only dup-key suffix attribution can vary with timing; pass
  `--workers 1` for byte-stable keys. Exhaustive runs drop from hours to
  minutes on lattice-heavy designs.

## [3.4.0] - 2026-07-02

### Fixed

- Consuming actions (controls that disappear when used — resolve/approve/dismiss
  rows) no longer spawn a combinatorial decision lattice. Their result-states are
  captured and swept RETRY-ONLY: the parent's persistent mode-switchers still
  apply (a resolved list's tab view stays reachable), but no fresh candidates are
  collected there — removed rows shift sibling nth-of-type selectors, which made
  the same logical controls look "fresh" in every decided subset and could stall
  an exhaustive crawl for hours adding zero coverage. Found live, on a
  decision-heavy page whose crawl went 449 surfaces / 6 new classes before the
  rule; with it, the same shape converges in single digits with full coverage.

### Added

- `styleproof-capture --setup <file>`: deterministic steps (goto/fill/click/
  waitFor) run after every fresh navigation, so input-gated states — a login,
  an unlock code, seeded input — become crawlable. `${ENV_VAR}` in values is
  interpolated from the environment at load time, so credentials never live in
  the file or the maps; a failed non-optional step aborts loudly.
- Automatic data states: the crawl watches the entry page's data requests and
  additionally captures `loading` (requests stalled — the skeleton) and `error`
  (requests fulfilled with 500) out of the box. Identical-to-base renders dedup
  away; `--no-data-states` to skip.
- README: "What the crawler can and cannot reach — honestly" — the crawl
  vocabulary, what each state class is reached by, and the verifier contract
  that anything unreached is named, never silently missed.
- Automatic neutral-input fill: text/search/email/tel/url/number inputs and
  textareas are typed with a deterministic value, so input-driven states (a
  search's results, a filter's rendering) are crawled with no config.
  Credential-semantic fields (type=password, autocomplete username/
  current-password/new-password/one-time-code) are never auto-filled — that is
  `--setup` territory, the only input the tool cannot derive.
- Automatic scroll reveal: a bounded, deterministic scroll pass on every load
  mounts IntersectionObserver/lazy content before discovery, so scroll-gated
  sections are part of the mapped surface.
- The crawl now auto-detects the page's real `@media` breakpoints when no
  `--widths` are given (like the one-shot path), sweeping one width per band.
- `--setup` steps are honoured by the one-shot (non-crawl) capture too, so a
  gated page's single state is capturable directly.

### Fixed

- Automatic data states now intercept by resource type (fetch/XHR) instead of
  exact URL — apps that cache-bust their requests (`?t=...`) previously
  slipped past the stall and produced no `loading` capture.

## [3.3.0] - 2026-07-02

### Added

- New `styleproof-capture <url>` CLI: capture a single page (a deployed URL, a
  static export, or a standalone HTML mockup) so you can prove a production build
  renders identically to its design. Point it at the design and at the build,
  diff the two, and zero diff means pixel-identical — anything else is named down
  to the computed style. One shot, no spec, no config; writes the same
  `<key>@<width>.json.gz` (+ `.png`) shape any capture does, so `styleproof-diff`
  compares it against anything. Also exported programmatically as
  `captureUrlToDir` / `runCaptureUrl` / `parseCaptureUrlArgs`.
- `styleproof-capture --crawl`: map a whole interactive design from one URL with
  no spec and no selectors — EXHAUSTIVE by default, running until every
  non-destructive control has been driven once and every structurally new surface
  captured (a modal's tabs, a drawer's sub-views, a popover's panels), each under
  a derived key. The sweep works in place with lazy, fingerprint-verified resets:
  a no-op click costs nothing, only state-changing clicks pay a fresh
  navigation + replay, and children are never attributed to the wrong parent.
  Deterministic, deduped by a structural fingerprint, self-settling for async
  (React/Vue/Babel) apps, discovery pinned to one viewport width, progress
  streamed per captured surface, and destructive-looking controls are never
  clicked. `--max-depth` / `--max-actions` / `--max-states` exist only as
  throttles. Exported programmatically as `crawlAndCapture`.
- Crawl coverage verifier: after `--crawl`, every class the page's own
  stylesheets define (parsed CSSOM) is checked against the classes rendered
  across all captured surfaces, and the never-seen residue is printed — dead
  CSS, or a state the crawl could not reach. `--require-full-coverage` makes
  any residue exit 4, so "the design is fully covered, nothing missing" is a
  machine-checked property. On `CrawlReport.coverage` programmatically.

### Fixed

- GitHub Action reports now publish every generated crop PNG, including zoom
  crops, so committed `report.md` files do not point at missing images.

## [3.2.0] - 2026-06-30

### Added

- Added optional `styleproof-map --crawl-base-url ... --crawl-route ...` pre-map
  variant crawling, so automation can refresh the generated variant manifest
  immediately before map capture.

### Changed

- `styleproof-init` now writes a dedicated `playwright.styleproof.config.ts`,
  scopes discovery to the StyleProof spec, detects Vite/Next production preview
  commands, and respects pnpm/Corepack pins in generated commands.
- Map upload dirty-tree detection now ignores Next's generated `next-env.d.ts`
  shim, while normal source edits still block upload.

## [3.1.5] - 2026-06-29

### Added

- Added `harvestStyleVariants` and the `styleproof-variants` CLI to discover
  one-step UI state variants from a running app. The crawler tries semantic
  controls, keeps only actions that change computed styles, dedupes equivalent
  outcomes, and reports live-state candidates that need fixtures or opt-outs.
- **Captured maps now include semantic overlay proof metadata.** Visible dialog,
  menu, listbox, modal, popover, tooltip, and toast roots that are present in the
  captured DOM are recorded under `overlays`, filtered to paths that are actually
  in the computed-style map. Downstream suites can now assert that a popup map
  captured `role="dialog"`, `aria-modal`, `role="menu"`, `role="listbox"`, or
  hot-toast text instead of only asserting that a popup file exists.
- **Component inventory coverage is now available through
  `discoverComponentFiles`.** It scans explicit component roots across common
  framework file types and returns stable `component-*` keys, so teams can wire a
  Storybook/Ladle/custom catalog into `expected` and fail CI when a component file
  has no rendered StyleProof surface or reviewed exclusion. `componentCatalogSurfaces`
  turns the same inventory into catalog URL capture surfaces so the surface list
  and expected list cannot drift apart.

### Changed

- **`styleproof-init` now points modal, popover, menu, tab, and form-error
  captures at `variants`.** The generated generic spec includes commented
  `dialog-open` and `popover-open` examples under the base surface, so app-owned
  UI states compare state-to-state instead of becoming orphan root surfaces.
- **The coverage guard now checks expanded variant keys.** Projects can put
  required states such as `dashboard-user-menu-open`, `dashboard-toast-visible`,
  or component catalog keys in `expected`; StyleProof fails unless those exact
  surfaces are captured or explicitly excluded.
- **Non-live variants now keep the base capture.** Dialog, menu, popover, toast,
  and overlay captures augment the owning surface instead of replacing its normal
  page capture. `liveStates` continue to model explicit pinned live states.
- **Automatic popup capture now treats modal attributes, dropdown roles, and
  toast roots as default overlay candidates.** The default selector includes
  `[aria-modal="true"]`, `role="menu"`, `role="listbox"`, hot-toast/Sonner-style
  toast markers, and status/alert toast roots. Popup matching also compares a
  semantic/text signature, so a reused mount or toast host can still be captured
  when its visible state changes.

### Fixed

- Computed-style diffs now ignore sub-pixel `transform-origin` and
  `perspective-origin` jitter while still reporting meaningful origin changes.

## [3.1.4] - 2026-06-29

### Changed

- New surfaces now require approval in review-gate mode. A new-surface-only diff
  still exits `3`, but the Action marks `changed=true`, posts the report, and
  holds the `StyleProof` status red until the reviewer approves it. Certify mode
  was already strict because it fails on any report.

### Fixed

- **Popup capture no longer collapses distinct triggers that reuse the same
  overlay mount.** Each visible trigger slot that opens a persistent overlay now
  gets its own `<surface>-popup-XX` map, so separate modals or menus rendered at
  the same DOM path are captured instead of being deduped away.

## [3.1.3] - 2026-06-29

### Added

- **Optional automatic popup capture.** `defineStyleMapCapture` and
  `defineCrawlCapture` now accept `popups: true` or `{ max, triggers, overlays,
timeoutMs }`. When enabled, StyleProof clicks visible safe triggers after each
  base surface capture and saves persistent dialogs, popovers, menus, listboxes,
  tooltips, and open data-state overlays as `<surface>-popup-XX` captures with
  popup labels in reports.
- **Local-first reusable map bundles are now the default v3 flow.** `styleproof-map`
  writes `.styleproof/maps/current`, records a `styleproof-manifest.json` with the
  commit SHA and capture compatibility key, and uploads the bundle to a dedicated
  `styleproof-maps` branch when the working tree was clean and a git remote is
  available. The upload happens from the explicit `styleproof-map` command, not
  from a git hook, so generated maps no longer enter PR branch history.
- **The report now surfaces tiny changes by default.** Every changed region shows
  the clean before/after crop **and** a highlighted twin (magenta boxes marking each
  change) without expanding anything, and names the changed element next to the image
  (e.g. `changed: span.caret`). When the changed element's footprint is small
  (≤ `zoomBelow`, default 64px) a magnified zoom crop is added so a sub-pixel change
  (e.g. a 2px caret bump) is obvious at a glance instead of hiding in a collapsed
  section. New `zoomBelow` report option tunes or disables it. ([#97](https://github.com/BenSheridanEdwards/StyleProof/issues/97))

### Changed

- **`styleproof-init` no longer generates or activates a pre-push hook.** It now
  scaffolds `.gitignore` cache entries and a cache-first PR workflow that restores
  base/head maps from `styleproof-maps`, runs the full StyleProof report action
  when both bundles are present, and recaptures both sides in CI only on cache miss
  or incompatible cache.
- **`styleproof-diff` and `styleproof-report` now default to cached maps by commit
  SHA.** No-arg and single base argument usage restores base/head bundles from the map
  store, while explicit `<beforeDir> <afterDir>` usage remains for CI fallback
  captures and custom comparisons. The old committed-map `--base-ref`/`--maps-dir`
  mode is removed from v3 so generated maps no longer have any supported path into
  PR branch history.

### Fixed

- `styleproof-diff` and report generation now ignore `styleproof-manifest.json`
  when discovering surface map files, so manifest-backed bundles do not get parsed
  as captures.

## [3.1.2] - 2026-06-28

### Added

- Documented the sound way to skip StyleProof work: skip the **entire** CI
  workflow for docs-only / non-rendered paths with native path filters, but do
  not skip individual surfaces based on changed-file guesses.

### Fixed

- **Live-region detection now respects the surface's `ignore` list.** A region
  the caller ignored was still scanned for `aria-live`/`role` and surfaced (and
  persisted into the committed map) as a live-state candidate, unlike every other
  capture pass which honours the merged `ignore`. Ignored regions are now excluded
  from `liveCandidates` too.
- **The scaffolded CI workflow no longer blocks PRs that only add new surfaces.**
  `styleproof init` generated a workflow that failed on any non-zero diff exit
  code, so a new-surface-only diff (exit `3`) held the check red and the PR
  receipt claimed "Visual changes detected" — contradicting the documented
  contract that new surfaces never block. The gate now fails only on reviewable
  diffs (exit `1`) and errors (exit `2`), matching `action.yml`, and the receipt
  reports new surfaces explicitly.
- **A truncated forced-state layer is no longer silently certified as
  identical.** When a surface had more interactive elements than
  `maxInteractive`, capture truncated the `:hover/:focus/:active` layer but left
  `statesSkipped` unset, so the uncaptured states read as "identical" against a
  fully-captured side — the exact false-certification the flag exists to prevent.
  Truncation now sets `statesSkipped`, and the diff reports the layer as "not
  fully captured" on the affected side.
- **Release workflow no longer passes an empty `body_path` to the GitHub Release
  step.** Previously a release whose CHANGELOG version section was absent (e.g. a
  hotfix tag with no entry) passed `body_path: ''`, which `softprops/action-gh-release`
  treats as a file to read and fails with ENOENT instead of auto-generating notes.
  The step is now split into two mutually-exclusive steps: one with
  `body_path: notes.md`, one with `generate_release_notes: true`.

## [3.1.1] - 2026-06-27

### Changed

- **Release workflow now verifies npm publication before tagging.** A release
  fails before creating tags or GitHub Releases if `NPM_TOKEN` is missing, and
  it verifies `styleproof@<version>` on npm after publishing or detecting an
  already-published version.
- **Generated pre-push hooks now restore no-op map churn before committing.** The
  hook captures through `styleproof-map`, runs a semantic diff against `HEAD`, and
  restores `stylemaps/` when the refreshed map is identical. When the map really
  changes, the hook prints the diff plus a concrete live-state/replay hint before
  creating the map commit.

### Fixed

- **Real cursor hover no longer contaminates the resting style map.** Capture now
  parks the mouse over an ignored 1px hover sink before reading, matching the
  existing focus blur behavior. The canonical resting map stays unhovered while
  the forced `:hover` layer still records the hover delta.
- **`styleproof-map` now writes lean committed maps by default.** Recorded HAR
  files are removed after successful capture so private API responses are not
  accidentally committed by the default pre-push flow. Use `--keep-har` or
  `STYLEPROOF_KEEP_HAR=1` for explicit record/replay workflows.
- **Generated pre-push hooks now clean untracked no-op artifacts.** When the
  refreshed map is semantically identical to `HEAD`, the hook restores tracked
  `stylemaps/` files and removes untracked files under `stylemaps/current`, so a
  clean push leaves no generated capture debris behind.

## [3.1.0] - 2026-06-27

### Changed

- **`styleproof-init` now follows the repo's package manager.** Generated
  Playwright configs, pre-push hooks, and browser-less CI workflows detect
  `bun.lock`/`bun.lockb`, `pnpm-lock.yaml`, `yarn.lock`, or `package-lock.json`
  and scaffold matching build, install, `styleproof-map`, and `styleproof-diff`
  commands instead of assuming npm everywhere.
- **The committed-map flow is now a three-command CLI path.** Run
  `styleproof-init`, `styleproof-map`, then `styleproof-diff`. `styleproof-map`
  captures the current branch into `stylemaps/current`, while `styleproof-diff`
  now defaults to that map directory and infers the base ref from GitHub Actions,
  `branch.<name>.gh-merge-base`, `origin/main`, `origin/master`, `main`, or
  `master` (or accepts `styleproof-diff main` / `--base-ref main`). The zero-diff
  success line says `0 changed surfaces across N captured surface(s)` instead of
  the confusing `N surfaces identical` / `0 surfaces identical` wording, and the
  `--json` payload includes `compared` so consumers can show the same count.
- **`styleproof-report` now mirrors the diff CLI defaults.** Run
  `styleproof-report` with no args to generate the side-by-side report from
  `stylemaps/current` against the inferred base branch, or pass
  `styleproof-report main` / `--base-ref main` to pin the base while keeping the
  committed-map directory default.
- **No-arg diff/report now understand stacked PRs locally.** After
  `GITHUB_BASE_REF` and explicit `branch.<name>.gh-merge-base` config, the shared
  base-ref inference asks `gh pr view` for the current PR base before falling back
  to `main`/`master`, so stacked branches compare against their real review base
  out of the box.

### Fixed

- **CLI errors now lead with the recovery step.** Missing specs, unknown flags,
  absent working maps, and missing committed base maps now print a concrete
  `Next:` line such as `run styleproof-map`, pass `--maps-dir <dir>`, or commit
  captures on the base branch.
- **`styleproof-map` now runs generated capture tests correctly.** The CLI no
  longer passes the spec path as a Playwright file filter, because StyleProof's
  generated tests are registered through the package runner. It now targets the
  capture suite with Playwright's grep path, matching the public
  `styleproof-init` → `styleproof-map` → `styleproof-diff` flow.
- **Clean StyleProof PR runs now leave a visible receipt.** The Action creates or
  updates its PR comment with `No visual changes detected.` even when there is no
  existing report comment yet, and `styleproof-init` scaffolds the same
  no-change PR comment for the browser-less committed-map workflow.
- **Layout-equivalent auto-margin drift no longer creates phantom diffs.** Some
  browser/forced-state combinations can report horizontal `margin-left` /
  `margin-right` / logical margin equivalents differently even when the captured
  document-space rectangle is unchanged. StyleProof now drops only those
  margin-longhand differences when the element's rect is identical on both sides,
  including inside forced `:hover`/`:focus`/`:active` deltas. If the rect moves,
  the margin change still reports.

## [3.0.2] - 2026-06-27

### Fixed

- **The composite Action now builds its checked-out source before running local
  bins.** Because `dist/` is intentionally gitignored, the v3 Action ref could
  install runtime dependencies and then fail when `bin/styleproof-report.mjs`
  imported `../dist/report.js`. The Action runtime now installs the checkout's dev
  toolchain with scripts disabled, runs `npm run build`, and executes the checked-out
  entrypoints from that built source.

## [3.0.1] - 2026-06-27

### Added

- **First-class live states plus generic variants.** `Surface` now accepts
  `liveStates`, each captured as `<surface>-<state>` with optional `setup`, `go`,
  `widths`, `height`, and `ignore` overrides. This lets a spec certify both
  `loading` and `loaded` (or `empty` / `error`) on the base branch and feature
  branch, then compare matching states directly instead of relying on one moving
  live page state. Reports label those captures as live states. Generic `variants`
  remain available for non-live states such as nav-open or modal-open. `defineCrawlCapture`
  accepts both and applies them to every discovered link surface.
- **Semantic live-state candidates are auto-detected.** Captures now record
  diagnostic metadata for `[aria-live]`, implicit live-region roles such as
  `role=status` / `role=alert`, and `aria-busy=true`. Stable candidates are still
  captured and compared by default; only regions that actually keep changing are
  excluded as volatile.

### Changed

- **Self-check diagnostics now call out volatile root layout drift.** When a
  capture contains volatile regions and the repeated self-check differs on
  `html`/`body` layout properties, the error explains that ignored/live content can
  still move document flow, includes any auto-detected live-state candidates, and
  points users to deterministic `liveStates`.
- **Release proof now matches CI before publishing.** The release workflow and
  `prepublishOnly` gate now include format checking plus browser e2e coverage before
  npm publication, so a version cannot publish ahead of the full package proof gate.

### Fixed

- **The composite Action now executes the checked-out Action version.** Report jobs
  install StyleProof's runtime dependencies under `GITHUB_ACTION_PATH` and invoke the
  local `bin/styleproof-*` entrypoints, so `uses: BenSheridanEdwards/StyleProof@v3`
  cannot drift to a consumer workspace install or npm's latest package.

## [3.0.0] - 2026-06-27

**Milestone: the committed-map gate is how StyleProof works now.** Capture runs
**pre-push** (parallel, with auto-detected `@media` breakpoints), the lean computed-
style map is committed and **pushed in a single `git push`**, and CI is a
**browser-less diff** of two precomputed maps — measured ~5400× cheaper on the
compare step, and it skips build + serve entirely. `styleproof-init` scaffolds **and
activates** the whole gate in one command. Coverage stays **full and sound**: every
surface is captured (parallelised) and what changed is determined by _measuring_ the
map, never by guessing which pages a code change touched. **No breaking API changes**
— existing specs and the classic capture-both-in-CI flow keep working unchanged; the
major marks the new default paradigm.

### Changed

- **`styleproof-init` now activates the pre-push hook in the safe scope**. A
  single-worktree repository uses local config; repositories with linked
  worktrees use worktree-scoped config only when `extensions.worktreeConfig` is
  already enabled. Ambiguous or repository-owned hook state remains inactive
  with an explicit remediation. Automatic ownership requires exact generated
  bytes, while `styleproof-init --hook` is the explicit adoption path.

## [2.5.0] - 2026-06-26

### Changed

- **`styleproof-init` scaffolds parallel surface capture (`fullyParallel: true`).**
  StyleProof emits one test per surface × width, each an isolated page writing a
  uniquely-keyed file — independent and safe to run concurrently. Without
  `fullyParallel`, all surfaces sit in one spec file and capture **serially**; with it
  they fan out across workers. Measured: 6 surfaces went from 12.3 s (1 worker) to
  4.9 s (4 workers) — **~2.5× faster**, byte-identical output. Profiling confirmed the
  single-capture path is correctness-bound (the settle is a deterministic wait; forced
  states must be isolated per element), so parallelism across surfaces — not
  micro-optimising one capture — is the real lever.

### Added

- **Dogfood: StyleProof certifies its own demo page in CI.** A new
  `example/demo/index.html` plus `test/dogfood.e2e.spec.ts` run the full
  capture → detect → diff pipeline on a real multi-element page every CI run:
  auto-detection finds the demo's `@media` breakpoints, two captures certify
  identical (determinism), and a planted restyle is caught. `test:e2e` now runs the
  whole `*.e2e.spec.ts` suite. (Repo-only; `example/` isn't in the published package.)

- **`npm run bench` — measures the committed-map gate's CI speedup.** A reproducible
  benchmark of one in-browser capture vs one precomputed-map diff, projected to a
  sample app. On the dev fixture: capture ≈ 1 s/surface-width, diff ≈ 0.4 ms — so the
  per-PR compare step is ~1000s× cheaper, before counting the build + serve the
  committed-map CI also skips. (Internal tooling; not shipped in the package.)
- **The Action and `styleproof-report` support `--base-ref`.** The committed-map gate
  now gets the full review experience, not just a bare diff: pass `base-ref` to the
  Action (e.g. the PR base branch) and point `fresh-dir` at your committed maps — it
  reads the base from git and produces the same before/after report + approval gate,
  with no recapture. `styleproof-report --base-ref <gitref> <mapsDir>` does the same
  on the CLI. The git-materialisation is now a shared `materializeRef` (in `gitref`)
  used by both `styleproof-diff` and `styleproof-report`. `baseline-dir` is no longer
  required when `base-ref` is set.

## [2.4.0] - 2026-06-26

### Added

- **Automatic breakpoint detection — `Surface.widths` is now optional.** Omit it and
  StyleProof reads the app's real viewport breakpoints from the loaded CSSOM at
  capture time and sweeps one width per `@media` band — no config, no guessing.
  Because it reads the browser's parsed stylesheets (not your source), it's
  framework-agnostic: Tailwind, CSS Modules, styled-components, Sass and vanilla all
  resolve to the same `@media` rules. It is authoritative **or it fails**: an
  unreadable cross-origin stylesheet throws (so a band is never silently missed)
  rather than guessing. `min/max-width` and range syntax (`width >= …`) are handled,
  `em`/`rem` resolved against the root font size; container/print/height queries are
  correctly ignored. Set `widths` explicitly to pin the sweep or to cover a JS-only
  (`matchMedia`) breakpoint that has no CSS rule. New exports: `detectViewportWidths`,
  `mediaTextWidthBoundaries`, `widthsFromBoundaries`. **`styleproof-init` now scaffolds
  surfaces with no `widths`**, so a fresh project gets zero-config breakpoint detection
  by default.
- **Out-of-the-box committed-map gate — capture pre-push, CI just diffs.**
  `styleproof-init` now scaffolds the whole flow as the default: a **pre-push hook**
  (`.githooks/pre-push`) captures this branch's computed-style map against a
  production build, commits it as a lean `.json.gz` under `stylemaps/`, and **pushes
  it with your branch — one `git push`, never two** (the hook pushes the map commit
  itself, because git would otherwise send only the pre-hook commit); and a
  **browser-less CI workflow** that just diffs the committed map against the base. So
  `main` always carries a base map and every PR is a fast comparison of precomputed
  maps, never a recapture. (Capture belongs pre-push because it needs the app built +
  served; the same-environment requirement is self-enforced by the self-check.)
- **`styleproof-diff --base-ref <gitref>` — diff against a committed base in git.**
  `styleproof-diff --base-ref main <mapsDir>` materialises the captures committed at
  `<mapsDir>` as of `main` and diffs them against your working `<mapsDir>` — the CI
  half of the gate above. Reads the base purely through git (`ls-tree`/`show`, no
  `tar`/deps; binary `.json.gz` preserved), into a temp dir cleaned up after.
- **`STYLEPROOF_BASEDIR` / `STYLEPROOF_SCREENSHOTS` env knobs** (same wiring style as
  `STYLEPROOF_REPLAY_*`): redirect capture into a committed dir and drop screenshots
  for lean, commit-friendly maps — without editing the spec. This is what lets the
  pre-push hook capture committed maps from the stock generated spec.

## [2.3.1] - 2026-06-23

### Fixed

- **Animation freeze is now deterministic for content that mounts during the
  settle.** Motion longhands (declared `animation`/`transition`) were read _before_
  the settle, so an element that mounts while the page settles — a status glyph
  gated on a snapshot fetch — missed that read: its declared `animation-duration`
  was folded back on a run where it mounted early but left frozen to `0s` on a run
  where it mounted late, surfacing as a self-check `animation-duration: 0s ↔ 1.6s`
  non-deterministic failure. Motion is now read on the settled DOM (the freeze is
  lifted only for that read), so a late-mounted animated element is captured
  identically every run.

## [2.3.0] - 2026-06-23

### Added

- **`defineCrawlCapture` — discover surfaces by crawling rendered links.**
  `discoverNextRoutes` reads the filesystem, so it only sees one surface per
  `app/**` page — blind to a single-route SPA whose views are query params
  (`/?tab=overview`) or client-routed, which exist only in the rendered nav as its
  links. `defineCrawlCapture({ from, match, widths, dir })` loads a root URL, reads
  its same-origin `<a href>`s (filtered by `match`), and captures each as a surface
  keyed from its URL (`/?tab=overview` → `overview`; override with `key`). The
  surface set _is_ the nav, so there's no hand-maintained `surfaces` list to drift
  out of sync. The app just has to render its nav as real links — a button-only nav
  exposes nothing to crawl. Replay, self-check and clock-freeze behave exactly as
  for explicit surfaces. Also exported: `selectCrawlLinks` / `defaultLinkKey` (the
  pure link-selection helpers) and the `CrawlOptions` / `CrawlLink` / `LinkMatch`
  types.

## [2.2.0] - 2026-06-23

### Added

- **Newly-added elements now report their full resting computed style**, not just
  interaction-state deltas. Previously an added element surfaced only its
  `:hover`/`:focus` changes (the diff short-circuited added elements before the
  style loop); its background, padding, font, radius, etc. were captured but never
  shown. The diff now emits the new element's full style as `(unset) → value`
  findings and the report renders them value-only (no bogus "Before" column), in
  both the PR report and the `styleproof-diff` CLI. The element already gated via
  its `added` finding, so this enriches detail without changing what gates.
- **`captureComponent` (opt-in, default off): surface the React component + props**
  behind each element. With it on, capture reads the React fiber in-page
  (`__reactFiber$*`/`__reactProps$*` on React 17+, `__reactInternalInstance$*` on
  ≤16) to record the component display name and a sanitized subset of its props
  (primitives only; `children`/handlers/objects dropped) on `ElementEntry.component`.
  The report names it — `React component: Button (variant=primary, size=sm)` —
  instead of a bare `<button>`. **Advisory only**, exactly like the content layer:
  never fed to the certification diff or its blocking counts, so captures stay
  deterministic. Names are mangled in minified prod builds, so it's most useful
  against dev/non-minified output; a no-op on non-React pages.

## [2.1.0] - 2026-06-23

### Added

- **Coverage guard (`expected` / `exclude`).** `defineStyleMapCapture` now accepts
  `expected` — the app's route/view universe — and emits a guard test that fails
  when a route has no captured surface and isn't in `exclude`. It runs in the
  normal test suite (no `STYLEMAP_DIR`, no browser — a static check), closing the
  one hole captures can't catch on their own: a new page nobody added to
  `surfaces` is invisible to the diff (no base capture, no head capture), so the
  gate goes green having never looked at it. `exclude` is a `key → reason` ledger
  of deliberate opt-outs; a key absent from `expected` (a renamed/removed route)
  fails the guard too, so the ledger can't rot. Omit `expected` and behaviour is
  unchanged. The pure `coverageGaps(captured, expected, exclude)` helper is also
  exported. Closes the class of regression where a brand-new view's styles ship
  uncaptured because the surface list silently drifted from the app's routes.
- **Coverage guard works out of the box for Next.js.** New `discoverNextRoutes()`
  reads the App Router (`app/`) and Pages Router (`pages/`) at run time and returns
  `{ key, path, dynamic }[]` (route groups/slots stripped, `[param]` flagged). `styleproof-init`
  now detects a Next.js app and scaffolds a spec that wires both the surfaces and
  `expected` to it — so a fresh install is protected without hand-wiring, and a page
  added later is covered automatically. Non-Next projects get the previous starter
  surface plus a commented guard block to point at their own route registry.
- **Network-aware settle (default on).** The settle now holds while the page's own
  data requests are in flight — excluding long-lived `EventSource`/WebSocket streams
  (handled by the live-region pass) — instead of only waiting for the computed-style
  map to go quiet. So late-fetched content is captured **loaded, not mid-load**, and
  the settle can't false-settle on a loading state before a slow backend responds —
  the phantom-diff / self-check flake that a fixed wait produces under CI load. New
  exported `trackInflightRequests(page)` arms the tracker; `defineStyleMapCapture`
  arms it before each `go()` automatically.
  Opt out with `stabilize.waitForRequests: false`.
- **`styleproof-init` scaffolds a production-build web server.** The generated
  `playwright.config.ts` now includes a `webServer` that runs
  `npm run build && npm run start` (reusing a server already up), so a fresh project
  captures against a production build by default instead of a `next dev`-style server
  whose JIT timing variance is the top source of capture flakes.

### Changed

- **`selfCheck` defaults on while recording, off on replay.** The determinism guard
  (capture twice, fail on drift) was opt-in (`STYLEPROOF_SELFCHECK=1`), so by default
  nondeterminism shipped silently as a phantom diff. It now defaults **on when
  recording** (no `replayFrom`), where live nondeterminism surfaces, and **off on
  replay**, which is deterministic by construction — so a fresh
  `defineStyleMapCapture({ surfaces })` auto-detects and names nondeterminism with no
  2× cost on the replay run. `STYLEPROOF_SELFCHECK=1` still forces it on for both;
  `selfCheck: false` opts out.
- **`styleproof-init` scaffolds a minimal `settle()`.** Now that the engine's
  network-aware settle waits out in-flight data and fonts, freezes animations, and
  blurs focus, the generated helper drops the hand-rolled `document.fonts.ready`,
  animation-freeze, fixed `waitForTimeout`, and `networkidle` wait (the last an
  active trap — it never fires against an SSE stream). It keeps only what the engine
  can't know about — scroll-reveal — and `go()` is a plain `page.goto(...)`.

## [2.0.0] - 2026-06-22

### Changed

- **Single approval box is the only review-gate UI.** The report comment carries
  one **Approve all changes** checkbox — one tick signs off every change. The
  per-change boxes (and the `approve-all` input that opted into the single box) are
  gone. **Breaking:** a review-gate consumer on the old per-change
  `styleproof-approve` workflow must replace it with the updated
  `example/styleproof-approve.yml` — the old one counts `Approve this change` boxes
  that no longer exist, so it would never turn the status green.
- **Lean PR comment; the committed report is the complete source of truth.** The
  comment is now a summary + the approval box + a link to the side-by-side report.
  Before/after crops and per-element property tables live only in the report, so
  the comment and report can't drift and the comment renders identically on public
  and private repos. **Breaking:** the `inline-images` input is removed (the comment
  no longer embeds images).

### Added

- **Approver attribution.** When a reviewer ticks **Approve all changes**, the
  comment shows _approved by @them_ inline and the commit-status description reads
  `Approved by @them`. The status is the source of truth, so a later report re-run
  (e.g. to clear a blocking check) reconstructs the attribution instead of losing it.
- **`styleproof.config.json` policy file + `blocking`.** An optional repo-root file
  for gate _policy_, separate from the Action's workflow-_plumbing_ inputs.
  `"blocking": true` makes review-gate mode also **fail the job** on unapproved
  visual changes, so the check is red even without a branch-protection rule
  requiring the status — the blocking option for free private repos. Asynchronous by
  design: tick **Approve all changes**, then re-run the job; the re-run reads the
  sign-off from the commit status and passes instead of clobbering it.

## [1.10.0] - 2026-06-22

### Added

- **`approve-all` input.** In review-gate mode, render a single **Approve all
  changes** checkbox at the top of the report instead of one box per change, so a
  reviewer signs off every change with one tick. Off by default (per-change boxes
  are unchanged); the `styleproof-approve` workflow accepts either shape.
- **Fork and Dependabot support.** The Action now resolves the PR number and head
  SHA in an event-aware way, so it can be driven from a `workflow_run` as well as
  from `pull_request`. New example workflows `example/styleproof-capture.yml`
  (read-only `pull_request` capture + artifact upload) and
  `example/styleproof-report.yml` (`workflow_run` report under a write token, never
  running the PR's code) let fork and Dependabot PRs gate without handing a write
  token to untrusted code — the secure alternative to `pull_request_target`. PR
  identity is taken only from the trusted `workflow_run` event (`head_sha`, the
  event's `pull_requests`, and a commit→PR lookup against that same head SHA for
  forks) — never from the capture artifact — so an untrusted PR cannot redirect the
  privileged comment or status at a victim PR or commit.

### Fixed

- **Real focus no longer makes `:focus` capture nondeterministic.** Capture froze
  motion (`FREEZE_CSS`) and the clock but never neutralised real DOM focus, so
  whatever element happened to hold focus at capture time (autofocus, late
  hydration, a stray prior action) contaminated the capture across runs: it baked
  a focus ring into the resting `elements` map, and it cancelled the forced-state
  `:focus` delta — forcing `:focus` on an already-focused element changes nothing,
  so the ring showed up as a delta on some runs but not others, surfacing as a
  self-check `outline-color: … → (state does not change it)` failure on a no-op
  PR. `captureStyleMap` now blurs the active element before any read, mirroring
  the motion freeze; `:hover`/`:focus`/`:active` are still certified
  deterministically via CDP `forcePseudoState`.
- **SSE streams no longer read as phantom diffs under replay.** A long-lived
  stream can't round-trip through a HAR, so `routeFromHAR`'s url glob (default
  `**/api/**`) would intercept an app's `EventSource` endpoint and, on the replay
  run, abort it — dropping the app to its no-stream fallback (a different but
  _stable_ render that settle/volatile can't catch). That surfaced as a
  computed-style change on every diff even when no CSS changed. Capture now lets
  `Accept: text/event-stream` requests bypass record/replay and reach the live
  server on both runs, so both sides see the same streamed state. Stream-pushed
  data must be deterministic at capture time (fixtures/frozen clock), as the
  README already requires of live regions.
- The README CI recipe pointed `baseline-dir` / `fresh-dir` at the bare `base` /
  `head` labels, but captures land under `baseDir` (`__stylemaps__/base`,
  `__stylemaps__/head`), so `styleproof-diff` failed with `no capture at base`.
  The recipe now uses the full `__stylemaps__/<label>` paths.

## [1.9.4]

### Changed

- Repository URLs now use the canonical `BenSheridanEdwards/StyleProof` casing
  everywhere — README badges, Action references, and doc links, plus the CHANGELOG
  compare links, CONTRIBUTING, SECURITY, `action.yml`, and the release workflow.
  (npm package-name URLs stay lowercase, as npm requires.)

## [1.9.3]

### Changed

- Canonical `StyleProof`-cased GitHub URLs in `package.json` (`homepage`,
  `repository`, `bugs`).

### Fixed

- The README demo image now uses an absolute `raw.githubusercontent.com` URL so it
  renders on the npm package page — relative paths don't resolve there, so the image
  showed broken on npmjs.com.

## [1.9.1]

### Fixed

- **Framework / non-visual DOM noise no longer registers as a change.** Capture now skips a built-in default set of selectors — `<meta>`, `<title>`, `<link>`, `<script>`, `<style>`, `<base>`, `<noscript>`, `<template>`, and `next-route-announcer` — merged into (not replaced by) the caller's `ignore`. These are elements frameworks stream into the body and reorder (Next.js app-router injects metadata then hoists it) or inject as live regions (Next's a11y route announcer), with no visual box to diff; their churn was surfacing as phantom DOM-added/removed findings on PRs that changed no CSS. A real stylesheet change still shows up in the affected elements' computed styles, not in the `<style>` tag. _Note: this changes the captured element set slightly — re-baseline once after upgrading._

## [1.9.0]

### Added

- **Deterministic captures with no per-repo fixtures.** `defineStyleMapCapture` now records each surface's data responses on the baseline run and replays them on the comparison run, so a diff reflects code, not live-data drift — a backend blip or a flipped status chip no longer reads as a style change on a PR that touched no CSS. Set `STYLEPROOF_REPLAY_FROM=<base dir>` on the head capture; only data URLs (`**/api/**`, configurable via `replayUrl` / `STYLEPROOF_REPLAY_URL`) are intercepted, so the app's own JS/CSS still load live and the captured run runs its own code. If the backend is down during a run, both sides replay the same recording — no phantom diff.
- **Frozen clock during capture** (`freezeClock`, on by default; `clockTime` to set the instant). Pins `Date.now()` / `new Date()` so time-derived styling (relative-age classes, "stale > 1h" flags) can't drift between runs; timers keep running so settling/polling still work.
- **Capture self-check** (`STYLEPROOF_SELFCHECK=1` / `selfCheck`). Captures each surface twice and fails with a clear _"non-deterministic capture"_ error (naming the drifting element) if the two differ — so a replay gap or unseeded randomness is caught at setup time instead of surfacing as a phantom change on an unrelated PR.

## [1.8.1]

### Fixed

- The crop annotation now boxes the **innermost** changed elements (the added
  avatars, the restyled cards) instead of the container the crop anchors on —
  whose box just traced the whole frame and told you nothing. An element present
  on only one side (added/removed) is boxed only there.

## [1.8.0]

The crop now shows you where to look — without painting over the UI.

### Added

- **Annotated crop, alongside the clean one.** Each crop shows the clean
  before|after composite by default (the real UI), with an annotated twin one
  click away under a `🔍 Highlight what changed` toggle — a thin magenta outline
  around each changed element on both sides, so the eye lands on exactly what the
  bullet named. Outline only (never filled), and the clean image right there
  proves the box isn't part of the design, so the marker can be confident without
  reading as a change.

### Changed

- **Tighter, more focused crops.** Default crop padding drops from 24px to 12px
  (the change fills more of the frame), and up to 8 crop regions per surface
  (was 6) before collapsing — so distinct changes get their own focused frame
  instead of one wide merged one. Both are still tunable (`pad`, `maxCrops`).
- The action now commits the annotated crops alongside the composites.

## [1.7.2]

### Fixed

- **Responsive variants of one change no longer show as duplicate sections.** A
  grid whose `grid-template-columns/rows` computes to different pixels per width
  (`282px ×2` vs `282px 228px`) was given a different signature per width, so the
  same change rendered once per breakpoint. The signature now keys grid tracks by
  their COUNT, so responsive widths collapse into one grouped section.
- The `e.g. …` fold line no longer names the `+N more` overflow marker as if it
  were a change.

### Fixed

- A colour bullet no longer repeats a role word that matches its token name
  (`text \`text\` (#bfe9f5)` becomes `` `text` (`#bfe9f5`) ``).
- When several same-label elements fold but share no change, the line names the
  most common changes (`e.g. … _(vary)_`) instead of an uninformative
  `restyled _(details vary)_`.

## [1.7.0]

Colour changes are named by their theme token, shown as hex with a live swatch,
and the bullets stay a glance.

### Added

- **Theme-token linking.** A colour change now names the design token behind it —
  ``background `red-100` (`#fee2e2`) → `red-200` (`#fecaca`)`` — not just the raw
  value. Computed styles lose the `var(--token)` reference, so the capture now
  records the colour-valued `:root` custom properties (`StyleMap.tokens`,
  normalised to `rgb`) and the report matches a changed value back to its token by
  value, preferring the scale step (`red-200`) over an alias.
- **Hex everywhere, with swatches.** Every colour renders as `#hex` (translucent
  ones stay `rgba`), in both the bullets and the property tables, so GitHub draws
  its live colour swatch next to each value in the PR comment.
- **Click any crop to enlarge.** Each before/after composite is wrapped in a link
  to the full-resolution image, so a click opens it full size to zoom.

### Changed

- **Tighter bullets.** Each element is capped to its few most-visible changes
  (then `+N more`); low-signal props (`font-family`, `letter-spacing`, …) are kept
  out of the count; near-identical same-label elements fold to one `×N` line with
  their shared changes (`details vary` when they don't match).
- **No more `white → white`.** When two colours round to the same word, the bullet
  shows just the hex so a subtle change doesn't read as a no-op.
- **Headline drops zero counts** (`0 state-delta difference(s)` was noise), and a
  grid that becomes flex no longer prints a confusing `columns: 3 → 0` — the layout
  rule names it.

## [1.6.0]

The report tells you what to look for, in plain English, and stops being a
spot-the-difference puzzle.

### Added

- **Plain-English change bullets.** Each crop now leads with a few bullets that
  name the change the way a person would — `**columns: 2 → 3**`, `becomes a
centered flex layout`, `corners squared off (50% → 8px)`, `recoloured light
yellow → cyan` — instead of a raw list of computed-style deltas. A deterministic
  rule set over the summarised properties (no LLM, no network); the exact
  before→after tables still live in the fold for when you want them. New
  `describeChange` / `colorName` helpers in `src/describe.ts`.

### Changed

- **Before/after crops line up exactly.** Both sides are now cropped from the
  SAME page rectangle (the union of where the change sits on each side), so the
  backgrounds align and the bullet tells you where to look — no more comparing
  two differently-framed screenshots.
- **Forced-state noise is gone.** The `:hover`/`:focus`/`:active` layer was
  drowning real changes in echoes — on one PR, 3135 "state-delta differences"
  across 8 elements. Now:
  - a state delta the **base style already changed** is suppressed (a `:hover
color` that just follows a recoloured base is an echo, not a dropped variant);
  - layout/grid-track props are stripped from state deltas (a forced relayout
    isn't interaction feedback);
  - a change between two "no value" markers (`— → (gone)`) is dropped — it never
    meant anything;
  - the `outline` shorthand no longer renders `(state no longer changes it)`
    three times in a row.
- `summarizeProps` drops no-op and non-value↔non-value rows, so counts and tables
  reflect only real, reviewable changes.

## [1.5.0]

Live regions are handled automatically, so a dashboard with streaming data,
tickers, or late-loading content no longer produces a false "everything
changed" report.

### Added

- **Auto-settle before capture (`stabilize`, default on).** The capture now
  polls the (motion-frozen) page until its computed-style map has been unchanged
  for a quiet window, so content that paints _after_ `go()` resolves — an async
  fetch, an SSE/WebSocket stream backfilling a grid — is captured loaded, not
  mid-load. This is what fixes the most common false positive: base and head
  racing an async load and diffing empty-state-vs-populated. Requiring a
  _sustained_ no-change window (not a single quiet sample) is what lets it wait
  through the gap before late content appears.
- **Automatic live-region detection.** Anything still changing on its own when
  the settle budget runs out is, by definition, nondeterministic (it mutates
  with no code change). Those element paths are recorded in `StyleMap.volatile`
  and excluded from the diff — unioned across both sides — so a stream or ticker
  never reads as a change, with no manual `ignore`. The report notes how many
  live regions were auto-excluded. Tune or disable via
  `captureStyleMap(page, { stabilize })` (`false`, or `{ interval, quietFor, timeout }`).

### Changed

- `diffStyleMapDirs` now returns a `volatile` count alongside `surfaces`/`counts`.
- Text-only churn (a clock, "2m ago") still never matters — the diff has always
  compared computed style, not text; this release adds the structural/layout
  determinism to match.

## [1.4.0]

New surfaces (present on only one side, no baseline to diff) are shown for
reference and never block the review gate.

### Fixed

- **A surface captured on only one side is now treated as a _new surface_, not a
  change.** Previously every one-sided surface counted as a DOM change, so a
  bootstrap PR (base branch has no capture spec yet → empty baseline) rendered a
  self-contradicting report — a `0 DOM change(s) · 0 … · 0 … across 0 distinct
change(s) in N surface(s)` headline sitting above N "re-run both captures"
  warnings, each with an approval checkbox that could turn the gate green on a
  capture set that has no baseline at all.

### Changed

- **New surfaces are shown, not blocked.** A surface present on only one side is
  rendered with its captured-side screenshot under a `🆕 new surface` heading,
  summarised on its own headline line (`🆕 N new surface(s) … don't block the
check`), and excluded from the change tallies. In review-gate mode it gets an
  **optional** `Approve this new surface` checkbox that the approve workflow
  deliberately ignores — so a new surface never holds the `StyleProof` status red.
  Real before↔after changes still gate exactly as before.
- **`styleproof-diff` exit codes:** `0` identical, `1` reviewable differences,
  `2` usage/capture error (unchanged), and new **`3`** = only new surfaces (no
  baseline to diff). The Action reports on `1` or `3` but only gates on `1`;
  certify mode (`fail-on-diff`) still fails on either, since "nothing changed"
  means the capture set didn't grow either.
- The Action `changed` output is now `"false"` for a brand-new surface with no
  baseline (it was a change before). `generateStyleMapReport` returns a new
  `newSurfaces` count alongside `changedSurfaces`.

## [1.3.1]

### Changed

- The before/after composite no longer draws coloured accent strips (grey for
  before, blue for after) above each crop. They were a font-free before/after
  cue, but a strip that differs between the two sides reads as a _second_ change
  in the pair. Now the only thing that differs across the composite is the actual
  change; before/after stays conveyed by position (left = before) and the caption.

## [1.3.0]

Clearer reports: one section per screenshot.

### Changed

- **The report is organised by crop, not by surface.** Each changed region of the
  page is its own section, headed by the element it is anchored on
  (`` `who-grid` · 7 elements restyled ``), and its before|after screenshot is
  followed by **only** the property changes that screenshot shows. A page with two
  unrelated changes (say a restructured grid and a lone button) used to render one
  screenshot, then another, then a single wall of tables you could not map back to
  either image; now every table sits under the crop it belongs to, and crops read
  top-to-bottom in page order.
- **Approval is per crop.** Because each crop is its own `###` section, the approval
  checkbox the Action injects is per visual region — sign off the grid and the
  button independently. A change that is identical across widths still collapses to
  one section, as before.
- **The property tables fold under a toggle, behind a one-line essence.** The
  screenshot and the approval checkbox always stay visible; below them a scannable
  one-liner names the top deltas (and flags hover/focus/active changes, which a
  static screenshot can't show), and the full before→after tables sit inside a
  `<details>`. New `foldDetailsAt` report option: the row count at which tables fold
  (default `0` = always; set `5` to keep small changes inline and fold only verbose
  ones, `Infinity` to never fold).

### Fixed

- Two distinct changes that shared a representative surface could collide on one crop
  image filename; crop images are now uniquely numbered across the whole report.

## [1.2.0]

Visual-review approval gate. StyleProof can now act as a per-PR review gate
("here is what changed visually — sign off if it's intentional") rather than only
a zero-diff refactor certifier.

### Added

- **`require-approval` Action input.** Instead of failing the job on any diff, the
  Action sets a `StyleProof` commit status: green when there are no visual changes,
  red ("needs sign-off") until the changes are approved. The report comment gains
  **one approval checkbox per change** — each distinct visual change is signed off
  on its own, and the gate goes green only when **every** box is ticked.
- **`example/styleproof-approve.yml`** — a template `issue_comment` workflow (copy
  to your default branch). As a write-access reviewer ticks the per-change boxes,
  it updates the `StyleProof` status ("2 of 3 approved") and flips it green only at
  full approval. Its trust model:
  - acts only on a **human edit** of the **bot's own** report comment
    (`comment.user.type == 'Bot'` and `sender.type == 'User'`), which excludes both
    the Action's own comment upserts and any attacker-authored comment;
  - **binds approval to the exact commit** the report was generated for (a
    `<!-- styleproof-sha -->` marker), so a push after the report can never inherit
    a green status — a new render re-opens the gate;
  - **verifies write access** (`getCollaboratorPermissionLevel`, fails closed)
    before moving the status. The marker is not the trust boundary — write access is.
- **`status-context` input** to rename the commit status (must match the approve
  workflow + branch protection).

### Changed

- The report no longer appends its own "regenerate the baseline" footer — the
  consumer (the Action, or your own wrapper) owns the call to action. This also
  removes the duplicate footer the Action used to add. `fail-on-diff` (legacy
  refactor mode) is unchanged and still the default.

## [1.1.0]

Report readability overhaul. No change to the capture format, the diff, or the
public API — `styleproof-diff` certification is byte-for-byte identical; only the
human-facing `styleproof-report` / `generateStyleMapReport` output changed.

### Changed

- **Group an identical change across surfaces into one section + one image.** A
  change that appears on every breakpoint of a responsive page (e.g. a new footer
  link across 7 landing widths) was repeated once per surface with a near-duplicate
  crop each time. Surfaces whose findings are identical now collapse into a single
  section that lists the affected surfaces (`landing @ 1280, 1080, 390 …`) and shows
  one representative crop (the widest). The summary counts distinct changes, not
  per-surface repetitions.
- **One heading per element.** An element's base, pseudo, and forced-state findings
  render under a single heading instead of a separate `DOM added` / `:hover` /
  `:focus` block each.
- **Newly-added elements read naturally.** A brand-new element has no meaningful
  "before", so its forced states render as a `State · Property · Value` table of the
  values it takes, instead of a `Before` column full of `(state does not change it)`.
- `outline-width`/`-style`/`-color` collapse into one `outline` row.

## [1.0.0]

First stable release and first publish to npm. The capture format, the public API
(`src/index.ts`), the three CLIs, and the GitHub Action are now considered stable under
semver. This release also lands the engine and packaging hardening below.

> **Upgrading from 0.x:** the pseudo-element pruning fix changes captured output for
> elements with pseudo-elements, so a baseline captured by an earlier version may show
> spurious diffs on first run — regenerate your committed baseline once after upgrading.

### Added

- Published to npm as `styleproof`; install with
  `npm i -D styleproof @playwright/test`.
- `styleproof-init` CLI: scaffold a starter capture spec (and `playwright.config.ts`) into
  any project.
- `styleproof-report` CLI flags `--pad`, `--max-crops`, `--min-width`, `--min-height`,
  `--include-layout-noise`; `-h`/`--help` on all three CLIs.
- `CaptureOptions.captureStates` (default true) and `CaptureOptions.maxInteractive`
  (default 800) to skip or cap the expensive forced-state layer on huge pages.
- `summarizeProps` and `prettyLabel` are now exported for downstream report builders.
- A real test suite (`node:test` unit tests + a self-contained Playwright smoke), a CI
  matrix (Node 18/20/22), and a provenance-signed release workflow.
- Full documentation set: complete README (API/CLI/Action reference tables, CI recipes,
  env-parity and determinism guidance, limitations, troubleshooting, a comparison vs
  pixel-snapshot tools), `CONTRIBUTING.md`, this `CHANGELOG.md`, plus
  `CODE_OF_CONDUCT.md`, `SECURITY.md`, and issue/PR templates.

### Fixed

- **Pseudo-elements are pruned against their own UA defaults**, not the host element's
  tag defaults — a pseudo-element's computed baseline differs from the element's, so the
  old pruning could both drop real changes and bloat the file. (Behaviour change; see the
  upgrade note above.)
- **CDP/page interactive-element count skew no longer aborts the capture.** It warns and
  skips only the forced-state layer for that surface (base + pseudo capture still
  succeed), and records `statesSkipped` on the map so a diff against a fully-captured side
  flags the gap loudly instead of reading as "identical".
- **Shadow DOM and iframe content** are surfaced with a one-time capture warning counting
  the shadow hosts / same-origin frames skipped, so the (still-present) non-traversal
  limitation is loud, not silent.
- Both `loadStyleMap`-backed CLIs now exit `2` with a file-naming message on a
  corrupt/truncated `.gz`, instead of a raw zlib stack trace.

### Changed

- Public API and capture/serialization format frozen under semver: a change to the map
  structure, an exported type, a CLI flag, or an Action input is now a versioned revision.
- The GitHub Action's report-branch push is re-derived from the current remote tip on each
  retry (concurrency-safe on a first-run race, no `rebase` unrelated-histories trap), and
  public-repo inline images get a `?v=<sha>` cache-bust so an overwritten crop can't serve
  stale from the CDN.

## [0.7.0]

### Added

- **Readable property tables in the report and PR comment.** The raw diff is a wall of
  longhands (one `border` change is 16 entries, one `color` change drags 8
  `currentColor` echoes); the report now renders per-element tables that collapse
  shorthand families (`border-width`/`-style`/`-color`, `border-radius`,
  `margin`/`padding` via CSS 1–4-value notation, `gap`), drop logical-property
  duplicates and `currentColor` echoes, fold repeated tokens (`368px ×3`) and round
  decimals, group identical sibling elements into one `×N` block, label by the semantic
  marker class (`div.who-grid`, `a.nav-cta`) instead of the structural path, and put
  each colour in its own cell so GitHub renders swatches.

### Changed

- The PR-comment action embeds these text tables (so they render even on private repos)
  instead of a raw diff dump; public repos also inline the images, private repos link
  them.
- Report header counts the collapsed total, not the raw longhand count.
- The certification differ (`styleproof-diff`) stays raw and complete — only the report
  collapses.

## [0.6.0]

### Changed

- **Reports crop the component, not the page.** A layout change reflows the page, so
  `height`/`width`/`transform-origin`/`perspective-origin` and `top`/`left`/`inset`
  shift all the way up the ancestor chain (`body`, `main`, `section`…). Those ancestors
  were becoming the "outermost changed element", so an organism-level change cropped to
  the entire page. The report now ignores size/position-derived longhands when choosing
  crop anchors and in its findings.

### Added

- `includeLayoutNoise: true` (`ReportOptions`) restores those longhands in the report.
  The certification differ keeps them unconditionally — a reflow is a change to certify.

## [0.5.0]

### Added

- **Orphan report branch with stable per-PR links.** Reports live on a `styleproof-reports`
  orphan branch (reports only, never your code); each run overwrites `pr-<n>/`, so the
  report URL is permanent for the PR's life and reports are never pruned.
- **Public/private image modes** via `inline-images: auto` — public repos embed
  composites directly in the comment (public raw URL); private repos link the committed
  `report.md`, whose relative images render through the viewer's authenticated session.
- Concurrency-safe additive pushes with a rebase-retry loop (different PRs touch
  different folders).
- A squash snippet in the README to reclaim orphan-branch git history without breaking
  current report URLs.

### Changed

- Leaner images: commit only the composite (not the separate before/after crops), and
  write PNGs lossless-but-lean — drop alpha (crops are opaque), max deflate, adaptive
  filtering (~15% smaller).

## [0.4.0]

### Fixed

- **Private-repo inline images.** The earlier action embedded `raw.githubusercontent`
  image URLs in the comment body; GitHub's Camo proxy fetches those anonymously, so they
  404 on private repos. The action now commits the report to a branch and **links** it
  from the comment — a committed file's relative images render inline through the
  viewer's authenticated session, like a private README's images. Fully automated,
  token-only, no browser, no public hosting.

### Added

- `report-url` output on the action.
- Path-safe crop filenames (`hero@1280` → `hero-1280`) so relative links resolve in any
  markdown host.

## [0.3.0]

### Changed

- **One composite image per change.** The report stitches each region's before/after
  crops into a single labelled image (before-left / after-right, divider, grey→blue
  accent bars as a font-free cue) and embeds that one image per change — one upload,
  reads cleanly inline.

## [0.2.1]

### Added

- `Surface.height` may be a function of width (`height?: number | ((width: number) =>
number)`), so each viewport band can capture at its own height. Default remains 800.

## [0.2.0]

### Added

- **Visual diff reports.** `styleproof-report` (and `generateStyleMapReport`) crop the
  before/after full-page screenshots around the outermost changed element (descendants
  fold into ancestors, nearby regions merge, both sides framed at identical dimensions)
  and write PR-comment-ready markdown with the exact property changes — `report.md`,
  `report.json`, and `crops/`. Uses `pngjs` only; no native deps.
- Captures now record each element's document-space bounding box, and the runner saves a
  full-page screenshot per capture (`screenshots: false` to opt out), so the committed
  baseline carries pixels and reports never rebuild the old code.
- `--json <file>` on `styleproof-diff`.
- A composite GitHub Action: diff against the committed baseline, publish crops, upsert
  a PR comment, flip it to ✓ when clean.

### Changed

- Diff core extracted to `src/diff.ts` with typed `Finding`s, shared by both CLIs.

## [0.1.0]

### Added

- Initial release, extracted from a production CSS-to-Tailwind migration (~680 lines
  certified to zero diff).
- `captureStyleMap` records every computed longhand on every element (pruned against
  per-tag UA defaults measured in a stylesheet-free iframe), the pseudo-elements
  `::before`/`::after`/`::marker`/`::placeholder`, declared transition/animation
  longhands (frozen so every other value is a settled end state), and forced
  `:hover`/`:focus`(`-visible`)/`:active` deltas via the Chrome DevTools Protocol.
- Maps are keyed by DOM structure, never class names, so a migration can rewrite every
  `class` attribute while the map stays comparable. Custom properties (`--*`) are
  ignored — inputs, not outcomes.
- `defineStyleMapCapture` generates one Playwright test per surface × width, inert until
  `STYLEMAP_DIR` is set; `saveStyleMap`/`loadStyleMap` persist `.json` or `.json.gz`.
- `styleproof-diff` CLI: certifies a refactor (exit 0) or names the exact element,
  property, and state that drifted (exit 1).

[Unreleased]: https://github.com/BenSheridanEdwards/StyleProof/compare/v9.0.0...HEAD
[9.0.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v8.0.1...v9.0.0
[8.0.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v8.0.0...v8.0.1
[8.0.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v7.7.0...v8.0.0
[7.5.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v7.4.0...v7.5.0
[7.4.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v7.3.0...v7.4.0
[7.3.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v7.2.1...v7.3.0
[7.2.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v7.2.0...v7.2.1
[7.2.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v7.1.0...v7.2.0
[7.1.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v7.0.2...v7.1.0
[7.0.2]: https://github.com/BenSheridanEdwards/StyleProof/compare/v7.0.1...v7.0.2
[7.0.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v7.0.0...v7.0.1
[7.0.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.4.0...v7.0.0
[6.4.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.3.0...v6.4.0
[6.3.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.2.2...v6.3.0
[6.2.2]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.2.1...v6.2.2
[6.2.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.2.0...v6.2.1
[6.2.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.1.1...v6.2.0
[6.1.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.1.0...v6.1.1
[6.1.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.0.5...v6.1.0
[6.0.5]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.0.4...v6.0.5
[6.0.4]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.0.3...v6.0.4
[6.0.3]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.0.2...v6.0.3
[6.0.2]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.0.1...v6.0.2
[6.0.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v6.0.0...v6.0.1
[6.0.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v5.0.2...v6.0.0
[3.2.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v3.1.5...v3.2.0
[3.1.5]: https://github.com/BenSheridanEdwards/StyleProof/compare/v3.1.4...v3.1.5
[3.1.4]: https://github.com/BenSheridanEdwards/StyleProof/compare/v3.1.3...v3.1.4
[3.1.3]: https://github.com/BenSheridanEdwards/StyleProof/compare/v3.1.2...v3.1.3
[3.1.2]: https://github.com/BenSheridanEdwards/StyleProof/compare/v3.1.1...v3.1.2
[3.1.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v3.1.0...v3.1.1
[3.1.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v3.0.2...v3.1.0
[3.0.2]: https://github.com/BenSheridanEdwards/StyleProof/compare/v3.0.1...v3.0.2
[3.0.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v3.0.0...v3.0.1
[3.0.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v2.5.0...v3.0.0
[2.5.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v2.4.0...v2.5.0
[2.4.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v2.3.1...v2.4.0
[2.3.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v2.3.0...v2.3.1
[2.3.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v2.1.0...v2.2.0
[2.1.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.10.0...v2.0.0
[1.10.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.9.4...v1.10.0
[1.9.4]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.9.3...v1.9.4
[1.9.3]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.9.2...v1.9.3
[1.9.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.8.1...v1.9.0
[1.8.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.8.0...v1.8.1
[1.8.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.7.2...v1.8.0
[1.7.2]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.7.1...v1.7.2
[1.7.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v0.7.0...v1.0.0
[0.7.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/BenSheridanEdwards/StyleProof/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/BenSheridanEdwards/StyleProof/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/BenSheridanEdwards/StyleProof/releases/tag/v0.1.0
