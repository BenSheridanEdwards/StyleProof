import { escapeHtmlAttribute } from '../code-span.js';
import { andList, subjectPhrase } from './change-line.js';
import {
  SECTION_END,
  WHERE_LINE,
  decodeSectionMeta,
  encodeSectionMeta,
  isImagePairRow,
  isSectionMetaLine,
  keepShownLabels,
  shownLine,
  type SectionCopy,
  type SectionMeta,
} from './section-meta.js';
import { plural, sectionNoun, textNoun, type SectionSubject } from './section-title.js';
import type { ChromeBanner, FoldPage, ReportBlock } from './sections.js';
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
 * The kept copy gains an "On" line listing every page by its own section label, then a "Shown on"
 * line naming the one page its Where maps and crop pairs show (#1544).
 *
 * Then the same change on different elements (#1512): sections on different pages whose elements
 * are all different, but whose change is the same (exact longhands and values, states, size
 * change, sentence apart from the elements, CSS, crop states and missing-crop reasons) fold into
 * the first, which keeps every page's crops, Where maps and "Also in view" entries, each page's
 * together under a "Shown on" line naming that page, and is named for every kind of element
 * (foldDifferentElements).
 *
 * Both run across the shared-chrome tier too (#1543), which only adds to the folds made without it:
 * both first run on the pages' own sections alone, exactly as with no chrome group. Then sections
 * that render the same fold together once, into a group's member if one holds it, else into the
 * section most of them can join, chrome first on a tie (withChromeCopies); and a chrome section joins the group of different
 * elements of its change when the group stays valid with it (withChrome). A section is on every page
 * of its group, chrome or not. A fold of different elements with a chrome section goes outside the
 * chrome tier (hostOf), and the chrome banner is redrawn for what the chrome tier then shows
 * (rebanner).
 */

const ALSO_IN_VIEW = 'Also in view: ';
const IMAGE_ROW = '| <img ';

/** One rendered copy of a change section inside a page's block. */
type Copy = {
  page: FoldPage;
  /** Lines `start` to `end` (inclusive) of the block: the blank line, heading, … , section end. */
  start: number;
  heading: number;
  end: number;
  info: SectionCopy;
  meta: SectionMeta;
  /** The copy minus page label, crop references and "Also in view" lines. */
  shape: string;
  /** The "Also in view" entries after each pair (by the pair's position in the section). */
  alsoInView: Map<number, string[]>;
  /** Where a kept copy's "On" line goes: its own "On" line (replaced) or its first Where map (before). */
  onLine?: { at: number; replace: boolean };
  /** Its position in render order among every copy. */
  order: number;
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
  /** Of `sections`, those folded as the same change on different elements (#1512). */
  differentElements: number;
};

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every page a copy is on: each page of its block's group, chrome or not (#1543). */
const pagesOf = (copy: Copy): string[] => copy.page.labels;

/** Every surface a copy is on. */
const surfacesOf = (copy: Copy): string[] => copy.page.surfaces;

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

/**
 * Where a kept copy's "On" line goes: its own "On" line (replaced), else before its first Where
 * map, so the page label of its images follows it (#1544).
 */
function onLineSlot(lines: string[], heading: number, end: number, page: string): Copy['onLine'] {
  const own = lines.indexOf(`_On ${page}_`, heading);
  if (own >= 0 && own <= end) return { at: own, replace: true };
  for (let i = heading; i <= end; i++) if (WHERE_LINE.test(lines[i])) return { at: i, replace: false };
  return undefined;
}

function copyAt(ctx: RenderCtx, page: FoldPage, heading: number, byId: Map<string, SectionCopy>): Copy | undefined {
  const lines = page.block.full;
  const meta = isSectionMetaLine(lines[heading + 1] ?? '') ? decodeSectionMeta(lines[heading + 1]) : null;
  const info = meta ? byId.get(meta.id) : undefined;
  const end = lines.indexOf(SECTION_END, heading);
  if (!meta || !info?.paths.length || end < 0) return undefined;
  const { shape, alsoInView } = shapeOf(ctx, lines.slice(heading, end + 1), info, meta);
  const start = lines[heading - 1] === '' ? heading - 1 : heading;
  const onLine = onLineSlot(lines, heading, end, info.page);
  return { page, start, heading, end, info, meta, shape, alsoInView, ...(onLine ? { onLine } : {}), order: 0 };
}

/** Every change section copy, in render order, read from the final rendered blocks. */
function copiesIn(ctx: RenderCtx, pages: FoldPage[]): Copy[] {
  const byId = new Map(
    [...(ctx.sections?.copies ?? [])].map(([index, info]) => [ctx.sections!.metas[index].id, info] as const),
  );
  const copies = pages.flatMap((page) =>
    page.block.full.flatMap((line, i) => {
      const copy = line.startsWith('### ') ? copyAt(ctx, page, i, byId) : undefined;
      return copy ? [copy] : [];
    }),
  );
  copies.forEach((copy, i) => (copy.order = i));
  return copies;
}

/** Copies in render order. */
const byOrder = (a: Copy, b: Copy): number => a.order - b.order;

/** Every page of the copies, in render order: each copy's group's pages in the group's order. */
const pagesInOrder = (copies: Copy[]): string[] => copies.slice().sort(byOrder).flatMap(pagesOf);

/**
 * The "Also in view" entries only the later copy has, compared as multisets per pair (an entry the
 * later copy lists once more is an extra entry), or null when the kept copy has an entry the later
 * one lacks (a missing entry keeps the copies apart).
 */
function extraEntries(kept: Copy, later: Copy): string[] | null {
  const { extras, keptExtras } = entriesApart(kept, later);
  return keptExtras.length ? null : extras;
}

/**
 * The "Also in view" entries only one of two copies has, compared as multisets per pair, either way
 * round: `extras` only the later copy has, `keptExtras` only the kept copy has (#1543).
 */
function entriesApart(kept: Copy, later: Copy): { extras: string[]; keptExtras: string[] } {
  const extras: string[] = [];
  const keptExtras: string[] = [];
  for (const at of new Set([...kept.alsoInView.keys(), ...later.alsoInView.keys()])) {
    const left = (later.alsoInView.get(at) ?? []).slice();
    for (const entry of kept.alsoInView.get(at) ?? []) {
      const i = left.indexOf(entry);
      if (i < 0) keptExtras.push(entry);
      else left.splice(i, 1);
    }
    for (const entry of left) extras.push(entry);
  }
  return { extras, keptExtras };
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
      // An exact duplicate (no extra entry) has nothing to check: skip the page's titles entirely.
      if (!extras.length || extrasStayShown(extras, titlesOn(later.page, folded, copies))) continue;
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

const reasons = (copy: Copy) => JSON.stringify(copy.info.gaps.map((gap) => gap.reason).sort());

/** Whether a later copy renders as a kept copy does, on another page, from the same findings. */
const same = (k: Copy, copy: Copy): boolean =>
  Boolean(k.onLine) &&
  k.page !== copy.page &&
  k.shape === copy.shape &&
  k.info.findings === copy.info.findings &&
  reasons(k) === reasons(copy);

/**
 * Each later copy's fold: the copy it folds into, its "Also in view" entries the kept copy lacks,
 * and (chrome-tier joins only, which compare both ways) the kept copy's entries it lacks.
 */
type Folds = Map<Copy, { kept: Copy; extras: string[]; keptExtras?: string[] }>;

/** Each later copy that renders as an earlier kept copy does, with its extra "Also in view" entries. */
function candidateFolds(copies: Copy[]): Folds {
  const kept: Copy[] = [];
  const candidates: Folds = new Map();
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

/** Apply each block's edits at once, so no line index moves under another edit. */
function applyEdits(edits: Edits): void {
  for (const [block, { drop, lines }] of edits) {
    const next = block.full.flatMap((line, i) => (drop.has(i) ? [] : (lines.get(i) ?? [line])));
    block.full.length = 0;
    // A page whose every section folded keeps an empty block and its summary. The kept copy is the
    // first in render order, so its block comes first: past the budget, cutting it cuts this one too.
    if (next.some(Boolean)) for (const line of next) block.full.push(line);
  }
}

/** A section left after the identical-copy fold, with the copies folded into it and every page it is on. */
type Unit = { copy: Copy; folded: Copy[]; pages: string[]; parts: Parts; title: string };

/** A section's parts after its sentence: Where maps, crop pairs (with notes) and its CSS to the section end. */
type Parts = { place: string[]; pairs: string[]; tail: string[] };

const SHOW_CSS = '<summary>Show the CSS</summary>';

/** Where a section's Show the CSS fold opens, from line `from`; its end line when it has none. */
function cssAt(lines: string[], from: number, end: number): number {
  let css = from;
  while (css < end && !(lines[css] === '<details>' && lines[css + 1] === SHOW_CSS)) css++;
  return css;
}

/** Whether a section's lines show an image: a Where map or a crop pair. */
const showsImage = (lines: string[]): boolean => lines.some((line) => WHERE_LINE.test(line) || isImagePairRow(line));

/**
 * The label heading a page's group in a section folded across pages (#1544): the page its Where
 * maps and crop pairs show. Every group that holds anything gets one here; keepShownLabels then
 * keeps it only over a group that shows an image, and turns any other group's notes into lines
 * that name its page.
 */
const pageLabel = (page: string, group: string[]): string[] => (group.some(Boolean) ? ['', shownLine(page)] : []);

/** A copy split into its parts, or undefined when it is not laid out as a change section is. */
function partsOf(copy: Copy): Parts | undefined {
  const lines = copy.page.block.full;
  const sentence = copy.heading + 3;
  if (lines[copy.heading + 2] !== '' || sentence >= copy.end) return undefined;
  const own = `_On ${copy.info.page}_`;
  const place: string[] = [];
  let i = sentence + 1;
  for (; i + 1 < copy.end && lines[i] === '' && (WHERE_LINE.test(lines[i + 1]) || lines[i + 1] === own); i += 2)
    if (lines[i + 1] !== own) place.push('', lines[i + 1]);
  const css = cssAt(lines, i, copy.end);
  const tail = css < copy.end && css > i && lines[css - 1] === '' ? css - 1 : css;
  return { place, pairs: lines.slice(i, tail), tail: lines.slice(tail, copy.end + 1) };
}

/**
 * The crop pairs masked and their "Also in view" lines left out (each page keeps its own): what is
 * left, state labels and notes, must be the same on every page.
 */
function skeleton(lines: string[]): string[] {
  const kept: string[] = [];
  for (const line of lines) {
    if (!line.startsWith(ALSO_IN_VIEW)) kept.push(isImagePairRow(line) ? '\u0001' : line);
    else if (kept.at(-1) === '') kept.pop();
  }
  return kept;
}

/** What must be the same for two sections to fold as one change on different elements. */
function changeKey(unit: Pick<Unit, 'copy' | 'parts'>): string | undefined {
  const { info, meta } = unit.copy;
  if (!info.change || !info.subject) return undefined;
  return JSON.stringify([
    info.change.sentence,
    info.change.key,
    info.gaps.map((gap) => gap.reason).sort(),
    meta.pairs.map((pair) => pair.state),
    meta.pages.map((page) => page.state),
    skeleton(unit.parts.pairs),
    unit.parts.tail,
  ]);
}

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The folded section's title and the elements its sentence names, every kind of element by name:
 * "Get started and Choose buttons", "the Get started button and both Choose buttons". Elements of
 * one kind on several pages count together ("all 4 nav links").
 */
function foldedNames(subjects: SectionSubject[]): { title: string; who: string } {
  const kinds = new Map<string, SectionSubject>();
  for (const subject of subjects) {
    const noun = sectionNoun(subject);
    const seen = kinds.get(noun);
    kinds.set(
      noun,
      seen
        ? {
            ...seen,
            texts: [...seen.texts, ...subject.texts],
            count: seen.count + subject.count,
            sameSelectorCount: seen.sameSelectorCount + subject.sameSelectorCount,
          }
        : subject,
    );
  }
  const all = [...kinds];
  const who = andList(all.map(([noun, subject]) => subjectPhrase(subject, noun)));
  const named = all.map(([, subject]) => textNoun(subject));
  const tag = named[0]?.noun;
  const title = named.every((n) => n !== null && n.noun === tag)
    ? `${andList(named.map((n) => n!.text))} ${plural(tag!)}`
    : andList(all.map(([noun, subject]) => (subject.count > 1 ? plural(noun) : noun)));
  return { title: capitalise(title), who };
}

/** An "Also in view" line with each entry naming a renamed section naming it by its new title. */
function renamed(line: string, names: Map<string, string> | undefined): string {
  if (!names?.size || !line.startsWith(ALSO_IN_VIEW)) return line;
  const entries = line.slice(ALSO_IN_VIEW.length).split(/, (?=`)/);
  return `${ALSO_IN_VIEW}${entries
    .map((entry) => {
      for (const [from, to] of names)
        if (entry.endsWith(` (${from})`)) return `${entry.slice(0, entry.length - from.length - 2)}(${to})`;
      return entry;
    })
    .join(', ')}`;
}

/** The kept section's metadata with every page's elements, crop pairs, Where maps and whole pages. */
function mergedMeta(metas: SectionMeta[]): SectionMeta {
  let offset = 0;
  const where = metas.flatMap((meta) => {
    const rest = meta.pages.findIndex((page) => page.state === 'rest');
    const at = rest < 0 ? -1 : offset + rest;
    offset += meta.pages.length;
    return meta.where.map((map) => ({ ...map, rest: at }));
  });
  return {
    ...metas[0],
    paths: metas.flatMap((meta) => meta.paths),
    more: metas.reduce((n, meta) => n + meta.more, 0),
    pairs: metas.flatMap((meta) => meta.pairs),
    where,
    pages: metas.flatMap((meta) => meta.pages),
  };
}

/** Headings on a block, by title. */
function headingCounts(block: ReportBlock): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of block.full)
    if (line.startsWith('### ')) counts.set(line.slice(4), (counts.get(line.slice(4)) ?? 0) + 1);
  return counts;
}

/** Sections whose change key matches, in render order of their first. */
function byChange(units: Unit[]): Unit[][] {
  const byKey = new Map<string, Unit[]>();
  for (const unit of units) {
    const key = changeKey(unit);
    if (key === undefined) continue;
    const list = byKey.get(key);
    if (list) list.push(unit);
    else byKey.set(key, [unit]);
  }
  return [...byKey.values()];
}

/** Every copy a unit stands for: the section shown and the identical copies folded into it. */
const copiesOf = (unit: Unit): Copy[] => [unit.copy, ...unit.folded];

/** Whether the sections are on pages none of the others is on and share no element path. */
function apart(group: Unit[]): boolean {
  const blocks = group.flatMap((unit) => copiesOf(unit).map((copy) => copy.page.block));
  const paths = group.flatMap((unit) => unit.copy.info.paths);
  return new Set(blocks).size === blocks.length && new Set(paths).size === paths.length;
}

type Group = { units: Unit[]; title: string; who: string };

/**
 * Groups of sections that are the same change on different elements on different pages, each
 * with its title. A group folds only when its sections are apart, each renamed section is the only
 * one with its title on its page, and the new title is no other section's there; otherwise none of
 * it folds.
 */
function differentElementGroups(units: Unit[], titles: Titles): Group[] {
  const groups: Group[] = [];
  for (const group of byChange(units)) {
    if (group.length < 2 || !apart(group)) continue;
    const { title, who } = foldedNames(group.map((unit) => unit.copy.info.subject!));
    if (!group.every((unit) => titles.clear(copiesOf(unit), unit.title, title))) continue;
    for (const unit of group) titles.retitle(copiesOf(unit), unit.title, title);
    groups.push({ units: group, title, who });
  }
  return groups;
}

/** Each page's section titles as folding renames them. */
type Titles = {
  /** Whether a section's copies, titled `from` now, can be titled `to`: `from` is unique on each page and `to` no other section's. */
  clear: (copies: Copy[], from: string, to: string) => boolean;
  retitle: (copies: Copy[], from: string, to: string) => void;
};

function titleBook(): Titles {
  const titles = new Map<ReportBlock, Map<string, number>>();
  const titlesOf = (copy: Copy) => {
    const block = copy.page.block;
    if (!titles.has(block)) titles.set(block, headingCounts(block));
    return titles.get(block)!;
  };
  return {
    clear: (copies, from, to) =>
      !/[()]/.test(to) &&
      copies.every((copy) => {
        const counts = titlesOf(copy);
        return counts.get(from) === 1 && (to === from || !counts.get(to));
      }),
    retitle: (copies, from, to) => {
      for (const copy of copies) {
        titlesOf(copy).delete(from);
        titlesOf(copy).set(to, 1);
      }
    },
  };
}

/**
 * The groups folded without the chrome tier, each chrome section added to the group of its change
 * when the group stays valid with it (#1543): its sections apart and every title clear. A chrome
 * section that would make a group invalid stays out, and the group folds without it, so every group
 * folded without the chrome tier folds with the same sections, plus chrome ones. For a change with
 * no such group, chrome sections join the pages' own sections of that change on the same terms, and
 * fold once there are two.
 */
function withChrome(groups: Group[], own: Unit[], chrome: Unit[], titles: Titles): Group[] {
  const order = new Map([...chrome, ...own].map((unit, i) => [unit, i]));
  const byKey = byChangeKey(groups, own);
  const out = groups.slice();
  for (const unit of chrome) {
    const key = changeKey(unit);
    if (key === undefined) continue;
    const entry = byKey.get(key) ?? { units: [] };
    byKey.set(key, entry);
    const next = entry.units.concat(unit).sort((a, b) => order.get(a)! - order.get(b)!);
    const group = joined(entry, next, titles);
    if (!group) continue;
    if (entry.group) out[out.indexOf(entry.group)] = group;
    else if (group.units.length > 1) out.push(group);
    entry.units = next;
    if (group.units.length > 1) entry.group = group;
  }
  return out;
}

type Pending = { units: Unit[]; group?: Group };

/** Per change: its group folded without the chrome tier, else the pages' own sections of it. */
function byChangeKey(groups: Group[], own: Unit[]): Map<string, Pending> {
  const byKey = new Map<string, Pending>();
  for (const group of groups) byKey.set(changeKey(group.units[0])!, { units: group.units, group });
  for (const unit of own) {
    const key = changeKey(unit);
    if (key === undefined) continue;
    const entry = byKey.get(key) ?? { units: [] };
    byKey.set(key, entry);
    if (!entry.group) entry.units.push(unit);
  }
  return byKey;
}

/**
 * The group `next` makes, retitled, when it stays valid: its sections apart and, once there are two,
 * every title clear. A single section is kept as it is until another joins it. Undefined otherwise.
 */
function joined(entry: Pending, next: Unit[], titles: Titles): Group | undefined {
  if (!apart(next)) return undefined;
  if (next.length < 2) return { units: next, title: next[0].title, who: '' };
  const current = (u: Unit) => (entry.group?.units.includes(u) ? entry.group.title : u.title);
  const { title, who } = foldedNames(next.map((u) => u.copy.info.subject!));
  if (!next.every((u) => titles.clear(copiesOf(u), current(u), title))) return undefined;
  for (const u of next) titles.retitle(copiesOf(u), current(u), title);
  return { units: next, title, who };
}

/** Each page's renamed sections: old title to new. */
function renames(groups: Group[]): Map<ReportBlock, Map<string, string>> {
  const names = new Map<ReportBlock, Map<string, string>>();
  for (const { units, title } of groups)
    for (const unit of units.filter((u) => u.title !== title))
      for (const copy of copiesOf(unit)) {
        if (!names.has(copy.page.block)) names.set(copy.page.block, new Map());
        names.get(copy.page.block)!.set(unit.title, title);
      }
  return names;
}

/**
 * The section a group folds into. A shared-chrome section folds with a section outside the chrome
 * tier there, never the other way: an element only some pages render is not chrome, so a folded
 * section with one is never shown under the chrome banner (#1543). Otherwise the first.
 */
const hostOf = (units: Unit[]): Unit => units.find((unit) => !unit.copy.page.chrome) ?? units[0];

/** The folded section's lines, in place of the host section's. */
function foldedSection({ units, title, who }: Group, names: Map<ReportBlock, Map<string, string>>): string[] {
  const [kept] = units;
  const host = hostOf(units);
  const of = (unit: Unit, part: string[]) => part.map((line) => renamed(line, names.get(unit.copy.page.block)));
  const groups = units.map((unit) => [...unit.parts.place, ...of(unit, unit.parts.pairs)]);
  return [
    ...host.copy.page.block.full.slice(host.copy.start, host.copy.heading),
    `### ${title}`,
    encodeSectionMeta(mergedMeta(units.map((unit) => unit.copy.meta))),
    '',
    kept.copy.info.change!.sentence.replace(/\0/g, (_, at: number) => (at === 0 ? capitalise(who) : who)),
    '',
    `_On ${andList(pagesInOrder(units.flatMap(copiesOf)))}_`,
    // Each page's Where maps with its own crop pairs, under the label of that page (#1544).
    ...groups.flatMap((group, i) => [...pageLabel(units[i].copy.info.page, group), ...group]),
    ...of(host, host.parts.tail),
  ];
}

/**
 * A later section's missing-crop entries fold into the kept one's for the same reason, which then
 * names their pages. Returns the entries folded away.
 */
function foldGaps(kept: Unit, later: Unit, alsoOn: Map<object, string[]>): object[] {
  const open = kept.copy.info.gaps.slice();
  return later.copy.info.gaps.flatMap((gap) => {
    const at = open.findIndex((candidate) => candidate.reason === gap.reason);
    if (at < 0) return [];
    const [match] = open.splice(at, 1);
    alsoOn.set(match, [...(alsoOn.get(match) ?? []), gap.where, ...(alsoOn.get(gap) ?? [])]);
    alsoOn.delete(gap);
    return [gap];
  });
}

/** Every other "Also in view" line naming a renamed section on its page names its new title. */
function renameElsewhere(names: Map<ReportBlock, Map<string, string>>, edits: Edits): void {
  for (const [block, map] of names) {
    const e = editsOf(edits, block);
    block.full.forEach((line, i) => {
      const next = renamed(line, map);
      if (next !== line && !e.drop.has(i) && !e.lines.has(i)) e.lines.set(i, [next]);
    });
  }
}

/** Drop lines `start` to `end` of a copy's block. */
function dropCopy(edits: Edits, copy: Copy, from = copy.start): void {
  for (let i = from; i <= copy.end; i++) editsOf(edits, copy.page.block).drop.add(i);
}

/**
 * Fold the same change on different elements across pages (#1512) into the first section in render
 * order outside the chrome tier, else the first (hostOf): one title and sentence naming every kind
 * of element, every page's Where maps, crop pairs and "Also in view" entries, the CSS once, and an
 * "On" line naming every page. "Also in view" entries naming a renamed section name its new title. Returns the sections folded away and the
 * missing-crop entries they counted, which the kept section's entries now name the pages of, and the
 * surfaces of the sections that joined a chrome section.
 */
function foldDifferentElements(
  groups: Group[],
  edits: Edits,
  alsoOn: Map<object, string[]>,
): { sections: number; gaps: object[]; joined: string[]; chrome: Set<Copy> } {
  const names = renames(groups);
  const out = { sections: 0, gaps: [] as object[], joined: [] as string[], chrome: new Set<Copy>() };
  for (const group of groups) foldGroup(group, names, edits, alsoOn, out);
  renameElsewhere(names, edits);
  return out;
}

/**
 * Fold one group into its host (hostOf), adding to `out` the sections folded away, their
 * missing-crop entries, the surfaces of sections that joined a chrome host, and the chrome sections
 * moved out of the chrome tier.
 */
function foldGroup(
  group: Group,
  names: Map<ReportBlock, Map<string, string>>,
  edits: Edits,
  alsoOn: Map<object, string[]>,
  out: { sections: number; gaps: object[]; joined: string[]; chrome: Set<Copy> },
): void {
  const host = hostOf(group.units);
  const later = group.units.filter((unit) => unit !== host);
  editsOf(edits, host.copy.page.block).lines.set(host.copy.start, foldedSection(group, names));
  dropCopy(edits, host.copy, host.copy.start + 1);
  for (const unit of later) {
    dropCopy(edits, unit.copy);
    for (const gap of foldGaps(host, unit, alsoOn)) out.gaps.push(gap);
    if (host.copy.page.chrome) for (const surface of copiesOf(unit).flatMap(surfacesOf)) out.joined.push(surface);
    else if (unit.copy.page.chrome) out.chrome.add(unit.copy);
  }
  out.sections += later.length;
}

/** In each folded block, a page's label stays only over a group that shows an image; another group's notes name its page (#1544). */
function keepLabels(blocks: Iterable<ReportBlock>): void {
  for (const block of blocks) {
    const lines = keepShownLabels(block.full, (line) => showsImage([line]));
    block.full.length = 0;
    for (const line of lines) block.full.push(line);
  }
}

/** Whether a block shows anything past its first `from` lines. */
const shows = (block: ReportBlock, from = 0): boolean => block.full.slice(from).some(Boolean);

/**
 * After folding, the shared-chrome banner counts the chrome groups still shown and every page their
 * sections are on, those of sections folded into them included (#1543). It moves to the first chrome
 * block still shown, or goes when none is. Unchanged when the fold left the chrome tier as it was.
 */
function rebanner(banner: ChromeBanner, pages: FoldPage[], joined: string[]): void {
  const chrome = pages.filter((page) => page.chrome);
  const own = banner.block.full.slice(0, banner.size);
  const live = chrome.filter((page) => shows(page.block, page.block === banner.block ? banner.size : 0));
  const groups = live.map((page, i) => (i === 0 ? page.surfaces.concat(joined) : page.surfaces));
  const next = groups.length ? banner.lines(groups) : [];
  const replace = (block: ReportBlock, lines: string[]) => {
    block.full.length = 0;
    for (const line of lines) block.full.push(line);
  };
  if (live[0]?.block === banner.block) {
    if (next.join('\n') !== own.join('\n')) replace(banner.block, next.concat(banner.block.full.slice(banner.size)));
    return;
  }
  const rest = banner.block.full.slice(banner.size);
  replace(banner.block, shows(banner.block, banner.size) ? rest : []);
  if (live[0]) replace(live[0].block, next.concat(live[0].block.full));
}

/** The sections left after identical copies fold, each with the copies folded into it. */
function unitsOf(copies: Copy[], folds: Folds): Unit[] {
  const byKept = keptBy(folds);
  return copies.flatMap((copy): Unit[] => {
    const parts = folds.has(copy) ? undefined : partsOf(copy);
    if (!parts) return [];
    const others = byKept.get(copy) ?? [];
    const pages = [copy, ...others].flatMap(pagesOf);
    return [{ copy, folded: others, pages, parts, title: copy.page.block.full[copy.heading].slice(4) }];
  });
}

/**
 * Each section left with every copy folded into it, a chrome copy that joined it included, and its
 * pages in render order. A section no chrome copy joined is as it was.
 */
function joinCopies(units: Unit[], byKept: Map<Copy, Copy[]>): void {
  for (const unit of units) {
    const others = byKept.get(unit.copy) ?? [];
    if (others.length === unit.folded.length) continue;
    unit.folded = others.slice().sort(byOrder);
    unit.pages = pagesInOrder([unit.copy, ...unit.folded]);
  }
}

/** Each kept copy with the copies folded into it, in render order. */
function keptBy(folds: Folds): Map<Copy, Copy[]> {
  const byKept = new Map<Copy, Copy[]>();
  for (const [later, { kept }] of folds) byKept.set(kept, [...(byKept.get(kept) ?? []), later]);
  return byKept;
}

/** What two copies that render the same share: `same` apart from their pages. */
const identity = (copy: Copy): string => JSON.stringify([copy.shape, copy.info.findings, reasons(copy)]);

/**
 * The identical folds with the chrome tier (#1543), which only add to those without it (`own`).
 * Sections are taken as without the chrome tier: each page's kept copy with the copies folded into
 * it, and each chrome copy alone. Sections that render the same form one class, and each class folds
 * once, whatever order the folds were found in (classJoins): into the member of a group of different
 * elements when it holds one, else into the first chrome section, each section that can join. A join
 * that would hide a section an "Also in view" entry of any fold names is dropped and barred, and the
 * classes fold again, until none is dropped (settleJoins), so every fold without the chrome tier
 * still holds.
 */
function withChromeCopies(copies: Copy[], own: Folds, groups: Group[], titles: Titles): Folds {
  const groupOf = new Map(groups.flatMap((group) => group.units.map((unit) => [unit.copy, group] as const)));
  const byKept = keptBy(own);
  const classes = new Map<string, Copy[][]>();
  for (const copy of copies.filter((c) => !own.has(c))) {
    const cluster = [copy, ...(byKept.get(copy) ?? [])];
    classes.set(identity(copy), [...(classes.get(identity(copy)) ?? []), cluster]);
  }
  const barred = new Map<Copy, Set<Copy>>();
  for (;;) {
    const { joins, into } = classJoins([...classes.values()], groupOf, titles, barred);
    const found = new Map([...joins].map(([head, join]) => [head, join.get(head)!.kept]));
    settleJoins(joins, own, copies);
    const dropped = [...found].filter(([head]) => !joins.has(head));
    for (const [head, host] of dropped) barred.set(head, new Set([...(barred.get(head) ?? []), host]));
    if (dropped.length) continue;
    return applyJoins(own, joins, into, titles);
  }
}

/** `own` with each join, its copies in render order; a section that joined a group takes its title. */
function applyJoins(own: Folds, joins: Map<Copy, Folds>, into: Map<Copy, Group>, titles: Titles) {
  const folds: Folds = new Map(own);
  // Re-added in render order, so each kept section's "On" line names its pages in order.
  const members = [...joins.values()].flatMap((join) => [...join]);
  for (const [member, fold] of members.sort(([a], [b]) => byOrder(a, b))) {
    folds.delete(member);
    folds.set(member, fold);
  }
  for (const [head, group] of into) titles.retitle([...joins.get(head)!.keys()], titleOf(head), group.title);
  return folds;
}

/**
 * Each class's joins, for classes with a chrome section: the class folds into its best host
 * (bestHost), and the sections left, while a chrome section is among them, take the next one.
 */
function classJoins(classes: Copy[][][], groupOf: Map<Copy, Group>, titles: Titles, barred: Map<Copy, Set<Copy>>) {
  const out = { joins: new Map<Copy, Folds>(), into: new Map<Copy, Group>() };
  const blocks = new Map<Group, Set<ReportBlock>>();
  for (const sections of classes) {
    let rest = sections;
    for (let pick = bestHost(rest, groupOf, { titles, barred, blocks }); pick;) {
      record(pick, out, blocks);
      const done = pick;
      rest = rest.filter((cluster) => cluster !== done.host && !done.joins.has(cluster));
      pick = rest.some((cluster) => cluster[0].page.chrome)
        ? bestHost(rest, groupOf, { titles, barred, blocks })
        : undefined;
    }
  }
  return out;
}

type HostPick = { host: Copy[]; group?: Group; used: Set<ReportBlock>; joins: Map<Copy[], Folds> };

function record(
  pick: HostPick,
  out: { joins: Map<Copy, Folds>; into: Map<Copy, Group> },
  blocks: Map<Group, Set<ReportBlock>>,
) {
  for (const [cluster, join] of pick.joins) {
    out.joins.set(cluster[0], join);
    if (pick.group) out.into.set(cluster[0], pick.group);
  }
  if (pick.group) blocks.set(pick.group, pick.used);
}

type HostArgs = { titles: Titles; barred: Map<Copy, Set<Copy>>; blocks: Map<Group, Set<ReportBlock>> };

/**
 * A class's host and the sections that join it. The section a group of different elements holds is
 * the only candidate, so the group stays as it is. Otherwise every section is tried, chrome sections
 * first, then the pages' own, each in render order, and the one that most sections can join wins
 * (the first on a tie), so which copy is chrome does not decide whether they fold. Only a fold the
 * chrome tier adds counts: the host or a joining section is chrome.
 */
function bestHost(rest: Copy[][], groupOf: Map<Copy, Group>, a: HostArgs): HostPick | undefined {
  if (!rest.some((cluster) => cluster[0].page.chrome)) return undefined;
  const member = rest.find((cluster) => groupOf.has(cluster[0]));
  const chrome = rest.filter((cluster) => cluster[0].page.chrome);
  const candidates = member ? [member] : [...chrome, ...rest.filter((cluster) => !cluster[0].page.chrome)];
  let best: HostPick | undefined;
  for (const host of candidates) {
    const pick = joinsInto(host, rest, groupOf.get(host[0]), a);
    const added = host[0].page.chrome || [...pick.joins.keys()].some((cluster) => cluster[0].page.chrome);
    if (added && pick.joins.size > (best?.joins.size ?? 0)) best = pick;
  }
  return best;
}

/** Every other section of the class that can join `host` (joinOf). */
function joinsInto(host: Copy[], rest: Copy[][], group: Group | undefined, a: HostArgs): HostPick {
  const kept = host[0];
  const used = new Set(group ? (a.blocks.get(group) ?? blocksOf(group)) : []);
  const joins = new Map<Copy[], Folds>();
  for (const cluster of rest) {
    if (cluster === host || a.barred.get(cluster[0])?.has(kept)) continue;
    const join = joinOf(cluster, kept, group && { group, used, titles: a.titles });
    if (join) joins.set(cluster, join);
  }
  return { host, ...(group ? { group } : {}), used, joins };
}

const blocksOf = (group: Group): Set<ReportBlock> =>
  new Set(group.units.flatMap((unit) => copiesOf(unit).map((copy) => copy.page.block)));

/**
 * A section's copies folded into `kept` when each renders as `kept` does, apart from page labels,
 * crop images and "Also in view" entries. Which copy is kept does not decide it: the entries only
 * one of them has are kept with the fold, and settleJoins drops it unless every section they name
 * stays shown. Into a group's member, also when the group stays on different pages (`used`, its
 * pages' blocks so far) and the section's title can become the group's.
 */
function joinOf(
  cluster: Copy[],
  kept: Copy,
  into?: { group: Group; used: Set<ReportBlock>; titles: Titles },
): Folds | undefined {
  if (!cluster.every((member) => same(kept, member))) return undefined;
  const extras = cluster.map((member) => entriesApart(kept, member));
  if (into) {
    if (cluster.some((copy) => into.used.has(copy.page.block))) return undefined;
    if (!into.titles.clear(cluster, titleOf(cluster[0]), into.group.title)) return undefined;
    for (const copy of cluster) into.used.add(copy.page.block);
  }
  return new Map(cluster.map((member, i) => [member, { kept, ...extras[i] }]));
}

const titleOf = (copy: Copy): string => copy.page.block.full[copy.heading].slice(4);

/**
 * Drop the chrome joins whose "Also in view" entries name a section folded away, and those on a page
 * where another fold's entries then would, to a fixed point. Dropping one only shows more sections.
 */
function settleJoins(joins: Map<Copy, Folds>, folds: Folds, copies: Copy[]): void {
  const holds = (later: Copy, extras: string[], folded: Set<Copy>) =>
    !extras.length || extrasStayShown(extras, titlesOn(later.page, folded, copies));
  for (let changed = true; changed;) {
    changed = false;
    const folded = new Set([...folds.keys(), ...[...joins.values()].flatMap((join) => [...join.keys()])]);
    const broken = new Set(
      [...folds].filter(([later, { extras }]) => !holds(later, extras, folded)).map(([l]) => l.page),
    );
    for (const [head, join] of joins) {
      const ok = [...join].every(
        ([member, { kept, extras, keptExtras = [] }]) =>
          holds(member, extras, folded) && holds(kept, keptExtras, folded) && !broken.has(member.page),
      );
      if (ok) continue;
      joins.delete(head);
      changed = true;
    }
  }
}

/**
 * Fold change sections identical across pages into the first copy, in the page blocks' rendered
 * Markdown, then, unless `differentElements` is false, the same change on different elements across
 * pages (foldDifferentElements). A page whose sections all fold keeps an empty block with its
 * summary line.
 */
export function foldAcrossPages(
  ctx: RenderCtx,
  pages: FoldPage[],
  { differentElements = true, banner }: { differentElements?: boolean; banner?: ChromeBanner } = {},
): FoldResult {
  const copies = copiesIn(ctx, pages);
  // Every fold without the chrome tier, exactly as it is made with no chrome group: the pages' own
  // sections only. The chrome tier then only adds to these (#1543).
  const own = copies.filter((copy) => !copy.page.chrome);
  const ownFolds = settleFolds(candidateFolds(own), own);
  const titles = titleBook();
  const ownUnits = unitsOf(own, ownFolds);
  const ownGroups = differentElements ? differentElementGroups(ownUnits, titles) : [];
  const folds = withChromeCopies(copies, ownFolds, ownGroups, titles);
  const byKept = keptBy(folds);
  joinCopies(ownUnits, byKept);
  const edits: Edits = new Map();
  let duplicateElements = 0;
  for (const [into, later] of byKept) {
    // Every page in render order: a page's section can keep chrome copies folded into it (#1543).
    const on = `_On ${andList(pagesInOrder([into, ...later]))}_`;
    const { at, replace } = into.onLine!;
    const lines = into.page.block.full;
    // Then the label of the page its Where maps and crop pairs show (#1544).
    const group = lines.slice(replace ? at + 1 : at, cssAt(lines, at, into.end));
    const head = [on, ...pageLabel(into.info.page, group)];
    editsOf(edits, into.page.block).lines.set(at, replace ? head : [...head, '', lines[at]]);
    duplicateElements += duplicates(ctx, into, later);
    for (const copy of later) for (let i = copy.start; i <= copy.end; i++) editsOf(edits, copy.page.block).drop.add(i);
  }
  const folded = [...folds.keys()];
  const alsoOn = gapPages(folds);
  const different = differentElements
    ? foldDifferentElements(
        withChrome(
          ownGroups,
          ownUnits.filter((unit) => !folds.has(unit.copy)),
          unitsOf(
            copies.filter((copy) => copy.page.chrome),
            folds,
          ),
          titles,
        ),
        edits,
        alsoOn,
      )
    : { sections: 0, gaps: [], joined: [], chrome: new Set<Copy>() };
  applyEdits(edits);
  keepLabels(edits.keys());
  // Copies folded into a chrome section still shown there: the chrome tier now covers their pages.
  const joined = [...byKept].flatMap(([into, later]) =>
    into.page.chrome && !different.chrome.has(into) ? later.flatMap(surfacesOf) : [],
  );
  // Chrome copies folded into a page's section leave the chrome tier.
  const left = [...folds].some(([later, { kept }]) => later.page.chrome && !kept.page.chrome);
  if (banner && (joined.length || different.joined.length || different.chrome.size || left))
    rebanner(banner, pages, joined.concat(different.joined));
  return {
    sections: folds.size + different.sections,
    differentElements: different.sections,
    duplicateElements,
    gaps: new Set([...folded.flatMap((copy) => copy.info.gaps), ...different.gaps]),
    alsoOn,
    // A section folded from different elements keeps its crops, so only identical copies' leave.
    downscaled: folded.reduce((n, copy) => n + copy.info.downscaled, 0),
  };
}
