# Upgrading

Each major release has its own steps. Upgrade the npm package and the Action together.

## Upgrading to 10.0.0

Upgrade the npm package and the report Action to major 10 together, then
refresh and verify the generated workflows. The install is shown with npm; use
your project's package manager, since a second lockfile stops init:

```bash
npm install --save-dev styleproof@^10
npx styleproof-init --upgrade
npx styleproof-init --check
```

Pass both init commands every option that only the generated workflow records:
`--dir <spec path>` whenever init would otherwise resolve a different spec (it
takes `--dir`, then `spec` from a `styleproof.config` it can load, then
`e2e/styleproof.spec.ts`), and `--external-server` or
`--server-command "<command>"` if you set StyleProof up with one. Without them,
`--upgrade` points CI at the default spec path, and init stops or rewrites your setup
to a server it infers. `--upgrade` moves the generated workflows to `@v10`. Update any hand-written
`uses: BenSheridanEdwards/StyleProof@v9` or `styleproof-approve-reusable.yml@v9`
pin to `@v10` too: the Action runs its own copy of StyleProof, so an `@v9` pin
keeps the 9.x gate. With the split workflow, move the default branch's report
workflow to `@v10` first: it runs from the default branch, and 9.x refuses a
10.0.0 capture ([docs/consumer-pin-bump.md](consumer-pin-bump.md)). The report now defaults to the visual-first layout;
`styleproof-report --layout legacy` (or `layout: 'legacy'` in the library)
keeps the previous one. If you use review approval (review-gate, migration or
`require-approval: true`), require the `StyleProof` status check (or your
`status-context` name) in branch protection or a ruleset, remove
`blocking: 'advisory'` from a config 9.0.0 generated, and re-tick open
approvals. Then re-capture the baseline once. See the migration list in the
[10.0.0 changelog](../CHANGELOG.md#1000---2026-12-08).

## Upgrading to 9.0.0

Upgrade the npm package and the report Action to major 9 together, then
refresh and verify the generated workflows:

```bash
npm install --save-dev styleproof@^9
npx styleproof-init --upgrade
npx styleproof-init --check
```

`--upgrade` moves the generated workflows to `@v9`. Update any hand-written
`uses: BenSheridanEdwards/StyleProof@v8` or `styleproof-approve-reusable.yml@v8`
pin to `@v9` too: the Action runs its own copy of StyleProof, so an `@v8` pin
keeps the 8.x gate. Then re-capture the baseline once. See the migration list
in the [9.0.0 changelog](../CHANGELOG.md#900---2026-10-29).

Empty hash home routes (`#/`, `#!/`, including a query) count as the page without a fragment, so home links do not capture the root twice.

For a `defineCrawlCapture` root that lands on a hash route such as `/#/home`,
replace the old `index` key with `home` in crawl `expected` / `exclude` lists
and acknowledgement files. Hash-route fragments stay verbatim: if your app
treats `#/settings` and `#/settings/` as aliases, render one canonical link or
use `defineCrawlCapture`'s `match` option to select one form.

## Upgrading to 8.0.0

StyleProof 8 runs in CI. Upgrade the npm package and the report Action to
major 8 together, then refresh and verify the generated workflows with the same
server/spec options you used at install:

```bash
npm install --save-dev styleproof@^8
npx styleproof-init --upgrade
npx styleproof-init --check
```

`--upgrade` moves the generated workflows to `@v8` and removes the pre-push hook
an earlier release generated. Under `--storage branch` it also adds the
`publish-base` job, which publishes each default-branch commit's map from CI.
`styleproof-map` keeps a local capture local; pass `--upload` when a script of
yours publishes to the map store. See the
[8.0.0 changelog](../CHANGELOG.md#800---2026-10-16).
