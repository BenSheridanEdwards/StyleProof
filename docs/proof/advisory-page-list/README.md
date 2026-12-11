# Advisory mode with no `expected` page list

Both images are the top of `report.html` for one synthetic crawl: two pages, `index` and
`about-html`, whose `Get started` link changes background from blue to red. The head's
`styleproof-coverage.json` has `expected: null` and `discovery: 'crawl'`, and its manifest names
`e2e/styleproof.spec.ts`. Each is rendered by `generateStyleMapReport` (visual-first layout) and
screenshotted at 1100 × 520 in Chromium, light scheme.

- `before.png`: without `allowUnassertedCompleteness` (certify, review-gate and migration modes,
  and the CLIs without `--allow-unasserted-completeness`). No page-list line; unchanged.
- `after.png`: with it, as the Action passes in advisory mode. One plain line under the
  product-state warning names the pages it compared and the `expected` list to add to the spec.
