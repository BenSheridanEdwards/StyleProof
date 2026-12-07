import { escapeHtmlAttribute } from '../code-span.js';
import { andList } from './change-line.js';
import {
  SECTION_END,
  WHERE_LINE,
  decodeSectionMeta,
  isSectionMetaLine,
  type SectionCopy,
  type SectionMeta,
} from './section-meta.js';
import type { BlockLayout, ReportBlock } from './sections.js';
import { presentationMaps, type RenderCtx } from './shared.js';

/**
 * One change = one section across pages (gap 4), done after rendering. Every page renders exactly
 * as it does without folding (crops, crop budgets, report.json); only the rendered Markdown, which
 * report.md, report.html and the PR comment are all built from, is folded. A later copy of a change
 * section folds into the first copy in render order when, minus its page label and crop image
 * references, it renders the same: the same lines (sentence, pairs, missing-crop reasons, captions,
 * Show the CSS) and the same section metadata (elements, pairs and their states, sizes, Where maps),
 * from the same findings (exact longhands and values, and which element's state changed which).
 * The one exception: an "Also in view" entry only the later copy has, naming a section of its own
 * page that stays shown, describes a crop no longer shown, so it does not keep the copies apart.
 * The kept copy gains an "On" line listing every page by its own section label.
 */

const ALSO_IN_VIEW = 'Also in view: ';
const IMAGE_ROW = '| <img ';

/** One rendered copy of a change section inside a page's block. */
type Copy = {
  page: { block: ReportBlock; surface: string };
  /** Lines `start` to `end` (inclusive) of the block: the blank line, heading, … , section end. */
  start: number;
  end: number;
  info: SectionCopy;
  /** The copy minus page label, crop references and "Also in view" lines. */
  shape: string;
  /** The "Also in view" entries after each pair (by the pair's position in the section). */
  alsoInView: Map<number, string[]>;
  /** Where a kept copy's "On" line goes: its own "On" line (replaced) or its last Where map (after). */
  onLine?: { at: number; replace: boolean };
};

export type FoldResult = {
  /** Sections folded into another page's copy. */
  sections: number;
  /** Elements of folded copies already counted on the kept copy (same path and own text). */
  duplicateElements: number;
  /** Missing-crop entries of folded copies: the kept copy's entry already counts the change. */
  gaps: Set<object>;
  /** The kept copies' missing-crop entries, with the pages of the folded copies' matching entries. */
  alsoOn: Map<object, string[]>;
  /** Downscaled crops of folded copies, which the report no longer shows. */
  downscaled: number;
  /** Each folded copy: the page block it left, the block of the copy that shows it, and whether an
   *  extra "Also in view" entry (naming a section of its own page) was set aside to fold it. */
  moves: Array<{ from: ReportBlock; into: ReportBlock; namedOnFrom: boolean }>;
  /** Page blocks left with nothing of their own: only their summary line can still list the page. */
  emptied: Set<ReportBlock>;
};

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The section's final metadata (pairs, Where maps and whole-page pairs attached) without its id and
 * image file names: every other field counts, including any added later.
 */
function metaShape(meta: SectionMeta): string {
  const files = new Set(['id', 'before', 'after', 'image']);
  return JSON.stringify(meta, (key, value: unknown) => (files.has(key) && typeof value === 'string' ? '' : value));
}

/**
 * A copy's lines with its page label and crop images masked only where they are: image sources and
 * destinations in pair rows and Where maps, and the page in its Where captions and "On" line; its
 * metadata compared whole; "Also in view" lines set aside with their entries.
 */
