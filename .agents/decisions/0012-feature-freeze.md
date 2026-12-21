# ADR 0012: Freeze features until outside teams use StyleProof

- **Status:** Proposed (accepted by approving the PR)
- **Date:** 2026-12-21
- **Ends:** 2027-06-21, or earlier when the exit test below passes

## Context

StyleProof went from its first release to 10.3.0 in six months, with ten major versions. A required CI check must be
stable. A trial on real public projects (#1615) found that most did not reach a working pull request flow, so new
features do not help the people who never get that far. There is no evidence yet that a team other than the author's
uses it: almost every issue and pull request comes from the author, and download counts include mirrors.

## Decision

1. **No new features.** No new commands, flags, config keys, Action inputs, report sections or capture layers.
2. **No 11.0.0** before 2027-06-21.
3. **Allowed:** fixes for wrong results, setup and first-run faults, security and dependency updates, support for new
   releases of Node, Playwright, Storybook and GitHub Actions, clearer wording, speed, and removing code.
4. **One message.** The README, the package description and new docs lead with one use: proving that a refactor changed
   nothing. Everyday review stays supported and comes second.
5. **Outside trials come first.** Run five with [`docs/outside-trials.md`](../../docs/outside-trials.md). A fault that
   stops an outside team goes ahead of every other task.

An exception needs a request from an outside team, linked in the pull request.

## Exit test

The freeze ends when two of the five outside teams use the report to decide a second pull request within 14 days of
the first. If none does by 2027-06-21, the problem is demand and not quality: keep StyleProof as a personal tool, and
stop building it as a product.

## Consequences

- Open feature pull requests, #1429 and #1433, wait or close.
- Nothing checks this rule by machine. Review holds it.
