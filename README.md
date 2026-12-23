# StyleProof

**Prove that a CSS refactor changed nothing.**

Moving to Tailwind, swapping a design system, or cleaning up old CSS? StyleProof opens your pages in a real browser
before and after the change, reads the computed CSS of every element, and lists each value that moved. No difference
means every page and state you captured has the same computed styles as before.

[![npm version](https://img.shields.io/npm/v/styleproof.svg)](https://www.npmjs.com/package/styleproof)
[![CI](https://github.com/BenSheridanEdwards/StyleProof/actions/workflows/ci.yml/badge.svg)](https://github.com/BenSheridanEdwards/StyleProof/actions)
[![license](https://img.shields.io/npm/l/styleproof.svg)](https://github.com/BenSheridanEdwards/StyleProof/blob/main/LICENSE)

It compares values, not pixels. So it finds a 1px padding change or a lost `:hover` colour, names the element, and is
not affected by anti-aliasing. It works with any styling system.

## What you see when something changed

> The Save button changes padding from `14px 28px` to `18px 32px` and background from teal to red. It is now 8px taller
> and 8px wider.

| Before                                                                                                           | After                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| <img src="docs/readme/live-report/crops/demo-button-900-4-before.png" width="340" alt="Before: the save button"> | <img src="docs/readme/live-report/crops/demo-button-900-4-after.png" width="340" alt="After: the save button"> |

[See the full example report](docs/example-report.md), including hover, focus and pressed states.

## Check a refactor

You need Node 22.13 or later.

```bash
npx styleproof setup --mode certify
```

Setup installs StyleProof and Playwright, and writes a capture spec and a GitHub workflow. In a monorepo, add
`--project-dir apps/web`. For a Storybook, add `--storybook`.

Add your page keys to `expected` in `e2e/styleproof.spec.ts`, as setup tells you, and commit. Then, on the refactor
branch:

```bash
npx styleproof compare main --capture-base
```

Exit code `0` means no computed style changed. Exit code `1` means something did, or a page could not be checked, and the
output says which. The workflow runs the same check on each pull request, and any difference fails it.

## Review everyday changes

Leave out `--mode certify` to get a report on each pull request that never blocks. Use `--mode review-gate` to keep the
`StyleProof` check red until a reviewer ticks **Approve all changes**. See
[the two modes](docs/guide.md#two-modes-review-or-certify).

## What it cannot tell you

- **It checks only the pages and states you capture.** A menu that nobody opened is not checked.
- It does not look inside shadow roots or iframes.
- It does not judge whether a change looks good.
- Large sites are slow: 304 Storybook stories took about 37 minutes for each side on one standard GitHub runner.

[What it catches, and what it does not](docs/what-it-catches.md) has the full list.

## Commands

| Command                     | What it does                                  |
| --------------------------- | --------------------------------------------- |
| `styleproof setup`          | Install and write the files                   |
| `styleproof capture`        | Record this commit                            |
| `styleproof compare [base]` | List every difference                         |
| `styleproof report [base]`  | Write the report with before and after images |
| `styleproof crawl <url>`    | Record a site by following its links          |
| `styleproof variants`       | List the states it can find                   |
| `styleproof affected`       | List the pages a code change can reach        |
| `styleproof ci`             | Run the capture in CI                         |

## More

[Guide](docs/guide.md) · [Upgrading](docs/upgrading.md) · [Reference](docs/REFERENCE.md) ·
[Change Reach](docs/change-reach.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

StyleProof is in a [feature freeze](.agents/decisions/0012-feature-freeze.md) until 21 June 2027. Bug reports are
welcome, and so is [trying it on your project](docs/outside-trials.md).

MIT licensed. See [LICENSE](LICENSE).
