import { literalLines } from './inline-markup.js';
import { recoveryPath, type RecoveryDirs } from './recovery.js';
import type { SectionSubject } from './section-title.js';

export type PairState = string;
export type SectionMetaPair = {
  state: PairState;
  before: string;
  after: string;
  width: number;
  height: number;
  baseWidth?: number;
  baseHeight?: number;
  what: string;
};
export type SectionMetaWhere = {
  image: string;
  side: 'before' | 'after';
  page: [number, number];
  view: [number, number, number, number];
  boxes: Array<[number, number, number, number]>;
  /**
   * Only in a section folded across pages from different elements (#1512): the index in `pages` of
   * this map's own page at rest, or -1 when it has none. Otherwise the map's page is the first at rest.
   */
  rest?: number;
};
export type SectionMetaPage = {
  state: PairState;
  before: string;
  after: string;
  width: number;
  height: number;
  baseWidth?: number;
  baseHeight?: number;
};
export type SectionMeta = {
  v: 1;
  id: string;
  paths: string[];
  more: number;
  pairs: SectionMetaPair[];
  where: SectionMetaWhere[];
  pages: SectionMetaPage[];
};
/**
 * One rendered change section's page (as its label reads), surface, every element path, and its
 * findings exactly as captured (properties, values, which element's state changed which); and what
 * it added to the report-wide counts: its missing-crop entries and its downscaled crops.
 */
export type SectionCopy = {
  surface: string;
  page: string;
  paths: string[];
  findings: string;
  gaps: Array<{ reason: string; where: string }>;
  downscaled: number;
  /**
   * The change apart from which elements made it (#1512), or undefined when it cannot fold with other
   * elements: its sentence with the elements as `\0` (always as several), and its exact findings
   * and size change, the same for every element.
   */
  change?: { sentence: string; key: string };
  /** The elements as the sentence names them. */
  subject?: SectionSubject;
};
export type SectionRegistry = {
  metas: SectionMeta[];
  /** Per meta index, for change sections only: folding across pages reads it; report.json never does. */
  copies: Map<number, SectionCopy>;
  rules: Array<{ key: string; sheet?: string; status: string }>;
  ruleSections: Map<string, string>;
  pages: Array<{ surface: string; state: PairState }>;
};
export const createSectionRegistry = (): SectionRegistry => ({
  metas: [],
  copies: new Map(),
  pages: [],
  rules: [],
  ruleSections: new Map(),
});
export const sectionRef = (index: number): string => `<!-- styleproof-section-ref:${index} -->`;
const REF = /^<!-- styleproof-section-ref:(\d+) -->$/;
export const sectionRefIndex = (line: string): number | null => {
  const match = REF.exec(line);
  return match ? Number(match[1]) : null;
};
const PREFIX = '<!-- styleproof-section ';
const SUFFIX = ' -->';
export const TEXT_SECTION_START = '<!-- styleproof-section text -->';
export const COMPACT_SECTION_MARKER = '<!-- styleproof-section compact -->';
export const SECTION_END = '<!-- styleproof-section-end -->';
export const isSectionMetaLine = (line: string): boolean => line.startsWith(PREFIX) && line.endsWith(SUFFIX);
export const WHERE_LINE = /^(<img [^<>]*>)<br><sub>([^<>]*)<\/sub>$/;
export const PAIR_ROW = /^\| (?:Before \| After|--- \| ---|<img [^|]*\| <img [^|]*) \|$/;
export const STATE_LABEL = /^\*\*While [^*]+\*\*$/;
/**
 * In a section folded across pages, the label heading each image group: the page and width its
 * Where maps and crop pairs show (#1544). A section from one page has none.
 */
export const shownLine = (page: string): string => `_Shown on ${page}_`;
export const SHOWN_LINE = /^_Shown on (.+)_$/;
const SHOW_CSS_SUMMARY = '<summary>Show the CSS</summary>';
/** Whether line `i` ends a section's image groups: its Show the CSS fold, its end, or a heading. */
const endsGroups = (lines: string[], i: number): boolean =>
  (lines[i] === '<details>' && lines[i + 1] === SHOW_CSS_SUMMARY) ||
  lines[i] === SECTION_END ||
  lines[i].startsWith('#');