function shapeOf(ctx: RenderCtx, lines: string[], info: SectionCopy, meta: SectionMeta) {
  const prefix = escapeRegExp(escapeHtmlAttribute(ctx.img('crops/')));
  const images = [new RegExp(`(src=")${prefix}[^"]*(")`, 'g'), new RegExp(`(\\]\\()${prefix}[^)]*(\\))`, 'g')];
  const labels = [info.page, escapeHtmlAttribute(info.page)];
  const masked = (line: string) => {
    if (line === `_On ${info.page}_`) return '_On \0_';
    if (!line.startsWith(IMAGE_ROW) && !WHERE_LINE.test(line)) return line;
    const unpaged = WHERE_LINE.test(line) ? labels.reduce((t, l) => t.split(l).join('\0'), line) : line;
    return images.reduce((text, image) => text.replace(image, '$1crops/*$2'), unpaged);
  };
  const shape: string[] = [];
  const alsoInView = new Map<number, string[]>();
  let pairs = 0;
  for (const line of lines) {
    if (line.startsWith(IMAGE_ROW)) pairs++;
    if (line.startsWith(ALSO_IN_VIEW)) {
      alsoInView.set(pairs, line.slice(ALSO_IN_VIEW.length).split(/, (?=`)/));
      if (shape.at(-1) === '') shape.pop();
    } else shape.push(isSectionMetaLine(line) ? metaShape(meta) : masked(line));
  }
  return { shape: shape.join('\n'), alsoInView };
}

/** Where a kept copy's "On" line goes: its own "On" line (replaced), else after its last Where map. */
function onLineSlot(lines: string[], heading: number, end: number, page: string): Copy['onLine'] {
  const own = lines.indexOf(`_On ${page}_`, heading);
  if (own >= 0 && own <= end) return { at: own, replace: true };
  let where = -1;
  for (let i = heading; i <= end; i++) if (WHERE_LINE.test(lines[i])) where = i;
  return where >= 0 ? { at: where, replace: false } : undefined;
}

function copyAt(
  ctx: RenderCtx,
  page: { block: ReportBlock; surface: string },
  heading: number,
  byId: Map<string, SectionCopy>,
): Copy | undefined {
  const lines = page.block.full;
  const meta = isSectionMetaLine(lines[heading + 1] ?? '') ? decodeSectionMeta(lines[heading + 1]) : null;
  const info = meta ? byId.get(meta.id) : undefined;
  const end = lines.indexOf(SECTION_END, heading);
  if (!meta || !info?.paths.length || end < 0) return undefined;
  const { shape, alsoInView } = shapeOf(ctx, lines.slice(heading, end + 1), info, meta);
  const start = lines[heading - 1] === '' ? heading - 1 : heading;
  const onLine = onLineSlot(lines, heading, end, info.page);
  return { page, start, end, info, shape, alsoInView, ...(onLine ? { onLine } : {}) };
}

/** Every change section copy, in render order, read from the final rendered blocks. */
function copiesIn(ctx: RenderCtx, pages: Array<{ block: ReportBlock; surface: string }>): Copy[] {
  const byId = new Map(
    [...(ctx.sections?.copies ?? [])].map(([index, info]) => [ctx.sections!.metas[index].id, info] as const),
  );
  return pages.flatMap((page) =>
    page.block.full.flatMap((line, i) => {
      const copy = line.startsWith('### ') ? copyAt(ctx, page, i, byId) : undefined;
      return copy ? [copy] : [];
    }),
  );
}

/**
 * The "Also in view" entries only the later copy has, compared as multisets per pair (an entry the
 * later copy lists once more is an extra entry), or null when the kept copy has an entry the later
 * one lacks (a missing entry keeps the copies apart).
 */
function extraEntries(kept: Copy, later: Copy): string[] | null {
  const extra: string[] = [];
  for (const at of new Set([...kept.alsoInView.keys(), ...later.alsoInView.keys()])) {
    const left = (later.alsoInView.get(at) ?? []).slice();
    for (const entry of kept.alsoInView.get(at) ?? []) {
      const i = left.indexOf(entry);
      if (i < 0) return null;
      left.splice(i, 1);
    }
    for (const entry of left) extra.push(entry);
  }
  return extra;
}

/** The section an "Also in view" entry names: its title in parentheses, last. */
const namedTitle = (entry: string): string | undefined => /\(([^()]+)\)$/.exec(entry)?.[1];

/**
 * Whether every extra entry names exactly one section on the later copy's own page and that
 * section stays shown (it is not folded away). An entry whose title more than one section has is
 * not proven to name a shown section. Exported for direct tests of the rule.
 */
export function extrasStayShown(extras: string[], pageTitles: Array<{ title: string; folded: boolean }>): boolean {
  return extras.every((entry) => {
    const title = namedTitle(entry);
    const named = pageTitles.filter((section) => section.title === title);
    return named.length === 1 && !named[0].folded;
  });
}

/** Each section heading on a page, and whether it is a copy folded away. */
function titlesOn(page: Copy['page'], folded: Set<Copy>, copies: Copy[]) {
  return page.block.full.flatMap((line, i) => {
    if (!line.startsWith('### ')) return [];
    const copy = copies.find((c) => c.page === page && c.start <= i && i <= c.end);
    return [{ title: line.slice(4), folded: Boolean(copy && folded.has(copy)) }];
  });
}

/** Folds whose extra "Also in view" entries all name sections still shown, to a fixed point. */
function settleFolds(candidates: Map<Copy, { kept: Copy; extras: string[] }>, copies: Copy[]) {
  const folds = new Map(candidates);
  for (let changed = true; changed;) {
    changed = false;
    const folded = new Set(folds.keys());
    for (const [later, { extras }] of folds) {
      if (extrasStayShown(extras, titlesOn(later.page, folded, copies))) continue;
      folds.delete(later);
      changed = true;
    }
  }
  return folds;
}

function identities(ctx: RenderCtx, copy: Copy): string[] {
  const maps = presentationMaps(ctx, copy.info.surface);
  return copy.info.paths.map(
    (p) => `${p}\0${(maps[1].elements[p] ?? maps[0].elements[p])?.text?.replace(/\s+/g, ' ').trim() ?? ''}`,
  );
}

/** Each later copy that renders as an earlier kept copy does, with its extra "Also in view" entries. */
function candidateFolds(copies: Copy[]): Map<Copy, { kept: Copy; extras: string[] }> {
  const kept: Copy[] = [];
  const candidates = new Map<Copy, { kept: Copy; extras: string[] }>();
  const reasons = (copy: Copy) => JSON.stringify(copy.info.gaps.map((gap) => gap.reason).sort());
  const same = (k: Copy, copy: Copy) =>
    Boolean(k.onLine) &&
    k.page !== copy.page &&
    k.shape === copy.shape &&
    k.info.findings === copy.info.findings &&
    reasons(k) === reasons(copy);
  for (const copy of copies) {
    const match = kept
      .filter((k) => same(k, copy))
      .map((k) => ({ kept: k, extras: extraEntries(k, copy) }))
      .find((m): m is { kept: Copy; extras: string[] } => m.extras !== null);
    if (match) candidates.set(copy, match);
    else kept.push(copy);
  }
  return candidates;
}

/**
 * Each kept copy's missing-crop entries with the pages of its folded copies' entries for the same
 * reason (copies fold only when those reasons match), so the line still names every page.
 */
function gapPages(folds: Map<Copy, { kept: Copy }>): Map<object, string[]> {
  const pages = new Map<object, string[]>();
  for (const [later, { kept }] of folds) {
    const open = kept.info.gaps.slice();
    for (const gap of later.info.gaps) {
      const at = open.findIndex((candidate) => candidate.reason === gap.reason);
      if (at < 0) continue;
      const [match] = open.splice(at, 1);
      pages.set(match, [...(pages.get(match) ?? []), gap.where]);
    }
  }
  return pages;
}

/** Elements of the later copies already counted on the kept copy or an earlier later copy. */
function duplicates(ctx: RenderCtx, into: Copy, later: Copy[]): number {
  const seen = new Set(identities(ctx, into));
  let count = 0;
  for (const id of later.flatMap((copy) => identities(ctx, copy))) {
    if (seen.has(id)) count++;
    seen.add(id);
  }
  return count;
}

type Edits = Map<ReportBlock, { drop: Set<number>; lines: Map<number, string[]> }>;

function editsOf(edits: Edits, block: ReportBlock) {
  let e = edits.get(block);
  if (!e) edits.set(block, (e = { drop: new Set(), lines: new Map() }));
  return e;
}

/** Apply each block's edits at once, so no line index moves under another edit; returns emptied blocks. */
function applyEdits(edits: Edits): Set<ReportBlock> {
  const emptied = new Set<ReportBlock>();
  for (const [block, { drop, lines }] of edits) {
    const next = block.full.flatMap((line, i) => (drop.has(i) ? [] : (lines.get(i) ?? [line])));
    block.full.length = 0;
    // A page whose every section folded keeps an empty block and its summary. The kept copy is the
    // first in render order, so its block comes first: past the budget, cutting it cuts this one too.
    if (next.some(Boolean)) for (const line of next) block.full.push(line);
    else emptied.add(block);
  }
  return emptied;
}

/**
 * Fold change sections identical across pages into the first copy, in the page blocks' rendered
 * Markdown. A page whose sections all fold keeps an empty block with its summary line.
 */
export function foldAcrossPages(ctx: RenderCtx, pages: Array<{ block: ReportBlock; surface: string }>): FoldResult {
  const copies = copiesIn(ctx, pages);
  const folds = settleFolds(candidateFolds(copies), copies);
  const byKept = new Map<Copy, Copy[]>();
  for (const [later, { kept: into }] of folds) byKept.set(into, [...(byKept.get(into) ?? []), later]);
  const edits: Edits = new Map();
  let duplicateElements = 0;
  for (const [into, later] of byKept) {
    const on = `_On ${andList([into, ...later].map((c) => c.info.page))}_`;
    const { at, replace } = into.onLine!;
    editsOf(edits, into.page.block).lines.set(at, replace ? [on] : [into.page.block.full[at], '', on]);
    duplicateElements += duplicates(ctx, into, later);
    for (const copy of later) for (let i = copy.start; i <= copy.end; i++) editsOf(edits, copy.page.block).drop.add(i);
  }
  const emptied = applyEdits(edits);
  const folded = [...folds.keys()];
  return {
    sections: folds.size,
    duplicateElements,
    gaps: new Set(folded.flatMap((copy) => copy.info.gaps)),
    alsoOn: gapPages(folds),
    downscaled: folded.reduce((n, copy) => n + copy.info.downscaled, 0),
    moves: [...folds].map(([later, { kept: into, extras }]) => ({
      from: later.page.block,
      into: into.page.block,
      namedOnFrom: extras.length > 0,
    })),
    emptied,
  };
}

const shown: Record<BlockLayout, number> = { dropped: 0, summary: 1, full: 2 };

/**
 * Whether the folded report, laid out within the byte budget, still shows everything the unfolded
 * report laid out with the same budget shows (gap 4: a fold never hides a page or change main shows):
 * - every block is shown at least as fully as unfolded; a page block the fold emptied is still listed,
 *   by its summary line or by the full blocks that now show its sections;
 * - a section shown in full unfolded is shown in full where it was folded to;
 * - a section an ignored "Also in view" entry names, on the folded copy's own page, is shown in full.
 * `indexOf` gives a block's position in the queue, the same in both layouts.
 */
export function foldKeepsWhatMainShows(
  fold: Pick<FoldResult, 'moves' | 'emptied'>,
  indexOf: (block: ReportBlock) => number,
  folded: readonly BlockLayout[],
  unfolded: readonly BlockLayout[],
): boolean {
  const at = (layout: readonly BlockLayout[], block: ReportBlock) => layout[indexOf(block)];
  const movesFrom = (block: ReportBlock) => fold.moves.filter((move) => move.from === block);
  const emptiedListed = (block: ReportBlock) =>
    at(folded, block) === 'summary' || movesFrom(block).every((move) => at(folded, move.into) === 'full');
  const blocksKept = unfolded.every((was, i) => {
    const block = fold.moves.find((move) => indexOf(move.from) === i)?.from;
    if (block && fold.emptied.has(block)) return was === 'dropped' || emptiedListed(block);
    return shown[folded[i]] >= shown[was];
  });
  return (
    blocksKept &&
    fold.moves.every(
      (move) =>
        (at(unfolded, move.from) !== 'full' || at(folded, move.into) === 'full') &&
        (!move.namedOnFrom || at(folded, move.from) === 'full'),
    )
  );
}
