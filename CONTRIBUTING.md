# Contributing to StyleProof

Thanks for helping make a CSS refactor provable. This is a small, focused TypeScript
library plus three CLIs and a composite GitHub Action; contributions that keep it that
way (one job, done well, no native deps) are the easiest to merge.

StyleProof is in a [feature freeze](.agents/decisions/0012-feature-freeze.md) until 21 June 2027. Fixes, setup
improvements, dependency updates and code removal are welcome. New commands, flags and options are not.

## Getting set up

```sh
git clone https://github.com/BenSheridanEdwards/StyleProof
cd styleproof
corepack enable            # or install pnpm 11; package.json pins pnpm@11.7.0
pnpm install                # also runs `pnpm run build` via the `prepare` script
pnpm exec playwright install chromium   # for the smoke e2e
```

The package requires Node 22.13+ (`engines.node: ">=22.13.0"`). CI runs its build
and unit tests on Node 22.13.0 (the floor itself), 22, and 24. `.nvmrc` selects
Node 22. The repo uses pnpm (`packageManager` in `package.json`); `devEngines`
and `engines` record the Node floor for consumers and tooling.
The floor is the oldest Node 22 release the dev toolchain supports: ESLint 10
declares `^20.19.0 || ^22.13.0 || >=24`, `@commitlint/cli` `>=22.12.0`, and
`fallow` `>=22`. The runtime itself needs 22.6+ for type stripping. Lint and the
other once-only gates run on the `22` leg, not the floor leg.

The only runtime dependency is `pngjs` (pure JS). Dev dependencies include
`@playwright/test`, `typescript`, the `eslint` + `typescript-eslint` + `globals`
stack, `prettier`, `husky`, commitlint, and `fallow`. See `package.json` for the full
list.

## Project layout

```
src/
  capture.ts   captureStyleMap / saveStyleMap / loadStyleMap + the browser-side walk
  runner.ts    defineStyleMapCapture (generates one Playwright test per surface × width)
  diff.ts      diffStyleMaps / diffStyleMapDirs / findingLabel + the Finding types
  report.ts    generateStyleMapReport + summarizeProps / prettyLabel
  index.ts     the public surface — everything users import
bin/
  styleproof-init.mjs     scaffold a capture spec into a project
  styleproof-diff.mjs     CLI over diff.ts (imports the built dist/)
  styleproof-report.mjs   CLI over report.ts (imports the built dist/)
test/
  *.test.mjs            node:test unit suite (diff, report, CLI)
  smoke.e2e.spec.ts     Playwright smoke against a file:// fixture (the only browser test)
action.yml     composite GitHub Action (diff → orphan-branch report → PR comment)
example/       a runnable capture spec you can point at any production build
docs/          the demo composite image used in the README
```

`src/index.ts` is the contract: anything not exported there is internal. Three functions
in `capture.ts` (`capturePage`, `snapSubtree`, `pathsForSelector`) are serialized into
the browser by `page.evaluate`, so they **cannot reference module-scope helpers** —
keep them self-contained.

## Build, run, and verify

Everything CI runs, locally:

```sh
pnpm run build         # tsc → dist/  (the bins import dist/, so build first)
pnpm run typecheck     # tsc --noEmit, strict
pnpm run lint          # eslint .
pnpm run format:check  # prettier --check  (use `pnpm run format` to fix)
pnpm run privacy:check # scan every git-tracked + npm-packed text file for private leaks
pnpm test              # builds, then node --test over test/*.test.mjs (fast, no browser)
pnpm run test:unit test/<name>.test.mjs  # one file, same runner and preload (after a build)
pnpm run test:coverage # same unit suite + Node built-in coverage floor on dist/ (Node 22.8+)
pnpm run test:e2e      # Playwright smoke: the page.evaluate + CDP capture path
node scripts/ci-stat.mjs --live # CI queue and execution seconds per attempt
```

See the header of `scripts/ci-stat.mjs` for the offline fixture shape.

