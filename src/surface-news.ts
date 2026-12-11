/**
 * A pull request whose only news is a page or story that is new or gone (adding a story is the
 * most common pull request a component library gets). Certify and review-gate mode still hold it
 * until it is accepted; the comment's last line then names what is new or gone and the one thing
 * to do, in plain words, instead of the generic changed-surfaces footer.
 */

import { codeValue } from './code-span.js';

/** The pages or stories (surface keys, widths folded) a run adds and removes, when they are its only news. */
export type SurfaceNews = { added: string[]; removed: string[] };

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

/**
 * The surfaces a styleproof-diff receipt adds (head only, no baseline) and removes (base only), when
 * those are all it reports; null when anything else needs review, or when nothing is new or gone.
 * A head-only surface explained by a failed baseline capture is not new: it is baseline repair.
 */
export function onlySurfaceNews(diff: SurfaceNewsDiff): SurfaceNews | null {
  const surfaces = diff.surfaces ?? [];
  if (!surfaces.length || otherNewsCounts(diff).some((n) => (n ?? 0) > 0)) return null;

  const added = surfaces.filter((s) => s.missing === 'before' && s.classification === 'genuinely-new');
  const removed = surfaces.filter((s) => s.missing === 'after');
  if (added.length + removed.length !== surfaces.length) return null;

  return {
    added: sortedUnique(added.map((s) => keyOf(s.surface))),
    removed: sortedUnique(removed.map((s) => keyOf(s.surface))),
  };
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
  if (options.mode === 'certify') {
    return `_${newsPhrase(news)}, so certify mode fails this job: to accept ${it}, rebuild the map with \`styleproof-map\` and rerun the report._`;
  }

  return `_${newsPhrase(news)}: review ${it} in the report, then tick **Approve all changes** to turn the **${options.statusContext}** check green (write access required, and not the pull request author)._`;
}
