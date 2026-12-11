/**
 * A pull request whose only news is a page or story that is new or gone (adding a story is the
 * most common pull request a component library gets). Certify and review-gate mode still hold it
 * until it is accepted; the comment's last line then names what is new or gone and the one thing
 * to do, in plain words, instead of the generic changed-surfaces footer.
 */

import fs from 'node:fs';
import { codeValue } from './code-span.js';
import { captureKeysIn } from './capture/map-io.js';

/** The pages or stories a run adds (no capture on the base at any width) and removes (none on the head). */
export type SurfaceNews = { added: string[]; removed: string[] };

/** The pages (capture keys, widths folded) a run captured on both sides, by side. */
export type SurfacePages = { base: string[]; head: string[] };

/** The fields of a styleproof-diff JSON receipt that say what a run reports for review. */
export type SurfaceNewsDiff = {
  surfaces?: Array<{ surface: string; missing?: 'before' | 'after'; classification?: string }>;
  reviewableCounts?: { dom?: number; style?: number; state?: number };
  elevatedNavigableChromeAdds?: number;
  elevatedVisibleStructure?: number;
  inventory?: { added?: string[]; removed?: string[] } | null;
  volatility?: { baseOnly?: string[] };
  reach?: { blocking?: number };
};

const MAX_NAMED = 5;

const keyOf = (capture: string): string => capture.replace(/@\d+$/, '');

const sortedUnique = (keys: string[]): string[] => [...new Set(keys)].sort((a, b) => a.localeCompare(b));

/** Every reviewable signal in the receipt other than a surface being new or gone, as counts. */
function otherNewsCounts(diff: SurfaceNewsDiff): Array<number | undefined> {
  const { reviewableCounts: counts, inventory } = diff;
  return [
    counts?.dom,
    counts?.style,
    counts?.state,
    diff.elevatedNavigableChromeAdds,
    diff.elevatedVisibleStructure,
    inventory?.added?.length,
    inventory?.removed?.length,
    diff.volatility?.baseOnly?.length,
    diff.reach?.blocking,
  ];
}

/** The pages captured in a bundle directory (widths folded); null when the directory is not there to read. */
export function surfacePagesIn(dir: string | undefined): string[] | null {
  if (!dir || !fs.existsSync(dir)) return null;

  return sortedUnique(captureKeysIn(dir).map(keyOf));
}

/**
 * The pages a styleproof-diff receipt adds and removes, when one-sided captures are all it reports
 * and at least one page is wholly new; null otherwise. A page is new
 * only when the base has no capture of it at any width, and gone only when the head has none: a
 * width added or dropped on a page both sides have is never named. A head-only capture explained by
 * a failed baseline capture is not new: it is baseline repair.
 */
export function onlySurfaceNews(diff: SurfaceNewsDiff, pages: SurfacePages): SurfaceNews | null {
  const surfaces = diff.surfaces ?? [];
  if (!surfaces.length || otherNewsCounts(diff).some((n) => (n ?? 0) > 0)) return null;

  const addedCaptures = surfaces.filter((s) => s.missing === 'before' && s.classification === 'genuinely-new');
  const removedCaptures = surfaces.filter((s) => s.missing === 'after');
  if (addedCaptures.length + removedCaptures.length !== surfaces.length) return null;

  const [base, head] = [new Set(pages.base), new Set(pages.head)];
  const added = sortedUnique(addedCaptures.map((s) => keyOf(s.surface)).filter((page) => !base.has(page)));
  const removed = sortedUnique(removedCaptures.map((s) => keyOf(s.surface)).filter((page) => !head.has(page)));

  // A run with no wholly new page (say, a page only removed) has a recording for every head capture:
  // it keeps exactly the comment and report.json it had before #1603.
  return added.length ? { added, removed } : null;
}

function nameList(keys: string[]): string {
  const named = keys.slice(0, MAX_NAMED).map(codeValue);
  const more = keys.length - named.length;
  if (more > 0) return `${named.join(', ')} and ${more} more`;

  return named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named.join('');
}

function newsPhrase(news: SurfaceNews): string {
  const parts: string[] = [];
  if (news.added.length) parts.push(`${nameList(news.added)} ${news.added.length === 1 ? 'is' : 'are'} new`);
  if (news.removed.length) parts.push(`${nameList(news.removed)} ${news.removed.length === 1 ? 'is' : 'are'} gone`);

  return `${parts.join(' and ')} in this pull request`;
}

/**
 * The comment's last line for a run whose only news is surfaces new or gone: one plain sentence
 * that names them and says the one thing to do in this mode.
 */
export function formatSurfaceNewsFooter(
  news: SurfaceNews,
  options: { mode: 'certify' | 'review-gate'; statusContext: string },
): string {
  const it = news.added.length + news.removed.length === 1 ? 'it' : 'them';
  // Certify compares against the base commit's capture in every generated layout, so nothing done
  // inside the pull request lets the change through; it is part of the base once merged (#1603).
  if (options.mode === 'certify') {
    return `_${newsPhrase(news)}. Certify mode accepts no difference, so this job fails; the change becomes part of the base once this pull request is merged, and review-gate or advisory mode is the way to let ${it} through inside a pull request._`;
  }

  return `_${newsPhrase(news)}: review ${it} in the report, then tick **Approve all changes** to turn the **${options.statusContext}** check green (write access required, and not the pull request author)._`;
}