/**
 * A page's note in a section folded across pages when that page's group shows no image (#1544):
 * one line naming the page and width, and the state the note is about if a state label heads it,
 * then the note: `_On pricing @ 1280: No :hover screenshot …_`. Never under a "Shown on" label.
 */
export const pageNoteLine = (page: string, note: string, state = ''): string => {
  const words = note.length > 1 && note.startsWith('_') && note.endsWith('_') ? note.slice(1, -1) : note;
  return `_On ${page}${state ? `, ${state}` : ''}: ${words}_`;
};
/** Whether a line is a page's note (pageNoteLine), not a section's "On" line, which has no colon. */
export const isPageNoteLine = (line: string): boolean =>
  line.startsWith('_On ') && line.endsWith('_') && line.includes(': ');

/**
 * The rule for a section folded across pages (#1544), applied to one output's own lines after
 * everything that output removes: a "Shown on" label stays only over a group in which that output
 * still shows an image (`shows`). A group that shows none loses its label and stays where it is;
 * each of its notes becomes one line naming its page (pageNoteLine), so it never reads as another
 * page's, and a Where caption, which names its page, stays as it is. Every other line is as it is,
 * and a fenced code block or raw HTML block is never read as a label or a group (#1568).
 */
export function keepShownLabels(lines: string[], shows: (line: string) => boolean): string[] {
  const out: string[] = [];
  const literal = literalLines(lines);
  for (let i = 0; i < lines.length;) {
    const label = literal[i] ? null : SHOWN_LINE.exec(lines[i]);
    if (!label) {
      out.push(lines[i++]);
      continue;
    }
    const end = groupEnd(lines, i, literal);
    const body = lines.slice(i + 1, end);
    if (body.some(shows)) for (const line of [lines[i], ...body]) out.push(line);
    else appendNotes(out, pageNotes(label[1], body));
    i = end;
  }
  return out;
}

/**
 * Where the group labelled at line `i` ends: the next label, another page's note, the section's CSS,
 * or a fenced code block or raw HTML block, which is shown as written.
 */
function groupEnd(lines: string[], i: number, literal: boolean[]): number {
  let end = i + 1;
  const ends = (at: number) =>
    literal[at] || SHOWN_LINE.test(lines[at]) || isPageNoteLine(lines[at]) || endsGroups(lines, at);
  while (end < lines.length && !ends(end)) end++;
  return end;
}

/** A group's notes in place of the group: its label goes with no second blank line left behind. */
function appendNotes(out: string[], notes: string[]): void {
  for (const line of notes) if (line || out.at(-1) !== '') out.push(line);
}

/**
 * A group that shows no image, as its page's notes: a state label folds into the notes it heads, a
 * Where caption (which names its page) stays, and a crop table left with no image goes.
 */
function pageNotes(page: string, body: string[]): string[] {
  let state = '';
  return body.flatMap((line) => {
    const text = line.trim();
    if (STATE_LABEL.test(text)) {
      state = text.slice(2, -2).toLowerCase();
      return [];
    }
    if (text.startsWith('|')) return [];
    return !text || text.startsWith('<sub>Where: ') ? [text] : [pageNoteLine(page, text, state)];
  });
}
/** The report's before/after image row: each of its two cells is one `<img>` tag and nothing else. */
export const isImagePairRow = (line: string): boolean =>
  line.startsWith('| <img ') &&
  PAIR_ROW.test(line) &&
  line
    .slice(2, -2)
    .split(' | ')
    .every((cell) => /^<img [^<>]*>$/.test(cell));
export function encodeSectionMeta(meta: SectionMeta): string {
  return `${PREFIX}${encodeURIComponent(JSON.stringify(meta)).replace(/-/g, '%2D')}${SUFFIX}`;
}
const isString = (v: unknown): v is string => typeof v === 'string';
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isTuple = (v: unknown, n: number): boolean => Array.isArray(v) && v.length === n && v.every(isNumber);
const hasBothBaseSizesOrNeither = (p: { baseWidth?: number; baseHeight?: number }): boolean =>
  p.baseWidth === undefined ? p.baseHeight === undefined : isNumber(p.baseWidth) && isNumber(p.baseHeight);
