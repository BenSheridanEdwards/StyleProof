import { encodeSectionMeta, sectionRef, sectionRefIndex, SECTION_END, type SectionRegistry } from './section-meta.js';
import type { ReportMarkdown } from './sections.js';
import { cropStem, readPng } from './png.js';
import type { SectionMetaPage } from './section-meta.js';
import { writeBudgetedPair, cropGapReason, unwriteBudgetedPair, type CropBudget } from './crop-budget.js';
import path from 'node:path';
import type { PNG } from 'pngjs';
import type { RenderCtx } from './shared.js';
import {
  hasExposedChangedEntry,
  isExposed,
  screenshotPair,
  formatSurfaceWithContext,
  stateLocationMap,
} from './shared.js';
import {
  renderCropPair,
  cropNote,
  cropWindow,
  writtenRects,
  MISLEADING_CROP_REASON,
  type CropImages,
  type PairSize,
} from './crop-pair.js';
import { sectionLine, withoutColorEchoes, type StateProp, type StateDriver, STATE_WORDS } from './change-line.js';
import { pageBoxes, writeWhereMap, whereReceipt, whereMapLine, type WhereMap } from './where-map.js';
import { pad, paddedRect, unionVisibleBoxes, type Box } from './geometry.js';
import { codeValue, escapeHtmlAttribute } from '../code-span.js';
import { STATE_LAYER_NAMES, type ElementEntry, type StyleMap } from '../capture.js';
import { POINTER_FOCUS } from '../capture/forced-states.js';
import { layer, type Finding, type PropChange } from '../diff.js';
import { isNonValue, prettyLabel, summarizeProps, summarizePropsWithFollowOns } from '../change-groups.js';
import { plural, sectionNoun, sectionText, type SectionSubject, sectionTitle, shortText } from './section-title.js';
import { presentationBeforeMap } from '../path-correspondence.js';
import { intersects, rectToBox, screenshotRectOf, union, unionRects, visible } from './geometry.js';
import { clip, differs, paintedBoxes } from './member-paint.js';

export const SURFACE_SUBJECT = '(surface)';

const layerName = (prop: string): string => codeValue(`:${prop.replace(/^forced :/, '').replace(/ layer$/, '')}`);
const layerProps = (findings: Finding[]): PropChange[] => findings.flatMap((f) => (f.kind === 'state' ? f.props : []));

/** "The forced `:checked` state was captured on head only, so it was not compared." */
function stateLayerLine(findings: Finding[]): string {
  const layers = layerProps(findings).map((p) => ({
    name: layerName(p.prop),
    side: p.before === 'captured' ? 'base' : p.after === 'captured' ? 'head' : 'one side',
  }));
  if (layers.length === 1) {
    return `The forced ${layers[0].name} state was captured on ${layers[0].side} only, so it was not compared.`;
  }
  const list = layers.map((l) => `${l.name} (${l.side} only)`).join(', ');
  return `The forced states ${list} were captured on one side only, so they were not compared.`;
}

function stateLayerFold(findings: Finding[]): string[] {
  const side = (value: string) => (value === 'captured' ? 'captured' : value.replace(/; not compared$/, ''));
  return [
    '',
    '<details>',
    '<summary>Show the CSS</summary>',
    '',
    'Forced-state layers captured on one side only',
    '',
    '| Layer | Base | Head |',
    '| --- | --- | --- |',
    ...layerProps(findings).map((p) => `| ${layerName(p.prop)} | ${side(p.before)} | ${side(p.after)} |`),
    '',
    '</details>',
  ];
}

export type PairState = 'rest' | (typeof STATE_LAYER_NAMES)[number];

/** The states a section states in words: every screenshot layer, plus pointer focus, which has CSS only. */
type StatedState = Exclude<PairState, 'rest'> | typeof POINTER_FOCUS;
const STATED_STATES: readonly StatedState[] = STATE_LAYER_NAMES.flatMap((state) =>
  state === 'focus' ? [state, POINTER_FOCUS] : [state],
);

export type ChangeSection = {
  title: string;
  noun: string;
  selector: string;
  /** The changed elements (state targets, not their owners), top-to-bottom, left-to-right. */
  paths: string[];
  /** Elements on the captured page with the same selector label. */
  sameSelectorCount: number;
  /** Every shown finding about these elements. */
  findings: Finding[];
  /** Pairs to show: resting first when anything changed at rest, then each forced state. */
  states: PairState[];
};

/**
 * One clause of a section's change line: a forced-state change and the owner path(s) that made it,
 * as the capture records them (#1299), in main's own per-owner wording (the CPO's round-18
 * fallback): one clause per owner path; owners of one selector that stated the same changes are one
 * clause, as main collapses identical blocks to ×N ("when `input.opt` ×3 is checked"); the
 * element's own state is always its own clause. Nothing is counted across owners.
 */
export type StateSource = {
  state: StatedState;
  /** The element's own state made this change. */
  own: boolean;
  /** The owner paths that made it (none for the element's own state). */
  owners: string[];
  /** The changes (the first owner's; every owner of a ×N clause stated the same). */
  changes: StateFinding[];
};

type StateFinding = Extract<Finding, { kind: 'state' }>;
const isStateFinding = (f: Finding): f is StateFinding => f.kind === 'state';
const ownState = (f: StateFinding): boolean => f.path === subjectPath(f);
const ownerLabel = (f: StateFinding): string => prettyLabel(f.path, f.cls ?? '');
/** One change: its state, target pseudo-element and props, byte for byte. */
const changeKey = (f: StateFinding): string =>
  JSON.stringify([f.state, pseudoOf(f) ?? '', f.props.map((p) => [p.prop, p.before, p.after])]);

/** One owner's changes as the line states them, for telling identical owner blocks apart. */
type StatedKey = (changes: StateFinding[]) => string;

/**
 * One element's clauses, in state order: one per owner path (its several changes together), the
 * element's own state on its own, and owners of one selector that stated the same changes as one ×N
 * clause, as main collapses identical blocks.
 */
function elementSources(findings: StateFinding[], keyOf: StatedKey): StateSource[] {
  return STATED_STATES.flatMap((state) => {
    const byOwner = new Map<string, StateFinding[]>();
    for (const f of findings.filter((finding) => finding.state === state)) {
      const owner = ownState(f) ? '' : f.path;
      byOwner.set(owner, [...(byOwner.get(owner) ?? []), f]);
    }
    const out: Array<StateSource & { key?: string }> = [];
    for (const [owner, changes] of byOwner) {
      if (!owner) {
        out.push({ state, own: true, owners: [], changes });
        continue;
      }
      const key = JSON.stringify([ownerLabel(changes[0]), keyOf(changes)]);
      const seen = out.find((source) => source.key === key);
      if (seen) seen.owners.push(owner);
      else out.push({ state, own: false, owners: [owner], changes, key });
    }
    // The element's own state comes first in its state, whatever order the capture recorded.
    return [...out.filter((source) => source.own), ...out.filter((source) => !source.own)].map(
      ({ state: at, own, owners, changes }) => ({ state: at, own, owners, changes }),
    );
  });
}

const rawKey: StatedKey = (changes) => JSON.stringify(changes.map(changeKey).sort());

export function stateSources(section: ChangeSection, keyOf: StatedKey = rawKey): StateSource[] {
  return elementSources(
    section.findings.filter(isStateFinding).filter((f) => subjectPath(f) === section.paths[0]),
    keyOf,
  );
}

/** What a clause looks like without its owner paths: elements group only when these match. */
const sourceShape = (source: StateSource, findings: StateFinding[]): string =>
  JSON.stringify([
    source.state,
    source.own,
    source.owners.map((p) => ownerLabel(findings.find((f) => f.path === p)!)).sort(),
    source.changes.map(changeKey).sort(),
  ]);

/** The element a finding changes: a state finding's target, otherwise its own path. */
export const subjectPath = (f: Finding): string => (f.kind === 'state' ? f.sub.replace(/::[\w-]+$/, '') : f.path);

const pseudoOf = (f: Finding): string | undefined =>
  f.kind === 'style' ? (f.pseudo ?? undefined) : f.kind === 'state' ? /::[\w-]+$/.exec(f.sub)?.[0] : undefined;

const propsOf = (f: Finding): PropChange[] => (f.kind === 'dom' ? [] : summarizeProps(f.props));

/** What changed on one element, without its path: equal for elements that changed the same way. */
function changeSignature(findings: Finding[], maps: [StyleMap, StyleMap], summarize?: PropertySummary): string {
  return JSON.stringify(
    findings
      .map((f) => [
        f.kind,
        f.kind === 'dom' ? f.change : f.kind === 'state' ? f.state : '',
        pseudoOf(f) ?? '',
        f.kind === 'state' && subjectPath(f) !== f.path ? 'driven' : '',
        f.kind !== 'dom' && summarize ? summarize(f) : propsOf(f),
        summarize && isStateFinding(f) && !ownState(f) ? sectionNoun(ownerSubject(maps, f)) : '',
      ])
      .map((row) => JSON.stringify(row))
      .sort(),
  );
}

const entryOf = (maps: [StyleMap, StyleMap], p: string): ElementEntry | undefined =>
  maps[1].elements[p] ?? maps[0].elements[p];

/** Page order: top, then left; elements without a box keep the findings' (document) order. */
function byPosition(maps: [StyleMap, StyleMap], order: string[]): (l: string, r: string) => number {
  const at = (p: string) => screenshotRectOf(entryOf(maps, p)) ?? [Infinity, Infinity, 0, 0];
  return (l, r) => at(l)[1] - at(r)[1] || at(l)[0] - at(r)[0] || order.indexOf(l) - order.indexOf(r);
}