Run a single unit test file with `pnpm run test:unit <file>`, not a plain
`node --test <file>`. The runner preloads `test/no-concurrent-jobs.cjs`, and
without it a CLI child that a test spawns can hang at exit on Node 26 (#711, #799).

`test:coverage` uses Node's `--experimental-test-coverage` with
`--test-coverage-include=dist/** (excluding node_modules)` and a local unsharded **line floor of 40%**.
CI runs three shards and enforces an **80% merged line-hit floor** in `coverage (node 22)`.
Node's unsharded V8 range merge under-counts lines: hosted main measured 47.96%, while
the shard union measured 86.78%. The separate floors leave comparable headroom (~8 and ~7 points).
Develop with Node 22.13+ so the floor flags exist;
older Node exits non-zero with a clear message instead of silently skipping.

`pre-push` builds, then runs only the unit test files that reach the pushed
changes (`scripts/affected-unit-tests.mjs`; shared inputs such as `package.json`,
`tsconfig.json` or test helpers run the whole suite). CI runs the full suite. It shares `browserLanesRequired` in
`scripts/browser-lanes.mjs` with CI and runs `pnpm run test:e2e --workers=4`
unless every pushed range has equal root trees or deletes a ref, and the staged
index is proven equal to `HEAD`. The index proof uses `write-tree` plus a
`diff-index --cached --quiet --ignore-submodules=none` cross-check; disagreement
or error cannot justify a skip. There are no filename exemptions or path lists.
Raw Git reads disable replacement objects and clear repository-local Git
environment variables, including leaked index and repository overrides.
First pushes, absent stdin and unknown evidence run the full suite; malformed
records, missing Chromium and unreadable pushed objects block the push.
Deleting a tracked file changes the tree and runs browsers. The command tests
the current checkout, not a separate checkout of each pushed ref. Install Chromium
with `pnpm exec playwright install chromium` before pushing changes.
`pnpm run demo:check` verifies demo Markdown, HTML and decoded crop pixels.

Hosted pushes always require browser lanes, including empty-tree pushes. PRs
may skip only with a verified two-parent merge of the event's base whose root
tree equals that base. `required` also demands a successful decision job and
`same-tree:<tree-oid>` proof for a `false` decision. Missing or malformed proof
fails. The live StyleProof dogfood job always runs for eligible PRs: its head/base
capture cannot reuse a merge/base identity proof. See [quality gates](docs/quality-gates.md)
for the scope and proposed follow-ups.

The unit suite imports the **built `dist/`** (the same surface the bins and consumers
use), so a stale build can't yield a false green — `pnpm test` rebuilds first. Add or
update tests for any behaviour you change. The smoke e2e is the only coverage of the
browser-evaluated capture functions; run it when you touch `src/capture.ts`.

`privacy:check` also blocks private names from a denylist that is never committed
(the list itself would leak them). Put one name per line in a local
`.styleproof-privacy-denylist` (gitignored), or pass comma/newline-separated names in
`STYLEPROOF_PRIVACY_DENYLIST`. CI reads that env from the repository secret of the same
name; matching is case-insensitive. Without it (for example on forks) the check still
runs its other rules and emits a warning instead of failing.

You can also **dogfood** the tool against a real production build, which is the fastest
way to see a change end to end:

```sh
BASE_URL=http://localhost:3000 STYLEMAP_DIR=before pnpm exec playwright test example/
# ...make a deliberate CSS change in the target site, rebuild it...
BASE_URL=http://localhost:3000 STYLEMAP_DIR=after  pnpm exec playwright test example/
pnpm exec styleproof-diff __stylemaps__/before __stylemaps__/after
```

When dogfooding the full consumer flow (`styleproof-init` → `styleproof-map`) in a
scratch project, install the repo as a **tarball**, not a path: `npm install
$(pnpm pack --pack-destination /tmp --dir /path/to/StyleProof | tail -1)`. A path install
symlinks `node_modules/styleproof` to the repo, and in a CommonJS consumer
Playwright's transpiler then treats the linked ESM `dist/` as project code —
`styleproof-map` dies with a misleading `Cannot use 'import.meta' outside a module`
/ "No tests found". Registry and tarball installs are unaffected.

Pre-push fixture git commands have a 60 second deadline per call and run with
`GIT_TERMINAL_PROMPT=0`. Set `STYLEPROOF_FIXTURE_TIMEOUT_MS` to a positive number
of milliseconds to override it. On expiry the fixture kills the subprocess group
and reports the command, deadline and elapsed time. A stalled local git install
(such as a broken Xcode.app’s git-submodule) fails these tests with
`local git install may have stalled`. Check `git submodule -h` to diagnose that
installation before rerunning the tests. A stalled machine fails after roughly
one minute per submodule test.

## Approving StyleProof dogfood findings

StyleProof ships the same thin approve caller adopters get from `styleproof-init`:
[`.github/workflows/styleproof-approve.yml`](.github/workflows/styleproof-approve.yml)
calls [`styleproof-approve-reusable.yml`](.github/workflows/styleproof-approve-reusable.yml)
at `main`. GitHub only runs `issue_comment` workflows from the default branch, so
the handler is inert until that file is on `main`.

Until a live advisory PR workflow posts a review-gate report with
`require-approval: true`, ticking **Approve all changes** does nothing useful.
Synthetic action-dogfood comments stay labelled as contract receipts; they do
not certify the pull request. This stub does not set `require-approval`, does
not change certify or advisory mode, and cannot turn incomplete evidence green.

When review-gate dogfood is live:

1. Open the StyleProof report comment on the pull request.
2. Read the committed report the comment links to. The comment is a summary.
3. A reviewer with write access who is **not** the pull request author ticks
   **Approve all changes**.
4. Approval can clear only `STYLE_REVIEW_REQUIRED`. Coverage failures, partial
   or degraded baselines, inventory removals, data residue, and publication
   failures stay red.

Self-approval is refused (`allow-self-approval: false`). The author may always
untick. See the reference [Who may tick the box](docs/REFERENCE.md#who-may-tick-the-box)
section and [approval binding](docs/report-delivery-contract.md#approval-binding).

## Pull request norms

- Push stacks bottom-up, one branch per `git push`. For stacks of more than 3,
  push the next branch only once the previous run's jobs have started.
- **One concern per PR.** Keep diffs small and reviewable.
- **No new runtime dependencies** without discussion — "pure JS, no native build, CI
  anywhere" is a feature. `pngjs` is the only one.
- **All gates pass:** `build`, `typecheck`, `lint`, `format:check`, `test`, and
  `test:e2e` if you touched the capture/engine path.
- **Public API changes** (anything exported from `src/index.ts`, any CLI flag, any
  Action input/output) update the README's API/CLI/Action tables and the CHANGELOG.
- **Browser-evaluated code** (`capturePage`, `snapSubtree`, `pathsForSelector`) stays
  self-contained and dependency-free; cover it with the smoke e2e.
- **Keep the certification differ exact.** `styleproof-diff` must never gain a tolerance;
  the report may filter noise, the differ may not.
- Add a CHANGELOG entry under `## [Unreleased]` (Added/Changed/Fixed).

## Release process

Releases publish **on merge to main**, driven by the version in `package.json`.
`.github/workflows/release.yml` runs on every push to main: if there is no `vX.Y.Z`
tag for the current version (i.e. the merge bumped it), it builds, typechecks, lints,
tests, publishes to npm, tags the commit, cuts a GitHub Release from the CHANGELOG
section, **moves the floating major tag** (`v6`) so consumers pinning
`uses: …/styleproof@v6` always get the latest 6.x, and mirrors to GitHub Packages. A
merge that does not bump the version is a clean no-op.

So a release is just a version bump in a normal PR:

1. Move the `## [Unreleased]` notes into a new version section in `CHANGELOG.md`.
2. `pnpm version <patch|minor|major> --no-git-tag-version` — bumps `package.json`
   only (the workflow creates the tag, not you; `pnpm-lock.yaml` does not record
   the root version).
3. Open the PR, get it green, and merge. Merging publishes.

The publish step is **idempotent and fail-closed**: it skips publication only when
that exact version already exists on npm, then verifies the registry before continuing.
If the publish fails or npm does not confirm the version, the workflow stops before
creating a tag or GitHub Release. It publishes with npm **trusted publishing** (OIDC)
first, and the step installs npm 11.21.3, which trusted publishing needs. The trusted
publisher is set on npmjs.com under the `styleproof` package's Settings → Trusted
publishing → GitHub Actions:

| Field                | Value                               |
| -------------------- | ----------------------------------- |
| Organization or user | `BenSheridanEdwards`                |
| Repository           | `StyleProof`                        |
| Workflow filename    | `release.yml`                       |
| Environment name     | none (leave empty)                  |
| Allowed actions      | publish directly with `npm publish` |

npm expires a new trusted publisher that has no successful publish within 2 days, so
register it just before merging a version bump. The repository `NPM_TOKEN` secret stays
as the fallback until the first release has published through trusted publishing. The
step's notice says who published the version: "published by GitHub Actions" means
trusted publishing; a person's npm name means the token. Do not create the tag or move
the major alias by hand.

`dist/` is git-ignored on purpose; it ships via the npm `files` array (built at publish
time), not via git — don't commit it. A manual `npm publish` works too but ships
**without** the provenance attestation, so prefer the merge path.

Semver: a change to captured/serialized map structure, an exported type, a CLI flag, or
an Action input is at least a minor; anything that would make an existing committed
baseline diff against an unchanged page is a major (it forces every consumer to
regenerate baselines). Breaking changes ship only in a major release, with migration
notes in the CHANGELOG.

## Reporting bugs

Open an issue with: the tool version, the surface `go` function (minimised), the output
of `styleproof-diff`, and whether captures were against a production build. A false
positive is best reported as the two `.json.gz` maps that shouldn't differ, or a minimal
HTML fixture.

## License

By contributing you agree your contributions are licensed under the project's MIT
license.
