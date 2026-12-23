# ADR 0011: The north star's three open report decisions

- **Status:** Proposed (accepted by approving the PR)
- **Date:** 2026-12-06
- **Builds on:** [`docs/NORTH_STAR.md`](../../docs/NORTH_STAR.md), section "Open decisions"

## Context

The north star lists three open decisions about the visual-first report:

1. the threshold between side-by-side crops and a slider (viewport width or element box);
2. hover-to-reveal or a scrubber for the slider;
3. whether the in-browser viewer replaces the PR comment, or the comment stays as a thin summary.

The same document already settles them in its redesign note: "Pairs sit side by side and stack on
narrow screens; no slider shipped (item 7, explored in `docs/spikes/crop-compare/`)" (since removed, kept at
[f99339f](https://github.com/BenSheridanEdwards/StyleProof/tree/f99339f/docs/spikes/crop-compare)) and "The PR
comment carries every change section, not a one-line summary per change (item 6)". The visual-first
renderer on `main` follows that note. This ADR records the answers so the open list stops reading
as unfinished work.

## Decision

1. **No slider.** Every before/after pair is two unedited crops side by side. Below the report's
   narrow-screen breakpoint they stack, before above after. There is no threshold to tune and no
   config knob. A whole-page capture is offered under **Show the whole page**, also as a pair.
2. **No slider interaction.** With no slider, neither hover-to-reveal nor a scrubber ships. The
   reviewer finds the change from the Where map, which rings the changed elements.
3. **The PR comment stays and carries every change section.** It is where the reviewer decides and
   where the **Approve all changes** checkbox lives, which needs no new GitHub API. The HTML report
   is the full artifact: the same sections plus the theme switch and whole-page views. A comment has a
   content budget (`COMMENT_SUMMARY_MAX_CHARS`, 50,000 characters in `src/report-comment.ts`): when the
   sections do not fit, the comment carries those that do and closes with a line naming how many more
   changes are in the full report. That budget is the one intended exception. The full report has a
   budget of its own: `report.md`, which also feeds `report.html`, stops writing full sections at
   `maxReportBytes` (default 400,000 bytes, `DEFAULT_MAX_REPORT_BYTES` in `src/report/sections.ts`),
   because GitHub does not render Markdown past about 512 KB. Past it, the remaining sections become
   one-line summaries and then a count, and the compare's diff output keeps every row. So on a very
   large change set the complete detail is in the diff output, not in the comment or the HTML. On 6
   Dec 2026 the renderer falls short of this decision: sections for added or removed elements and for
   removed pages are dropped from the comment even far below the budget, and
   `docs/report-delivery-contract.md` still says the comment carries no crops or per-element tables
   (gap 7 in `tasks.md`). The decision stands; the renderer and that contract are to be brought in
   line with it.

## Consequences

- The north star needs no wording change: its redesign note already says the same.
- A future slider would be a new decision with its own ADR and a north-star update by its owner.
- Report work measures itself against side-by-side pairs, the Where map and a comment that carries
  every section.