/**
 * Owner paths are a fact the line states: either every grouped element is restyled by the same
 * owner(s) ("when the opt is checked"), or each by its own ("when the matching opt is checked").
 * A group that is neither is split, so the line never generalises past the capture.
 */
function byOwnerSharing(paths: string[], bySubject: Map<string, Finding[]>): string[][] {
  const ownersOf = (p: string) =>
    elementSources(bySubject.get(p)!.filter(isStateFinding), (changes) =>
      JSON.stringify(changes.map(changeKey).sort()),
    ).map((source) => source.owners.join('\0'));
  const tuples = paths.map(ownersOf);
  const shared = tuples.every((t) => JSON.stringify(t) === JSON.stringify(tuples[0]));
  const distinct = tuples[0].every((_, i) => new Set(tuples.map((t) => t[i])).size === tuples.length || !tuples[0][i]);
  if (shared || distinct) return [paths];
  const split = new Map<string, string[]>();
  paths.forEach((p, i) => split.set(JSON.stringify(tuples[i]), [...(split.get(JSON.stringify(tuples[i])) ?? []), p]));
  return [...split.values()];
}

/** Group a change group's shown findings into change sections, in page order. */
export function buildChangeSections(
  findings: Finding[],
  maps: [StyleMap, StyleMap],
  visualFirst = false,
): ChangeSection[] {
  const summarize = visualFirst ? visualPropertySummary(maps) : undefined;
  const bySubject = new Map<string, Finding[]>();
  for (const f of findings) {
    const key = subjectPath(f);
    bySubject.set(key, [...(bySubject.get(key) ?? []), f]);
  }
  const order = byPosition(maps, [...bySubject.keys()]);
  const groups = new Map<string, string[]>();
  for (const p of [...bySubject.keys()].sort(order)) {
    const entry = entryOf(maps, p);
    // Elements group only when their state sources have the same shape (own or owner label, owner
    // count, props), so a line drawn from the first element is true of every element.
    const states = bySubject.get(p)!.filter(isStateFinding);
    const shapes = elementSources(states, (changes) => JSON.stringify(changes.map(changeKey).sort()))
      .map((source) => sourceShape(source, states))
      .sort();
    const key = JSON.stringify([
      prettyLabel(p, entry?.cls ?? ''),
      shapes,
      changeSignature(bySubject.get(p)!, maps, summarize),
    ]);
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  return [...groups.values()]
    .flatMap((paths) => byOwnerSharing(paths, bySubject))
    .map((paths) => {
      const entry = entryOf(maps, paths[0]);
      const selector = prettyLabel(paths[0], entry?.cls ?? '');
      const own = paths.flatMap((p) => bySubject.get(p)!);
      const page = maps[1].elements[paths[0]] ? maps[1] : maps[0];
      const subject = {
        tag: entry?.tag ?? '',
        cls: entry?.cls ?? '',
        path: paths[0],
        texts: paths.map((p) => entryOf(maps, p)?.text ?? ''),
        count: paths.length,
      };
      const text = sectionText(subject);
      const sameSelectorCount = Object.entries(page.elements).filter(
        ([p, e]) => prettyLabel(p, e.cls) === selector && (!text || shortText(e.text ?? '') === text),
      ).length;
      const states = STATE_LAYER_NAMES.filter((state) => own.some((f) => f.kind === 'state' && f.state === state));
      return {
        title: sectionTitle({ ...subject, sameSelectorCount }),
        noun: sectionNoun(subject),
        selector,
        paths,
        sameSelectorCount: Math.max(sameSelectorCount, paths.length),
        findings: own,
        states: [...(own.some((f) => f.kind !== 'state') ? (['rest'] as const) : []), ...states],
      };
    });
}

/** "(8 longhands)" when a shorthand row folds several captured longhands that moved alike. */
function longhandNote(row: PropChange, raw: PropChange[]): string {
  if (raw.some((p) => p.prop === row.prop)) return '';
  const suffix = /-(color|width|style|radius)$/.exec(row.prop)?.[1];
  const stem = suffix ? row.prop.slice(0, -suffix.length - 1) : row.prop;
  const pattern = suffix ? new RegExp(`^${stem}-.+-${suffix}$`) : new RegExp(`^${stem}-`);
  const n = raw.filter((p) => pattern.test(p.prop)).length;
  return n > 1 ? ` (${n} longhands)` : '';
}

/** `color` leads the rows that moved exactly like it (a `border-color` echo), as a reviewer reads the change. */
function colorFirst<T extends PropChange>(rows: T[]): T[] {
  const color = rows.find((r) => r.prop === 'color');
  if (!color) return rows;
  const echoes = (r: T) => r !== color && r.before === color.before && r.after === color.after;
  const at = rows.findIndex((r) => r === color || echoes(r));
  return [...rows.slice(0, at), color, ...rows.slice(at).filter((r) => r !== color)];
}

/**
 * The resting CSS table rows for one element's findings: rest, then pseudo-elements; followers last.
 * Forced states are not rows here: they render as one block per owner path (visualCssDetails).
 */
export function cssRows(findings: Finding[], summarize?: PropertySummary): string[][] {
  return propertyRows(
    [
      ...findings.filter((f) => f.kind === 'style' && !f.pseudo),
      ...findings.filter((f) => f.kind === 'style' && f.pseudo),
    ],
    summarize,
  );
}

/**
 * The preview's property rows: `prefix prop` | before | after, colour-led, folded longhands noted,
 * followers last as "(follows `color`)". A state row's prefix is its state (`:hover`), then any
 * pseudo-element (`:checked ::before`); report.html adds a swatch to each single colour value.
 */
type PropertySummary = (finding: Exclude<Finding, { kind: 'dom' }>) => ReturnType<typeof summarizePropsWithFollowOns>;

function propertyRows(
  findings: Finding[],
  summarize: PropertySummary = (f) => summarizePropsWithFollowOns(f.props),
): string[][] {
  const rows: string[][] = [];
  const followers: string[][] = [];
  for (const f of findings) {
    if (f.kind === 'dom') continue;
    const prefix = [f.kind === 'state' ? `:${f.state}` : '', pseudoOf(f) ?? ''].filter(Boolean).join(' ');
    const label = (prop: string) => codeValue(prefix ? `${prefix} ${prop}` : prop);
    for (const row of colorFirst(summarize(f))) {
      rows.push([`${label(row.prop)}${longhandNote(row, f.props)}`, codeValue(row.before), codeValue(row.after)]);
      for (const follower of row.followOns ?? []) {
        followers.push([
          `${label(follower.prop)} (follows ${codeValue('color')})`,
          codeValue(follower.before),
          codeValue(follower.after),
        ]);
      }
    }
  }
  return [...rows, ...followers];
}

const tableLine = (row: string[]) => `| ${row.join(' | ')} |`;

function tableOf(lines: string[]): string[] {
  return lines.length ? ['| Property | Before | After |', '| --- | --- | --- |', ...lines] : [];
}

/** Blocks of Markdown lines separated by one blank line. */
function joinBlocks(blocks: string[][]): string[] {
  return blocks.filter((block) => block.length).flatMap((block, i) => (i ? ['', ...block] : block));
}

const timesSuffix = (count: number) => (count > 1 ? ` ×${count}` : '');

/** Each element's findings, keyed by the element they style, in one pass. */
function findingsBySubject(section: ChangeSection): Map<string, Finding[]> {
  const bySubject = new Map<string, Finding[]>(section.paths.map((path) => [path, []]));
  for (const f of section.findings) {
    const path = subjectPath(f);
    const findings = bySubject.get(path);
    if (findings) findings.push(f);
    else bySubject.set(path, [f]);
  }
  return bySubject;
}

/** One CSS row: `head` is its state owners' label ('' for a resting row), `owners` the paths making it. */
type CssRow = { key: string; head: string; line: string; owners: string[] };

/**
 * One element's CSS rows in main's order: resting rows (colour first, followers last), then each
 * state owner's rows with states in STATED_STATES order, whatever order the map lists them in.
 * A state row lists every owner path that makes it, for main's owner heading and ×N.
 */
function elementRows(findings: Finding[], summarize: PropertySummary): CssRow[] {
  const rows: CssRow[] = cssRows(findings, summarize).map((row) => {
    const line = tableLine(row);
    return { key: `\n${line}`, head: '', line, owners: [] };
  });
  const rank = (f: StateFinding) => (STATED_STATES as readonly string[]).indexOf(f.state);
  const owners = new Map<string, StateFinding[]>();
  for (const f of findings.filter(isStateFinding).sort((l, r) => rank(l) - rank(r))) {
    const owned = owners.get(f.path);
    if (owned) owned.push(f);
    else owners.set(f.path, [f]);
  }
  const stateRows = new Map<string, CssRow>();
  for (const [owner, owned] of owners) {
    const head = codeValue(prettyLabel(owned[0].path, owned[0].cls ?? ''));
    for (const row of propertyRows(owned, summarize)) {
      const line = tableLine(row);
      const key = `${head}\n${line}`;
      const seen = stateRows.get(key);
      if (seen) seen.owners.push(owner);
      else stateRows.set(key, { key, head, line, owners: [owner] });
    }
  }
  for (const row of stateRows.values()) rows.push(row);
  return rows;
}

/**
 * One group's lines: its resting table, then one block per state owner label and owner set, so each
 * owner a block's ×N counts makes every row in it (main's owner blocks).
 */
function groupLines(rows: CssRow[]): string[][] {
  const blocks = new Map<string, { head: string; lines: string[] }>();
  for (const row of rows.filter((r) => r.head)) {
    const key = [row.head, ...row.owners].join('\n');
    const block = blocks.get(key);
    if (block) block.lines.push(row.line);
    else blocks.set(key, { head: `**${row.head}**${timesSuffix(row.owners.length)}`, lines: [row.line] });
  }
  return [
    tableOf(rows.filter((r) => !r.head).map((r) => r.line)),
    ...[...blocks.values()].map((b) => [b.head, '', ...tableOf(b.lines)]),
  ];
}

/**
 * A visual-first section's one "Show the CSS" disclosure (#1454). Each row, resting or state, is
 * grouped with the rows that apply to the same elements, so no row appears twice. The group every
 * element shares comes first with no heading; each other group is headed by the first element it
 * applies to, ×N when it applies to N elements. Groups and rows follow the section's element order.
 */
function visualCssDetails(section: ChangeSection, summarize: PropertySummary): string[] {
  const bySubject = findingsBySubject(section);
  const paths = [...bySubject.keys()];
  const rows = new Map<string, CssRow & { elements: number[] }>();
  paths.forEach((path, element) => {
    for (const row of elementRows(bySubject.get(path) ?? [], summarize)) {
      const seen = rows.get(row.key);
      if (!seen) rows.set(row.key, { ...row, elements: [element] });
      // One row for every element that has it; its owners are the first element's.
      else if (seen.elements.at(-1) !== element) seen.elements.push(element);
    }
  });
  const groups = new Map<string, CssRow[]>([['*', []]]);
  for (const row of rows.values()) {
    const key = row.elements.length === paths.length ? '*' : row.elements.join(',');
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const body = joinBlocks(
    [...groups].map(([key, group]) => {
      if (key === '*' || !group.length) return joinBlocks(groupLines(group));
      const elements = key.split(',');
      const heading = `**${codeValue(paths[Number(elements[0])])}**${timesSuffix(elements.length)}`;
      return joinBlocks([[heading], ...groupLines(group)]);
    }),
  );
  return body.length ? ['', '<details>', '<summary>Show the CSS</summary>', '', ...body, '', '</details>'] : [];
}

/** Resting properties available for review beneath the crop. */
export function cssDetailLines(findings: Finding[], summarize?: PropertySummary): string[] {
  const rows = cssRows(findings, summarize);
  return rows.length
    ? ['', '<details>', '<summary>Show the CSS</summary>', '', ...tableOf(rows.map(tableLine)), '', '</details>']
    : [];
}

type SectionInput = {
  section: ChangeSection;
  surface: string;
  maps: [StyleMap, StyleMap];
  pngs: [PNG | null, PNG | null];
  seq: { crop: number };
  box: Box | null;
  details: string[];
  cropsAllowed?: boolean;
  alsoInView?: (windows: [Box, Box], state: PairState) => string | undefined;
  /** Paths of changed elements in other sections, which can paint over a member. */
  otherChanges?: string[];
};
function sectionId(registry: SectionRegistry, title: string): string {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'change';
  // report.html's own ids ("What was captured", inlined pages) are never a section's.
  const base = slug === 'coverage-title' || slug.startsWith('sp-') ? `change-${slug}` : slug;
  const taken = new Set(registry.metas.map((m) => m.id));
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

function registerSection(
  ctx: RenderCtx,
  section: ChangeSection,
  input?: SectionInput,
  pairs?: SectionPairs,
  where: WhereMap[] = [],
): string | null {
  if (!ctx.sections) return null;
  ctx.sections.metas.push({
    v: 1,
    id: sectionId(ctx.sections, section.title),
    paths: section.paths[0] === SURFACE_SUBJECT ? [] : section.paths.slice(0, 80),
    more: Math.max(0, section.paths.length - 80),
    pairs: pairs?.meta ?? [],
    where: where.map((map) => ({
      image: map.image,
      side: map.side,
      page: [map.page.w, map.page.h],
      view: [map.view.x, map.view.y, map.view.w, map.view.h],
      boxes: map.boxes.map((b) => [b.x, b.y, b.w, b.h]),
    })),
    pages: [],
  });
  if (input) {
    const meta = ctx.sections.metas.at(-1)!;
    const states = [...new Set(['rest', ...(pairs?.meta.map((p) => p.state) ?? [])])];
    pageOwners.set(meta, { surface: input.surface, states });
    for (const state of states)
      if (!ctx.sections.pages.some((p) => p.surface === input.surface && p.state === state))
        ctx.sections.pages.push({ surface: input.surface, state });
  }
  return sectionRef(ctx.sections.metas.length - 1);
}

const pageOwners = new WeakMap<object, { surface: string; states: string[] }>();
function writeWholePages(ctx: RenderCtx, registry: SectionRegistry): Map<string, SectionMetaPage> {
  const written = new Map<string, SectionMetaPage>();
  for (const { surface, state } of registry.pages) {
    const [pngA, pngB] = screenshotPair(ctx, surface, state === 'rest' ? '' : `.${state}`);
    if (!pngA || !pngB) continue;
    const stem = cropStem(surface, state === 'rest' ? 'page' : `page-${state}`);
    const page: SectionMetaPage = {
      state,
      before: `${stem}-base.png`,
      after: `${stem}-head.png`,
      width: pngB.width,
      height: pngB.height,
      ...(pngA.width !== pngB.width || pngA.height !== pngB.height
        ? { baseWidth: pngA.width, baseHeight: pngA.height }
        : {}),
    };
    // Context only: omitted pages are not counted as crop gaps; sizes stay the capture's.
    if (writeBudgetedPair(ctx, [page.before, pngA], [page.after, pngB], { context: true })) {
      written.set(`${surface}\0${state}`, page);
    }
  }
  return written;
}

export function finishSections(ctx: RenderCtx, md: ReportMarkdown): void {
  if (!ctx.sections) return;
  const written = writeWholePages(ctx, ctx.sections);
  for (const meta of ctx.sections.metas) {
    const owner = pageOwners.get(meta);
    meta.pages = owner ? owner.states.flatMap((state) => written.get(`${owner.surface}\0${state}`) ?? []) : [];
  }
  md.mapQueued((line) => {
    const index = sectionRefIndex(line);
    return index === null ? line : encodeSectionMeta(ctx.sections!.metas[index]);
  });
}
function contains(frame: Box, box: Box): boolean {
  return (
    box.x >= frame.x && box.y >= frame.y && box.x + box.w <= frame.x + frame.w && box.y + box.h <= frame.y + frame.h
  );
}

/**
 * A member's location on one side: its border box, and each box it paints outside it (its outline,
 * each shadow), kept apart so the gap between a member and an offset shadow is not its paint.
 */
type MemberAt = { border: Box; painted: Box[] };

/** Every box the member paints, its border box first. */
const paintsOf = (at: MemberAt): Box[] => [at.border].concat(at.painted);

/** `area` cut to every frame, or null when nothing of it is left. */
const within = (area: Box, frames: Box[]) =>
  frames.reduce<Box | null>((part, frame) => part && clip(part, frame), area);

/** A box moved by `-shift`, from head coordinates into base coordinates. */
const back = (box: Box, [dx, dy]: [number, number]): Box => ({ ...box, x: box.x - dx, y: box.y - dy });

/**
 * Whether any of `areas`, cut to `frames`, shows different pixels in `before` than in `after` moved
 * by `shift`, outside `skip`: the pixels another change paints are not the member's own.
 */
function differsIn(areas: Box[], frames: Box[], shift: [number, number], skip: Box[], [before, after]: [PNG, PNG]) {
  return areas.some((area) => {
    const part = within(area, frames);
    return !!part && differs(part, shift, skip, before, after);
  });
}

/**
 * Whether the member changed visibly between its base location and its head location: the two
 * crops, as written, show different pixels at the member, or it moved or resized where the
 * screenshots differ inside each crop. Pixels another change paints (`cover`, per side) are not
 * the member's own.
 */
function changedBetween(
  [left, right]: [MemberAt, MemberAt],
  cover: [Box[], Box[]],
  written: [Box, Box],
  pngs: [PNG, PNG],
): boolean {
  const [x0, y0, x1, y1] = [left.border.x, left.border.y, right.border.x, right.border.y].map(Math.floor);
  const shift: [number, number] = [x1 - x0, y1 - y0];
  const [w, h] = [
    Math.ceil(Math.min(left.border.w, right.border.w)),
    Math.ceil(Math.min(left.border.h, right.border.h)),
  ];
  // The member's box, and what it paints outside it on either side (#1466), in base coordinates.
  const areas = [{ x: x0, y: y0, w, h }].concat(
    left.painted,
    right.painted.map((box) => back(box, shift)),
  );
  const skip = cover[0].concat(cover[1].map((box) => back(box, shift)));
  if (differsIn(areas, [written[0], back(written[1], shift)], shift, skip, pngs)) return true;
  // It looks the same at both locations. A move or resize shows only where both screenshots
  // differ, so a member that paints nothing (an invisible wrapper) can move without a visible change.
  // Only a difference inside that side's crop counts: the pair shows nothing else.
  const moved =
    x0 !== x1 ||
    y0 !== y1 ||
    Math.ceil(left.border.w) !== Math.ceil(right.border.w) ||
    Math.ceil(left.border.h) !== Math.ceil(right.border.h);
  const both = cover[0].concat(cover[1]);
  return (
    moved && ([left, right] as const).some((side, at) => differsIn(paintsOf(side), [written[at]], [0, 0], both, pngs))
  );
}

function onCanvas(box: Box, before: PNG, after: PNG): Box | null {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const w = Math.min(box.x + box.w, before.width, after.width) - x;
  const h = Math.min(box.y + box.h, before.height, after.height) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

function cropContains(ctx: RenderCtx, box: Box, frame: Box, before: PNG, after: PNG): boolean {
  const { aligned, inCommon, w, h } = cropWindow(ctx, frame, before, after);
  return (
    inCommon &&
    contains(
      {
        ...aligned,
        w: Math.min(w, before.width, after.width),
        h: Math.min(h, before.height, after.height),
      },
      box,
    )
  );
}

/** Where each side's crop of `box` is cut from its screenshot, as `renderCropPair` cuts it. */
function cutWindows(ctx: RenderCtx, box: Box, pngs: [PNG, PNG]): Box[] {
  const { aligned, inCommon, w, h } = cropWindow(ctx, box, pngs[0], pngs[1]);
  const frame = inCommon ? aligned : box;
  return pngs.map((png) => ({
    x: Math.max(0, Math.min(Math.round(frame.x + frame.w / 2 - w / 2), png.width - w)),
    y: Math.max(0, Math.min(Math.round(frame.y + frame.h / 2 - h / 2), png.height - h)),
    w: Math.min(w, png.width),
    h: Math.min(h, png.height),
  }));
}

/** Whether main's crop of `box`, as each side actually cuts it, contains `target` on both sides. */
function framedAsMain(ctx: RenderCtx, target: Box, box: Box, pngs: [PNG, PNG]): boolean {
  return cutWindows(ctx, box, pngs).every((cut) => contains(cut, target));
}

/** How many source pixels one written pixel covers per axis: `halvePng` halves `from` (rounding up) until it is `to`. */
export function halvingFactor(from: number, to: number): number {
  let [size, factor] = [from, 1];
  while (size > to) [size, factor] = [Math.ceil(size / 2), factor * 2];
  return factor;
}

/**
 * The written pixels a source span covers after halving by `factor`: every output pixel whose block
 * holds part of it, from the block of its first pixel through the block of its last.
 */
export function projectSpan(start: number, size: number, factor: number): [number, number] {
  const first = Math.floor(Math.floor(start) / factor);
  const last = Math.floor((Math.ceil(start + size) - 1) / factor);
  return [first, last - first + 1];
}

/**
 * Whether a downscaled pair still shows a member's change: the written images differ where a member
 * is on each side, scaled as the writer scaled them. Halving can average a change away (#1455).
 */
function writtenShowsMembers(
  ctx: RenderCtx,
  frame: { box: Box; maps: [StyleMap, StyleMap] },
  pngs: [PNG, PNG],
  paths: string[],
  [rels, painted, others]: [[string, string], boolean, string[]],
): boolean {
  const written = rels.map((rel) => readPng(path.join(ctx.outDir, rel)));
  const cuts = cutWindows(ctx, frame.box, pngs);
  // An element on one side, scaled into that side's written image: its box and what it paints (#1466).
  // A member must show its own box. Another change touches the crop when its box or anything it
  // paints does (`reaching`): a box outside the crop can still cast a shadow into it.
  const place = (side: 0 | 1, p: string, reaching: boolean): MemberAt | undefined => {
    const [entry, png, cut] = [frame.maps[side].elements[p], written[side], cuts[side]];
    const rect = screenshotRectOf(entry);
    const box = rect && rectToBox(rect);
    if (!png || !visible(box)) return;
    // Project the box into the written image with the writer's halving factor per axis.
    const f = halvingFactor(cut.w, png.width);
    const scaled = (b: Box): Box => {
      const [x, w] = projectSpan(b.x - cut.x, b.w, f);
      const [y, h] = projectSpan(b.y - cut.y, b.h, f);
      return { x, y, w, h };
    };
    const project = (b: Box) => onCanvas(scaled(b), png, png);
    const border = project(box);
    const paints = (painted ? paintedBoxes(frame.maps[side], p, box).map(project) : []).filter((b) => b !== null);
    if (border) return { border, painted: paints };
    return reaching && paints.length ? { border: scaled(box), painted: paints } : undefined;
  };
  const at = (side: 0 | 1, p: string) => place(side, p, false);
  const [before, after] = written;
  if (!before || !after) return false;
  const oneOrigin =
    cuts[0].x === cuts[1].x &&
    cuts[0].y === cuts[1].y &&
    before.width === after.width &&
    before.height === after.height;
  // Main's check compares boxes alone with nothing masked. What members paint counts only with what
  // other changes paint masked, as the frame picker masks it, so only a member's own pixels keep a pair.
  return paths.some((p) => {
    const cover: [Box[], Box[]] = painted ? coverOf(at, p, others, (side, o) => place(side, o, true)) : [[], []];
    return pairShowsMember(at(0, p) ?? null, at(1, p) ?? null, before, after, oneOrigin, cover);
  });
}

/** The whole of a written image. */
const whole = (png: PNG): Box => ({ x: 0, y: 0, w: png.width, h: png.height });

/** A member's footprint: a bare box paints nothing outside itself. */
const asMember = (at: Box | MemberAt | null): MemberAt | null =>
  at && ('border' in at ? at : { border: at, painted: [] });

/**
 * Whether a written pair shows a member's change, from its footprint on each side: its box and what
 * it paints outside it (#1466). With one crop origin on both sides, only a difference at the same
 * place counts, in either footprint: a member that moved is compared where it was and where it is,
 * never its old pixels against its new ones, which two identical images can still differ at. With
 * different origins, as `changedBetween`.
 */
export function pairShowsMember(
  left: Box | MemberAt | null,
  right: Box | MemberAt | null,
  before: PNG,
  after: PNG,
  oneOrigin: boolean,
  cover: [Box[], Box[]] = [[], []],
): boolean {
  const [l, r] = [asMember(left), asMember(right)];
  const both = cover[0].concat(cover[1]);
  const atSamePlace = (at: MemberAt) => differsIn(paintsOf(at), [], [0, 0], both, [before, after]);
  if (oneOrigin) return [l, r].some((at) => at !== null && atSamePlace(at));
  if (l && r) return changedBetween([l, r], cover, [whole(before), whole(after)], [before, after]);
  const only = l ?? r;
  return Boolean(only && atSamePlace(only));
}

/**
 * Keep a moved pair when it was written and, if downscaled, still shows a member's change. Main's
 * check, by members' boxes, decides first. What members paint outside their boxes (#1466) keeps the
 * pair only when main, dropping it, would frame no member (`framesNone`), so it never takes the
 * place of a member main shows.
 */
function keepsMovedPair(
  ctx: RenderCtx,
  budget: CropBudget,
  frame: { box: Box; maps: [StyleMap, StyleMap] },
  images: CropImages,
  [pngs, paths, framesNone, others]: [[PNG, PNG], string[], () => boolean, string[]],
): boolean {
  if (!images.before || !images.after) return false;
  if (ctx.crops.downscaled === budget.downscaled) return true;
  const shows = (painted: boolean) =>
    writtenShowsMembers(ctx, frame, pngs, paths, [[images.before!, images.after!], painted, others]);
  return shows(false) || (framesNone() && shows(true));
}

/**
 * Main's crop of `box`, moved as little as needed to hold `target` (the group's members on both
 * sides), when the moved crop as each side actually cuts it holds them all (#1455).
 */
function slidToFit(ctx: RenderCtx, target: Box, box: Box, pngs: [PNG, PNG]): Box | undefined {
  // The context box may run past the shorter screenshot; the moved crop is checked against both canvases.
  const { aligned, w, h } = cropWindow(ctx, box, pngs[0], pngs[1]);
  const slide = (at: number, start: number, end: number, size: number) =>
    Math.max(Math.ceil(end) - size, Math.min(at, Math.floor(start)));
  const slid = {
    x: slide(aligned.x, target.x, target.x + target.w, w),
    y: slide(aligned.y, target.y, target.y + target.h, h),
    w,
    h,
  };
  return framedAsMain(ctx, target, slid, pngs) ? slid : undefined;
}

/**
 * A group that fits one crop: main's crop when it holds every member (`true`), else that crop moved
 * to hold them, kept only when `exposed` says a member shows in the maps the crop was found with.
 */
function groupFit(
  ctx: RenderCtx,
  shown: Box | null | undefined,
  box: Box | null | undefined,
  pngs: [PNG, PNG],
  exposed: () => boolean,
) {
  if (!shown || !box) return;
  if (framedAsMain(ctx, shown, box, pngs)) return true;
  const slid = slidToFit(ctx, shown, box, pngs);
  return slid && exposed() ? slid : undefined;
}

/** The box that holds everything the member paints on one side. */
const reachOf = (at: MemberAt): Box => at.painted.reduce(union, at.border);

function memberFrame(
  ctx: RenderCtx,
  locations: [MemberAt | undefined, MemberAt | undefined],
  cover: [Box[], Box[]],
  pngs: [PNG, PNG],
) {
  const [before, after] = pngs;
  // Each side's location, clipped to that side's own screenshot; a location off its screenshot cannot be shown.
  const sides = locations.map((at, side) => {
    if (!at || !visible(at.border)) return undefined;
    const border = onCanvas(at.border, pngs[side], pngs[side]);
    return border && { border, painted: at.painted };
  });
  if (sides.includes(null)) return;
  const shown = sides.filter((at) => at !== undefined && at !== null);
  if (!shown.length) return;
  const bounds = shown.map((at) => at.border).reduce((all, box) => unionVisibleBoxes(all, box)!);
  const box = pad(bounds, ctx.padBy);
  // The crop centres on the member's own box, as before. Only when that crop shows none of its
  // changed pixels does it centre on everything the member paints, its outline and shadows (#1466).
  const paints = shown.some((at) => at.painted.length > 0);
  const reach = paints && onCanvas(shown.map(reachOf).reduce(union), before, after);
  const frames = reach ? [box, pad(reach, ctx.padBy)] : [box];
  // Its own pixels must differ inside both crops as written, outside what another change paints (#1470).
  const both = cover[0].concat(cover[1]);
  const showsChange = (frame: Box) =>
    cropContains(ctx, bounds, frame, before, after) &&
    differsIn(
      shown.flatMap(paintsOf),
      writtenRects(ctx, { box: frame, pngA: before, pngB: after }),
      [0, 0],
      both,
      pngs,
    );
  if (cropContains(ctx, bounds, box, before, after)) {
    const frame = frames.find(showsChange);
    return frame && { box: frame };
  }
  const [left, right] = shown;
  if (!right) return;
  // Each side is cut at its own location, so compare the member's pixels at those two locations.
  const sideFrames: [Box, Box][] = [[pad(left.border, ctx.padBy), pad(right.border, ctx.padBy)]];
  if (paints) {
    const sideReach = (at: MemberAt, png: PNG) => pad(onCanvas(reachOf(at), png, png) ?? at.border, ctx.padBy);
    sideFrames.push([sideReach(left, before), sideReach(right, after)]);
  }
  const sideBoxes = sideFrames.find(
    (frame) =>
      cropContains(ctx, left.border, frame[0], before, before) &&
      cropContains(ctx, right.border, frame[1], after, after) &&
      changedBetween(
        [left, right],
        cover,
        writtenRects(ctx, { box, sideBoxes: frame, pngA: before, pngB: after }),
        pngs,
      ),
  );
  return sideBoxes && { box, sideBoxes };
}

/** Whether an ancestor in the map hides the element with `opacity: 0`, which its own style does not show. */
function hiddenByAncestor(map: StyleMap, path: string): boolean {
  const parts = path.split(' > ');
  for (let end = parts.length - 1; end > 0; end--) {
    const opacity = map.elements[parts.slice(0, end).join(' > ')]?.style.opacity;
    if (opacity !== undefined && Number(opacity) <= 0) return true;
  }
  return false;
}

type PlaceOf = (side: 0 | 1, path: string) => MemberAt | undefined;

/** Where each element is on a side, memoised: its border box and the boxes it paints outside it (#1466). */
function memberPlaces(maps: [StyleMap, StyleMap]): PlaceOf {
  const places = [new Map<string, MemberAt | undefined>(), new Map<string, MemberAt | undefined>()];
  return (side, path) => {
    if (places[side].has(path)) return places[side].get(path);
    const location = screenshotRectOf(maps[side].elements[path]);
    const border = location && rectToBox(location);
    const place = border && { border, painted: paintedBoxes(maps[side], path, border) };
    places[side].set(path, place);
    return place;
  };
}

/**
 * On each side, the boxes other changed elements paint over the member: they change pixels for it.
 * Another element counts by everything it paints, its box or anything outside it, wherever its box is.
 * Each box is kept apart (its border box, its outline, each shadow), never their hull, so a shadow
 * offset past the member does not cover it (#1470).
 */
function coverOf(at: PlaceOf, path: string, others: string[], theirsAt: PlaceOf = at): [Box[], Box[]] {
  const side = (index: 0 | 1) => {
    const mine = at(index, path);
    if (!mine || !visible(mine.border)) return [];
    const reaches = (box: Box) => paintsOf(mine).some((own) => intersects(own, box));
    return others.flatMap((other) => {
      const theirs = !path.startsWith(`${other} > `) && theirsAt(index, other);
      return theirs ? paintsOf(theirs).filter(reaches) : [];
    });
  };
  return [side(0), side(1)];
}

/** Whether another changed element's border box overlaps the member's on a side, as main decides it. */
function overlapped(at: PlaceOf, path: string, others: string[]): boolean {
  return others.some(
    (other) =>
      !path.startsWith(`${other} > `) &&
      ([0, 1] as const).some((side) => {
        const [mine, theirs] = [at(side, path), at(side, other)];
        return !!mine && !!theirs && visible(mine.border) && intersects(mine.border, theirs.border);
      }),
  );
}

/**
 * The first of `paths` that a crop can frame. Main's choice comes first, unchanged: members whose box
 * no other change overlaps, compared by their boxes alone, with nothing masked. So wherever main
 * frames a member, this frames the same one in the same place. Only when main frames none (or with
 * `mainOnly`, never) does a member count what it paints outside its box (#1466), with what other
 * changes paint masked, and then a member another change overlaps, by its own pixels outside that
 * change (#1470).
 */
function firstMemberFrame(
  ctx: RenderCtx,
  [paths, at, others]: [string[], PlaceOf, string[]],
  pngs: [PNG, PNG],
  mainOnly: boolean,
) {
  const bare = (side: 0 | 1, path: string) => {
    const place = at(side, path);
    return place && { border: place.border, painted: [] };
  };
  const covered = new Set(paths.filter((path) => overlapped(at, path, others)));
  const open = paths.filter((path) => !covered.has(path));
  for (const path of open) {
    const found = memberFrame(ctx, [bare(0, path), bare(1, path)], [[], []], pngs);
    if (found) return found;
  }
  if (mainOnly) return;
  for (const path of open.concat([...covered])) {
    const found = memberFrame(ctx, [at(0, path), at(1, path)], coverOf(at, path, others), pngs);
    if (found) return found;
  }
}

/** The maps that say where members sit in a pair's screenshots, or undefined when a state has no map on a side. */
function pairMaps(ctx: RenderCtx, input: SectionInput, state: PairState): [StyleMap, StyleMap] | undefined {
  if (state === 'rest') return input.maps;
  const before = stateLocationMap(ctx, ctx.beforeDir, `${input.surface}.${state}`);
  const after = stateLocationMap(ctx, ctx.afterDir, `${input.surface}.${state}`);
  // Align base paths to the head, as the rest maps are, so a path names the same element on both sides.
  return before && after ? [presentationBeforeMap(before, after), after] : undefined;
}

/**
 * Whether both crops of `box`, as written, hold every member whole wherever that side shows it. The
 * image text then says the group is shown, not only its first member (#1606).
 */
function holdsGroup(ctx: RenderCtx, input: SectionInput, state: PairState, box: Box, pngs: [PNG, PNG]): boolean {
  const { paths } = input.section;
  const maps = paths.length > 1 ? pairMaps(ctx, input, state) : undefined;
  if (!maps) return false;
  const written = writtenRects(ctx, { box, pngA: pngs[0], pngB: pngs[1] });
  return paths.every((path) => {
    const shown = ([0, 1] as const).filter(
      (side) => isExposed(maps[side], path, pngs[side].height) && !hiddenByAncestor(maps[side], path),
    );
    return (
      shown.length > 0 &&
      shown.every((side) => {
        const rect = screenshotRectOf(maps[side].elements[path]);
        return !!rect && contains(written[side], rectToBox(rect));
      })
    );
  });
}

function sectionFrame(
  ctx: RenderCtx,
  input: SectionInput,
  pngs: [PNG, PNG],
  state: PairState,
  [moved, mainOnly]: [boolean, boolean] = [true, false],
) {
  const { section } = input;
  if (section.paths.length <= 1) return;
  const maps = pairMaps(ctx, input, state);
  // Rest locations do not say where members sit in a state screenshot, so keep main's frame without both state maps.
  if (!maps) return;
  const rect = (side: 0 | 1, path: string) => screenshotRectOf(maps[side].elements[path]);
  const [before, after] = pngs;
  const group = unionRects(
    section.paths.flatMap((path) => [rect(0, path), rect(1, path)].filter((r) => r !== undefined)),
  );
  // Only the part of the group the screenshots show has to fit main's frame.
  const shown = group && onCanvas(group, before, after);
  // When main's crop cuts a member on a side, it moves to hold every member if the group fits in it.
  // Exposure is checked in the maps the crop is found with: a state's members may be hidden at rest.
  // Without `moved` (the moved pair was not kept), the frame is main's.
  const fit = groupFit(
    ctx,
    shown,
    input.box,
    pngs,
    () => moved && hasExposedChangedEntry(maps[0], maps[1], section.paths, pngs),
  );
  if (fit === true) return;
  if (fit) return { box: fit, whole: true, maps };
  // Prefer the member shown highest: its head location, or its base location when hidden on head.
  // The caption claims no order, only that the member shown changed.
  const shows = (side: 0 | 1, path: string) =>
    isExposed(maps[side], path, pngs[side].height) && !hiddenByAncestor(maps[side], path);
  const exposedAt = (side: 0 | 1, path: string) => (shows(side, path) ? rect(side, path) : undefined);
  const shownAt = (path: string) =>
    [exposedAt(1, path), exposedAt(0, path)].map((r) => r && rectToBox(r)).find(visible);
  const position = (path: string) => shownAt(path) ?? { x: Infinity, y: Infinity };
  const byShown = (l: string, r: string) =>
    position(l).y - position(r).y ||
    position(l).x - position(r).x ||
    section.paths.indexOf(l) - section.paths.indexOf(r);
  // A member hidden on both sides cannot be the one the pair shows, whatever paints over it.
  const candidates = [...section.paths].sort(byShown).filter((path) => shows(0, path) || shows(1, path));
  return firstMemberFrame(ctx, [candidates, memberPlaces(maps), input.otherChanges ?? []], pngs, mainOnly);
}

function statePair(
  ctx: RenderCtx,
  input: SectionInput,
  state: PairState,
): {
  md: string[];
  images: CropImages;
  size?: PairSize;
  what?: string;
  omitted?: boolean;
  evidence?: CropEvidence;
} {
  const pngs = state === 'rest' ? input.pngs : screenshotPair(ctx, input.surface, `.${state}`);
  const [pngA, pngB] = pngs;
  if (!pngA || !pngB) {
    const reason =
      state === 'rest'
        ? (cropNote(input.box, pngA, pngB) ?? '').slice(1, -1)
        : `No :${state} screenshot in these capture sets (re-capture to compare both sides in :${state}).`;
    return {
      md: ['', reason ? `_${reason}_` : ''],
      images: {} as CropImages,
      ...(reason ? { evidence: { reason } } : {}),
    };
  }
  return renderStatePair(ctx, input, state, [pngA, pngB]);
}

function renderStatePair(ctx: RenderCtx, input: SectionInput, state: PairState, pngs: [PNG, PNG]) {
  const [budget, seq] = [{ ...ctx.crops }, input.seq.crop];
  const frame = sectionFrame(ctx, input, pngs, state);
  const pair = framedPair(ctx, input, state, pngs, frame);
  // Whether main, dropping the moved pair, would frame no member here.
  const framesNone = () => !sectionFrame(ctx, input, pngs, state, [false, true]);
  if (
    !frame ||
    !('whole' in frame) ||
    keepsMovedPair(ctx, budget, frame, pair.images, [pngs, input.section.paths, framesNone, input.otherChanges ?? []])
  )
    return pair;
  // The moved pair did not fit the crop budget, or downscaling erased its change: take it back and
  // frame one member, as main does.
  unwriteBudgetedPair(
    ctx,
    budget,
    [pair.images.before, pair.images.after].filter((rel) => rel !== undefined),
  );
  input.seq.crop = seq;
  return framedPair(ctx, input, state, pngs, sectionFrame(ctx, input, pngs, state, [false, false]));
}

/** What a pair of a whole section shows: every member when the crop holds them all, else the first. */
function groupWords(section: ChangeSection, whole: boolean): string {
  const count = section.paths.length;
  if (whole) return `${count === 2 ? 'both' : `all ${count}`} changed ${plural(section.noun)}`;
  return `${count > 1 ? 'the first' : 'the'} ${section.title.toLowerCase().replace(/s$/, '')}`;
}

function framedPair(
  ctx: RenderCtx,
  input: SectionInput,
  state: PairState,
  pngs: [PNG, PNG],
  frame: ReturnType<typeof sectionFrame>,
) {
  const { section, box } = input;
  const [pngA, pngB] = pngs;
  const cropBox = frame?.box ?? box;
  // A crop that holds the whole group is main's frame, moved: it says what main says.
  const member = frame && !('whole' in frame) ? frame : undefined;
  if (!cropBox || (!frame && !hasExposedChangedEntry(input.maps[0], input.maps[1], section.paths, pngs))) {
    // Both screenshots exist, so no changed element shows in them: a crop would mislead.
    const evidence: CropEvidence = { visualEvidence: 'not-rendered', reason: MISLEADING_CROP_REASON };
    return { md: ['', cropNote(box, pngA, pngB) ?? ''], images: {} as CropImages, evidence };
  }
  const what = member
    ? `one changed ${section.noun}`
    : groupWords(section, holdsGroup(ctx, input, state, cropBox, [pngA, pngB]));
  const pair = renderCropPair(ctx, {
    surface: input.surface,
    suffix: String(++input.seq.crop),
    box: cropBox,
    sideBoxes: member?.sideBoxes,
    pngA,
    pngB,
    rectsA: [],
    rectsB: [],
    what: `${what}${state === 'rest' ? '' : ` in :${state}`}`,
    captions: { annotated: '', zoom: (factor) => `magnified ${factor}×` },
    alsoInView: (windows) => input.alsoInView?.(windows, state),
  })!;
  if (member && pair.images.after) pair.md.push('', `<sub>Showing ${escapeHtmlAttribute(what)}.</sub>`);
  return { ...pair, what };
}
type SectionPairs = {
  meta: import('./section-meta.js').SectionMetaPair[];
  md: string[];
  images: CropImages;
  stateImages: Record<string, CropImages>;
  omitted: false | 'budget' | 'max-crops';
  size?: PairSize;
  evidence?: CropEvidence;
};

/** Why a section has no crop, kept in report.json (`visualEvidence` only when the pair would mislead). */
type CropEvidence = { visualEvidence?: 'not-rendered'; reason: string };

/** Fill the resting or state image slots from one pair. */
function applyPairImages(out: SectionPairs, state: PairState, pair: { images: CropImages; size?: PairSize }) {
  if (state === 'rest') {
    out.images = pair.images;
    if ('size' in pair) out.size = pair.size;
    return;
  }
  if (pair.images.after || pair.images.before) {
    out.stateImages[state] = pair.images;
    if (!out.size && 'size' in pair) out.size = pair.size;
  }
}

/** A state-only section still publishes the first state's pair as `images`. */
function restingImages(images: CropImages, stateImages: Record<string, CropImages>): CropImages {
  return images.before || images.after
    ? images
    : (Object.values(stateImages).find((p) => p.after || p.before) ?? images);
}

function appendPairMarkdown(
  ctx: RenderCtx,
  input: SectionInput,
  out: SectionPairs,
  pair: ReturnType<typeof statePair>,
) {
  for (const line of pair.md) {
    // The opening ✂️ line already names omitted crops once (rule 5).
    if (ctx.cropGaps && 'omitted' in pair && pair.omitted && line.includes('_Crop omitted:')) continue;
    out.md.push(line);
  }
  if ('omitted' in pair && pair.omitted) {
    if (!out.omitted) ctx.cropGaps?.push({ reason: cropGapReason(ctx.crops), where: input.surface });
    out.omitted = 'budget';
  }
}

function sectionPairs(ctx: RenderCtx, input: SectionInput) {
  const out: SectionPairs = { md: [], images: {}, stateImages: {}, omitted: false, meta: [] };
  if (input.cropsAllowed === false) {
    ctx.cropGaps?.push({ reason: 'max-crops', where: input.surface });
    out.omitted = 'max-crops';
    return out;
  }
  for (const state of input.section.states) {
    const pair = statePair(ctx, input, state);
    if ('evidence' in pair) out.evidence ??= pair.evidence;
    if (ctx.layout === 'visual-first' && state !== 'rest') out.md.push('', `**While ${STATE_WORDS[state]}**`);
    appendPairMarkdown(ctx, input, out, pair);
    applyPairImages(out, state, pair);
    if (ctx.sections && pair.images.before && pair.images.after && 'size' in pair && pair.size)
      out.meta.push({
        state,
        before: pair.images.before,
        after: pair.images.after,
        width: pair.size.w,
        height: pair.size.h,
        what: pair.what!,
        ...(pair.size.base ? { baseWidth: pair.size.base.w, baseHeight: pair.size.base.h } : {}),
      });
  }
  out.images = restingImages(out.images, out.stateImages);
  return out;
}
function sectionWhereMaps(ctx: RenderCtx, input: SectionInput, shown: boolean): WhereMap[] {
  if (!shown) {
    if (input.cropsAllowed === false || input.section.paths.length <= 1) return [];
    input.seq.crop++;
  }
  const head = input.pngs[1];
  const location = (side: 0 | 1, path: string) => screenshotRectOf(input.maps[side].elements[path]);
  return ([0, 1] as const).flatMap((side) => {
    const page = input.pngs[side];
    if (!page) return [];
    const rects = input.section.paths
      .filter((p) => {
        const rect = location(1, p);
        return side === 1 || !rect || !head || pageBoxes([rect], { w: head.width, h: head.height }).length === 0;
      })
      .map((p) => location(side, p))
      .filter((r): r is NonNullable<typeof r> => !!r);
    const map = writeWhereMap(ctx, {
      surface: input.surface,
      suffix: `${input.seq.crop}-${side}`,
      page,
      side: side ? 'after' : 'before',
      rects,
    });
    return map ? [map] : [];
  });
}
function renderSurfaceLayerSection(ctx: RenderCtx, input: SectionInput, page: string) {
  const { section } = input;
  const pairs = sectionPairs(ctx, { ...input, section: { ...section, paths: [], states: [] } });
  const ref = registerSection(ctx, section);
  return {
    md: [
      '',
      '### Interaction states not compared',
      ...(ref ? [ref] : []),
      '',
      `_On ${page}_`,
      '',
      stateLayerLine(section.findings),
      ...pairs.md,
      ...stateLayerFold(section.findings),
      ...(ref ? [SECTION_END] : []),
    ],
    region: {
      paths: [],
      before: null,
      after: null,
      images: pairs.images,
      ...(pairs.omitted
        ? { cropOmitted: pairs.omitted }
        : pairs.images.after
          ? {}
          : { reason: stateLayerLine(section.findings) }),
    },
  };
}

/** The Where map lines, or in the visual-first layout the page label when no map is shown. */
function placeLines(ctx: RenderCtx, where: WhereMap[], title: string, page: string, visualFirst: boolean): string[] {
  if (visualFirst && !where.length) return ['', `_On ${page}_`];
  return where.flatMap((map) => ['', whereMapLine(ctx, map, title, page)]);
}

/** Why the section has no crop: the budget or crop cap, else (visual-first) the first missing pair's reason. */
function cropGap(pairs: SectionPairs, visualFirst: boolean) {
  if (pairs.omitted) return { cropOmitted: pairs.omitted };
  const shown = pairs.images.after || Object.values(pairs.stateImages).some((p) => p.after);
  return visualFirst && !shown ? pairs.evidence : {};
}

/** The elements a section's sentence names. */
function sectionSubject(section: ChangeSection, maps: [StyleMap, StyleMap]): SectionSubject {
  const entry = entryOf(maps, section.paths[0]);
  return {
    tag: entry?.tag ?? '',
    cls: entry?.cls ?? '',
    path: section.paths[0],
    texts: section.paths.map((p) => entryOf(maps, p)?.text ?? ''),
    count: section.paths.length,
    sameSelectorCount: section.sameSelectorCount,
  };
}

/**
 * The change apart from which elements made it, for folding the same change on different elements
 * across pages (#1512): the sentence with the elements as `\0`, and a key of the selector label and
 * every element's exact findings (longhands, values, states, pseudo-elements) and size change, so
 * only elements one page would put in one section fold. Undefined, so it never
 * folds that way, unless every element changed exactly alike, by its own state only (a trigger on
 * another element is a different element on each page), and by the same size.
 */
function foldableChange(
  section: ChangeSection,
  maps: [StyleMap, StyleMap],
  sources: ReturnType<typeof lineSources> | undefined,
  summarize: NonNullable<Parameters<typeof sectionLine>[3]>,
): { sentence: string; key: string } | undefined {
  if (section.findings.some((f) => f.kind === 'state' && f.path !== subjectPath(f))) return undefined;
  const props = (list: PropChange[]) => list.map((p) => JSON.stringify([p.prop, p.before, p.after])).sort();
  // Each element's findings, grouped once: a section can hold many elements.
  const byPath = new Map<string, ChangeSection['findings']>();
  for (const f of section.findings) {
    const list = byPath.get(subjectPath(f));
    if (list) list.push(f);
    else byPath.set(subjectPath(f), [f]);
  }
  const exact = (p: string) =>
    JSON.stringify(
      (byPath.get(p) ?? [])
        // Every field but which element (path, class, component name; a state's target path).
        .map((f) =>
          JSON.stringify(
            Object.entries({ ...f, ...(f.kind === 'state' ? { sub: pseudoOf(f) ?? '' } : {}) })
              .filter(([key]) => !['path', 'cls', 'component'].includes(key))
              .map(([key, value]) => [key, key === 'props' ? props(value as PropChange[]) : value])
              .sort(([a], [b]) => String(a).localeCompare(String(b))),
          ),
        )
        .sort(),
    );
  const size = (p: string) => {
    const a = maps[0].elements[p]?.rect;
    const b = maps[1].elements[p]?.rect;
    return a && b ? [b[2] - a[2], b[3] - a[3]] : null;
  };
  const each = section.paths.map((p) => JSON.stringify([exact(p), size(p)]));
  if (!each.length || each.some((key) => key !== each[0])) return undefined;
  const sentence = sectionLine(section, maps, sources, summarize, '\0');
  // The selector label, as on one page: elements fold only where one page would give them one section.
  return sentence.includes('\0') ? { sentence, key: JSON.stringify([section.selector, each[0]]) } : undefined;
}

/**
 * Record a rendered change section's copy for folding across pages: its page, elements, findings,
 * what it added to the missing-crop and downscaled counts since `counted`, and its foldable change.
 */
function recordCopy(
  ctx: RenderCtx,
  { section, maps, surface }: SectionInput,
  a: {
    page: string;
    counted: { gaps: number; downscaled: number };
    sources: ReturnType<typeof lineSources> | undefined;
    summarize: ReturnType<typeof visualPropertySummary> | undefined;
  },
): void {
  const change = a.summarize ? foldableChange(section, maps, a.sources, a.summarize) : undefined;
  ctx.sections!.copies.set(ctx.sections!.metas.length - 1, {
    surface,
    page: a.page,
    paths: section.paths,
    findings: JSON.stringify(section.findings.map((f) => JSON.stringify(f)).sort()),
    gaps: ctx.cropGaps?.slice(a.counted.gaps) ?? [],
    downscaled: ctx.crops.downscaled - a.counted.downscaled,
    ...(change ? { change, subject: sectionSubject(section, maps) } : {}),
  });
}

export function renderChangeSection(ctx: RenderCtx, input: SectionInput) {
  const { section, maps } = input;
  const page = formatSurfaceWithContext(input.surface, maps[0], maps[1]);
  if (ctx.layout === 'visual-first' && section.paths[0] === SURFACE_SUBJECT)
    return renderSurfaceLayerSection(ctx, input, page);
  const summarize = ctx.layout === 'visual-first' ? visualPropertySummary(maps) : undefined;
  const paths = section.paths;
  const counted = { gaps: ctx.cropGaps?.length ?? 0, downscaled: ctx.crops.downscaled };
  const pairs = sectionPairs(ctx, input);
  const where = sectionWhereMaps(ctx, input, Boolean(pairs.images.after));
  const ref = registerSection(ctx, section, input, pairs, where);
  const sources = summarize ? lineSources(section, maps) : undefined;
  if (ref) recordCopy(ctx, input, { page, counted, sources, summarize });
  const boxes = (side: 0 | 1) =>
    paths.reduce<Box | null>((box, p) => unionVisibleBoxes(box, paddedRect(maps[side].elements[p], ctx.padBy)), null);
  return {
    md: [
      '',
      `### ${section.title}`,
      ...(ref ? [ref] : []),
      '',
      sectionLine(section, maps, sources, summarize),
      ...placeLines(ctx, where, section.title, page, Boolean(summarize)),
      ...pairs.md,
      ...(summarize ? visualCssDetails(section, summarize) : cssDetailLines(section.findings)),
      ...input.details,
      ...(ref ? [SECTION_END] : []),
    ],
    region: {
      paths,
      before: boxes(0),
      after: boxes(1),
      images: pairs.images,
      ...(pairs.size ? { size: pairs.size } : {}),
      ...(Object.keys(pairs.stateImages).length ? { stateImages: pairs.stateImages } : {}),
      ...(where.length ? { where: where.map(whereReceipt) } : {}),
      ...cropGap(pairs, Boolean(summarize)),
    },
  };
}

function ownerSubject(maps: [StyleMap, StyleMap], finding: StateFinding): SectionSubject {
  const entry = entryOf(maps, finding.path);
  const tag = (finding.path.split('>').pop() ?? '').trim().replace(/[:.[].*$/, '') || 'element';
  return {
    tag: entry?.tag ?? tag,
    cls: entry?.cls ?? finding.cls ?? '',
    path: finding.path,
    texts: [entry?.text ?? ''],
    count: 1,
    sameSelectorCount: 1,
  };
}

function ownerNames(sources: StateSource[], findings: StateFinding[], maps: [StyleMap, StyleMap]): Set<StateSource> {
  const nounOf = (owner: string) =>
    sectionNoun(
      ownerSubject(
        maps,
        findings.find((f) => f.path === owner)!,
      ),
    );
  const byNoun = new Map<string, Set<string>>();
  for (const owner of sources.flatMap((source) => source.owners))
    byNoun.set(nounOf(owner), new Set([...(byNoun.get(nounOf(owner)) ?? []), owner]));
  return new Set(
    sources.filter((source) => source.owners.length === 1 && byNoun.get(nounOf(source.owners[0]))!.size > 1),
  );
}

const BORDER_COLOR = /^border(?:-(?:top|right|bottom|left|(?:block|inline)-(?:start|end)))?-color$/;

const BORDER_SIDES = ['top', 'right', 'bottom', 'left'];

function absentRestingPseudo(map: StyleMap, entry: ElementEntry, pseudo: string): boolean {
  if (pseudo === '::before' || pseudo === '::after') {
    return (entry.pseudo?.[pseudo]?.content ?? map.defaults[entry.tag + pseudo]?.content) === 'none';
  }
  const display = entry.style.display ?? map.defaults[entry.tag]?.display;
  return pseudo === '::marker' && display !== undefined && !display.split(' ').includes('list-item');
}

function restingStyle(map: StyleMap, other: StyleMap, target: string, pseudo?: string) {
  const entry = map.elements[target];
  if (!entry || (pseudo && absentRestingPseudo(map, entry, pseudo))) return {};
  const [overrides, defaults] = layer(map, other, entry, pseudo ?? null);
  return { ...defaults, ...overrides };
}

function drawsBorderSide(style: Record<string, string>, part: string): boolean {
  const line = style[`${part}-style`];
  const width = style[`${part}-width`];
  return Boolean(line && !isNonValue(line) && !['none', 'hidden'].includes(line) && width !== '0px');
}

const stateDeltasByMap = new WeakMap<NonNullable<StyleMap['states']>, Map<string, Record<string, string>[]>>();

function stateDeltasByTarget(states: StyleMap['states']) {
  if (!states) return undefined;
  const cached = stateDeltasByMap.get(states);
  if (cached) return cached;
  const index = new Map<string, Record<string, string>[]>();
  for (const layers of Object.values(states)) {
    for (const targets of Object.values(layers)) {
      for (const [target, delta] of Object.entries(targets)) {
        const deltas = index.get(target);
        if (deltas) deltas.push(delta);
        else index.set(target, [delta]);
      }
    }
  }
  stateDeltasByMap.set(states, index);
  return index;
}

function capturedStyles(maps: [StyleMap, StyleMap], finding: Exclude<Finding, { kind: 'dom' }>) {
  const target = subjectPath(finding);
  const pseudo = pseudoOf(finding);
  const sub = target + (pseudo ?? '');
  return maps.flatMap((map, side) => {
    const entry = map.elements[target];
    if (!entry) return [{}];
    const absent = pseudo && absentRestingPseudo(map, entry, pseudo);
    // A pruned pseudo may be absent or have only default values.
    if (pseudo && !entry.pseudo?.[pseudo] && !absent) return [{}];
    const rest = restingStyle(map, maps[1 - side], target, pseudo);
    // `content: none` marks a state where the box does not exist only for ::before and ::after.
    const generated = pseudo === '::before' || pseudo === '::after';
    const states = (stateDeltasByTarget(map.states)?.get(sub) ?? []).flatMap((delta) =>
      (generated && delta.content === 'none') || Object.values(delta).every((value) => value === '(gone)')
        ? []
        : [{ ...rest, ...delta }],
    );
    return absent ? states : [rest, ...states];
  });
}

function drawsBorder(styles: Record<string, string>[]) {
  return styles.some((style) => BORDER_SIDES.some((side) => drawsBorderSide(style, `border-${side}`)));
}

function hasBorderColor(finding: Finding): finding is Exclude<Finding, { kind: 'dom' }> {
  return finding.kind !== 'dom' && finding.props.some((prop) => BORDER_COLOR.test(prop.prop));
}

/**
 * Surface groups share a representative only when their resolved state and border presentations agree:
 * colours (their follower labels), and every state value the state leaves alone, which reads as each
 * surface's own resting value (#1453). Other values are already in the findings' signature.
 */
export function visualPresentation(maps: [StyleMap, StyleMap], findings: Finding[]): string {
  const summarize = visualPropertySummary(maps);
  const presented = (f: Exclude<Finding, { kind: 'dom' }>, p: PropChange) =>
    /(?:^|-)color$/.test(p.prop) || (isStateFinding(f) && (isNonValue(p.before) || isNonValue(p.after)));
  return JSON.stringify(
    findings
      .filter((f) => isStateFinding(f) || hasBorderColor(f))
      .map((f) =>
        JSON.stringify([
          f.path,
          subjectPath(f),
          pseudoOf(f),
          isStateFinding(f) ? f.state : '',
          isStateFinding(f) && !ownState(f) ? sectionNoun(ownerSubject(maps, f)) : '',
          summarize(
            f,
            f.props.filter((p) => presented(f, p)),
          ),
        ]),
      )
      .sort(),
  );
}

function visualPropertySummary(maps: [StyleMap, StyleMap]) {
  return (finding: Exclude<Finding, { kind: 'dom' }>, props = finding.props) => {
    const target = subjectPath(finding);
    const pseudo = pseudoOf(finding);
    const missingPseudo = pseudo && maps.some((map) => !map.elements[target]?.pseudo?.[pseudo]);
    const resolveState = isStateFinding(finding) && !missingPseudo;
    const styles = hasBorderColor(finding) ? capturedStyles(maps, finding) : [];
    const drawn = drawsBorder(styles);
    const follows = (prop: PropChange) =>
      styles.length > 0 &&
      styles.every((style) => {
        const value = style[prop.prop];
        return value && !isNonValue(value) && value === style.color;
      });
    const followers = new Set(
      props.filter((prop) => BORDER_COLOR.test(prop.prop) && follows(prop)).map((prop) => prop.prop),
    );
    const allSidesFollow = BORDER_SIDES.every((side) => followers.has(`border-${side}-color`));
    const undrawn = (prop: string) => {
      if (!drawn) return true;
      if (allSidesFollow) return false;
      const side = BORDER_SIDES.find((side) => prop === `border-${side}-color`);
      return side !== undefined && !styles.some((style) => drawsBorderSide(style, `border-${side}`));
    };
    // Every state value the state leaves alone reads as the element's own resting value, so the CSS
    // row shows what the line states and elements that start from different values never group (#1453).
    const resolved = props.map((prop) =>
      resolveState
        ? { ...prop, before: resting(maps, target, 0, prop, pseudo), after: resting(maps, target, 1, prop, pseudo) }
        : prop,
    );
    return summarizePropsWithFollowOns(
      resolved,
      (prop) => undrawn(prop.prop) && (followers.has(prop.prop) || (prop.prop === 'border-color' && allSidesFollow)),
    );
  };
}

const DRAWN_FOLLOWERS = new Set(['outline-color', 'column-rule-color', '-webkit-text-stroke-color']);

function drawsColor(maps: [StyleMap, StyleMap], target: string, pseudo: string | undefined, prop: string): boolean {
  const drawn = (style: Record<string, string>, part: string) =>
    !['none', 'hidden', undefined].includes(style[`${part}-style`]) && style[`${part}-width`] !== '0px';
  return maps.some((map) => {
    const entry = map.elements[target];
    const style = (pseudo ? entry?.pseudo?.[pseudo] : entry?.style) ?? {};
    if (prop === 'outline-color') return drawn(style, 'outline');
    if (prop === 'column-rule-color') return drawn(style, 'column-rule');
    if (prop === '-webkit-text-stroke-color') return !['0px', undefined].includes(style['-webkit-text-stroke-width']);
    return false;
  });
}

function statedProps(
  maps: [StyleMap, StyleMap],
  target: string,
  changes: Array<{ props: PropChange[]; finding: StateFinding }>,
): StateProp[] {
  const summarize = visualPropertySummary(maps);
  return changes.flatMap(({ props, finding }) => {
    const pseudo = pseudoOf(finding);
    const styles = hasBorderColor(finding) ? capturedStyles(maps, finding) : [];
    const drawnBorder = drawsBorder(styles);
    const independentBorder = props.some(
      ({ prop }) =>
        BORDER_COLOR.test(prop) &&
        styles.some(
          (style) =>
            [style[prop], style.color].every((value) => value && !isNonValue(value)) && style[prop] !== style.color,
        ),
    );
    const draws = (prop: string) =>
      BORDER_COLOR.test(prop) ? drawnBorder || independentBorder : drawsColor(maps, target, pseudo, prop);
    const drawn = props.filter((p) => DRAWN_FOLLOWERS.has(p.prop) && draws(p.prop));
    return [
      ...summarize(
        finding,
        props.filter((p) => !drawn.includes(p)),
      ),
      ...drawn,
    ].map((p) => ({
      ...p,
      ...(pseudo ? { pseudo } : {}),
      ...(draws(p.prop) ? { painted: true as const } : {}),
    }));
  });
}

function sourceDriver(
  section: ChangeSection,
  maps: [StyleMap, StyleMap],
  source: StateSource,
  { firstStates, named }: { firstStates: StateFinding[]; named: Set<StateSource> },
): StateDriver | undefined {
  if (!source.owners.length) return undefined;
  const ownerOf = (path: string) => firstStates.find((f) => f.path === path)!;
  return {
    subject: ownerSubject(maps, ownerOf(source.owners[0])),
    owners: source.owners.length,

    ...(named.has(source) || source.owners.length > 1 || !entryOf(maps, source.owners[0])
      ? { name: 'label' as const }
      : {}),
  };
}

function resting(maps: [StyleMap, StyleMap], target: string, side: 0 | 1, prop: PropChange, pseudo?: string): string {
  const value = side === 0 ? prop.before : prop.after;
  if (value !== (side === 0 ? '(state does not change it)' : '(state no longer changes it)')) return value;
  const entry = maps[side].elements[target];
  if (pseudo) return entry?.pseudo?.[pseudo]?.[prop.prop] ?? value;
  // An ordinary element's resting value is its own style, else its tag default.
  return entry ? (entry.style[prop.prop] ?? maps[side].defaults[entry.tag]?.[prop.prop] ?? value) : value;
}

function stated(maps: [StyleMap, StyleMap], target: string, changes: StateFinding[]) {
  return statedProps(
    maps,
    target,
    changes.map((f) => ({
      finding: f,
      props: f.props.map((p) => ({
        ...p,
        before: resting(maps, target, 0, p, pseudoOf(f)),
        after: resting(maps, target, 1, p, pseudoOf(f)),
      })),
    })),
  );
}

function lineSources(section: ChangeSection, maps: [StyleMap, StyleMap]) {
  const sources = stateSources(section, (changes) =>
    JSON.stringify(
      withoutColorEchoes(stated(maps, section.paths[0], changes))
        .map((p) => [p.prop, p.pseudo ?? '', p.before, p.after])
        .sort(),
    ),
  );
  const firstStates = section.findings.filter(isStateFinding);
  const named = ownerNames(sources, firstStates, maps);
  return sources.map((source) => ({
    ...source,
    props: stated(maps, section.paths[0], source.changes),
    driver: sourceDriver(section, maps, source, { firstStates, named }),
  }));
}