const isPair = (v: unknown): v is SectionMetaPair => {
  const p = v as SectionMetaPair;
  return (
    !!p &&
    [p.state, p.before, p.after, p.what].every(isString) &&
    isNumber(p.width) &&
    isNumber(p.height) &&
    hasBothBaseSizesOrNeither(p)
  );
};
const isWhere = (v: unknown): v is SectionMetaWhere => {
  const w = v as SectionMetaWhere;
  return (
    !!w &&
    isString(w.image) &&
    (w.side === 'before' || w.side === 'after') &&
    isTuple(w.page, 2) &&
    isTuple(w.view, 4) &&
    Array.isArray(w.boxes) &&
    w.boxes.every((b) => isTuple(b, 4)) &&
    (w.rest === undefined || Number.isInteger(w.rest))
  );
};
const isPage = (v: unknown): v is SectionMetaPage => {
  const p = v as SectionMetaPage;
  return (
    !!p &&
    [p.state, p.before, p.after].every(isString) &&
    [p.width, p.height].every(isNumber) &&
    hasBothBaseSizesOrNeither(p)
  );
};
export function decodeSectionMeta(line: string): SectionMeta | null {
  if (!line.startsWith(PREFIX) || !line.endsWith(SUFFIX)) return null;
  try {
    const meta = JSON.parse(decodeURIComponent(line.slice(PREFIX.length, -SUFFIX.length))) as SectionMeta;
    const valid =
      meta?.v === 1 &&
      isString(meta.id) &&
      Array.isArray(meta.paths) &&
      meta.paths.every(isString) &&
      isNumber(meta.more) &&
      Array.isArray(meta.pairs) &&
      meta.pairs.every(isPair) &&
      Array.isArray(meta.where) &&
      meta.where.every(isWhere) &&
      Array.isArray(meta.pages) &&
      meta.pages.every(isPage);
    return valid ? meta : null;
  } catch {
    return null;
  }
}
export type CapturedMeta = {
  v: 1;
  pages: Array<{ base: string; widths: number[]; states: string[] }>;
  recipes: Array<{ surface: string; state: string; action: string }>;
  rules: Array<{ key: string; sheet: string; status: string; section?: string }>;
};
const CAPTURED_PREFIX = '<!-- styleproof-captured ';
export function encodeCapturedMeta(meta: CapturedMeta): string {
  return `${CAPTURED_PREFIX}${encodeURIComponent(JSON.stringify(meta)).replace(/-/g, '%2D')}${SUFFIX}`;
}
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString);
export function decodeCapturedMeta(line: string): CapturedMeta | null {
  if (!line.startsWith(CAPTURED_PREFIX) || !line.endsWith(SUFFIX)) return null;
  try {
    const meta = JSON.parse(decodeURIComponent(line.slice(CAPTURED_PREFIX.length, -SUFFIX.length))) as CapturedMeta;
    const valid =
      meta?.v === 1 &&
      Array.isArray(meta.pages) &&
      meta.pages.every(
        (p) => isString(p?.base) && Array.isArray(p.widths) && p.widths.every(isNumber) && isStringArray(p.states),
      ) &&
      Array.isArray(meta.recipes) &&
      meta.recipes.every((r) => [r?.surface, r?.state, r?.action].every(isString)) &&
      Array.isArray(meta.rules) &&
      meta.rules.every(
        (r) => [r?.key, r?.sheet, r?.status].every(isString) && (r.section === undefined || isString(r.section)),
      );
    return valid ? meta : null;
  } catch {
    return null;
  }
}

/** The closing count for summaries that no longer fit (#953), with the recovery path (#1564). */
export function moreSectionsLine(n: number, dirs?: RecoveryDirs): string {
  return `_…and ${n} more section(s) not listed here — for full data, ${recoveryPath(dirs)}._`;
}
