import type { StyleMap } from '../capture.js';
import { prettyLabel } from '../change-groups.js';
import { SURFACE_SUBJECT, buildChangeSections, sectionEvidenceKey, type ChangeSection } from './change-sections.js';
import { sectionNoun, sectionText, sectionTitle, shortText } from './section-title.js';
import {
  hasExposedChangedEntry,
  presentationMaps,
  screenshotPair,
  type ChangeGroup,
  type RenderCtx,
} from './shared.js';
import { claimSpacing, siblingSpacingChanges } from './sibling-spacing.js';

/**
 * One change = one section across pages (gap 4). Change groups collapse surfaces whose findings are
 * identical as a whole; a change that is identical on two pages whose other findings differ would
 * otherwise get one section per page. A section over the same elements (path and own text) that
 * would render the same on each page (exact properties and values, Show the CSS rows, sentence
 * values resolved on each page, size change and folded rows) is shown once, by the group rendered first, and names every element and surface it covers. Any
 * difference keeps the sections apart.
 */

/** One group's copy of a section: where it was captured and the maps it was read from. */
type Member = { surfaces: string[]; maps: [StyleMap, StyleMap]; section: ChangeSection };

/** What a shown section covers across every group it stands for. */
export type SectionAcross = {
  title: string;
  noun: string;
  /** Own text of each distinct element (an element on several surfaces counts once). */
  texts: string[];
  sameSelectorCount: number;
  /** Each element's size change on each surface, for a size claim that holds everywhere. */
  sizes: Array<{ dw: number; dh: number } | undefined>;
  /** Every capture key the change is on, in render order. */
  surfaces: string[];
};

/** Where a later group's copy is shown instead: that section's representative surface, paths and title. */
export type SectionShownIn = { representative: string; paths: string[]; title: string };

export type CrossPagePlan = {
  across: Map<string, SectionAcross>;
  shownIn: Map<string, SectionShownIn>;
};

const slot = (surface: string, section: Pick<ChangeSection, 'paths'>): string => `${surface}\0${section.paths[0]}`;
const textOf = (maps: [StyleMap, StyleMap], path: string): string =>
  (maps[1].elements[path] ?? maps[0].elements[path])?.text ?? '';
/** An element is the same on two surfaces when its path and own text match. */
const identity = (path: string, text: string): string => `${path}\0${text.replace(/\s+/g, ' ').trim()}`;

const entryOf = ({ maps, section }: Member) => maps[1].elements[section.paths[0]] ?? maps[0].elements[section.paths[0]];

/** Own text of each distinct element across the members, in member order. */
function distinctTexts(members: Member[]): string[] {
  const elements = new Map<string, string>();
  for (const { maps, section } of members)
    for (const p of section.paths) {
      const text = textOf(maps, p);
      if (!elements.has(identity(p, text))) elements.set(identity(p, text), text);
    }
  return [...elements.values()];
}

/** Elements with the section's selector label (and short text, for a text-derived noun) on every page shown. */
function sameSelectorElements(members: Member[], selector: string, text: string | null): number {
  const same = new Set<string>();
  for (const { maps, section } of members) {
    const page = maps[1].elements[section.paths[0]] ? maps[1] : maps[0];
    for (const [p, e] of Object.entries(page.elements))
      if (prettyLabel(p, e.cls) === selector && (!text || shortText(e.text ?? '') === text))
        same.add(identity(p, e.text ?? ''));
  }
  return same.size;
}

function sizesOf(members: Member[]): SectionAcross['sizes'] {
  return members.flatMap(({ maps, section }) =>
    section.paths.map((p) => {
      const [a, b] = [maps[0].elements[p]?.rect, maps[1].elements[p]?.rect];
      return a && b ? { dw: b[2] - a[2], dh: b[3] - a[3] } : undefined;
    }),
  );
}

function acrossOf(members: Member[]): SectionAcross {
  const [first] = members;
  const entry = entryOf(first);
  const texts = distinctTexts(members);
  const subject = { tag: entry?.tag ?? '', cls: entry?.cls ?? '', path: first.section.paths[0], texts };
  const sameSelectorCount = Math.max(
    sameSelectorElements(members, first.section.selector, sectionText(subject)),
    texts.length,
  );
  const full = { ...subject, count: texts.length, sameSelectorCount };
  return {
    title: sectionTitle(full),
    noun: sectionNoun(full),
    texts,
    sameSelectorCount,
    sizes: sizesOf(members),
    surfaces: [...new Set(members.flatMap((m) => m.surfaces))],
  };
}

/**
 * How many of the section's pairs (at rest and in each state) its page can render: both screenshots
 * exist and show a changed element, as renderChangeSection requires before cropping.
 */
function renderablePairs(ctx: RenderCtx, { surface, maps, section }: Member & { surface: string }): number {
  return section.states.filter((state) => {
    const pngs = screenshotPair(ctx, surface, state === 'rest' ? '' : `.${state}`);
    return Boolean(pngs[0] && pngs[1]) && hasExposedChangedEntry(maps[0], maps[1], section.paths, pngs);
  }).length;
}

/**
 * Plan which groups' sections merge. The copy with the best visual evidence shows the change, and
 * the first in render order among equals.
 */
export function planCrossPageSections(ctx: RenderCtx, groups: ChangeGroup[]): CrossPagePlan {
  const byKey = new Map<string, Array<Member & { surface: string }>>();
  for (const cg of groups) {
    if (!cg.rep.findings.length) continue;
    const maps = presentationMaps(ctx, cg.rep.sd.surface);
    const sections = buildChangeSections(cg.rep.findings, maps, true);
    // A section that sibling spacing lines attach to stays per page: those lines are the page's own.
    const spacing = siblingSpacingChanges(ctx.load(ctx.beforeDir, cg.rep.sd.surface), maps[1]);
    const keys = sections.map((s) => {
      const evidence = claimSpacing(spacing, s.paths, new Set()).length
        ? null
        : sectionEvidenceKey(s, maps, cg.rep.folded ?? []);
      // Only the same elements (path and own text) merge, so the shown section names every element,
      // and lists every element path, exactly as each page's own section would.
      return evidence && JSON.stringify([evidence, s.paths.map((p) => identity(p, textOf(maps, p))).sort()]);
    });
    sections.forEach((section, i) => {
      const key = keys[i];
      // Surface-wide state layers, sections whose elements render differently, and a key split in
      // one group (owners not shared) stay per page.
      if (section.paths[0] === SURFACE_SUBJECT || key === null || keys.indexOf(key) !== keys.lastIndexOf(key)) return;
      const members = byKey.get(key) ?? [];
      members.push({ surface: cg.rep.sd.surface, surfaces: cg.surfaces, maps, section });
      byKey.set(key, members);
    });
  }
  const plan: CrossPagePlan = { across: new Map(), shownIn: new Map() };
  for (const candidates of byKey.values()) {
    if (candidates.length < 2) continue;
    // The copy with the most before/after pairs it can render is shown; render order breaks ties.
    const pairs = new Map(candidates.map((m) => [m, renderablePairs(ctx, m)]));
    const shown = candidates.reduce((best, m) => (pairs.get(m)! > pairs.get(best)! ? m : best));
    const rest = candidates.filter((m) => m !== shown);
    // Names and counts are read from the shown copy first; the page list stays in render order.
    const across = { ...acrossOf([shown, ...rest]), surfaces: [...new Set(candidates.flatMap((m) => m.surfaces))] };
    plan.across.set(slot(shown.surface, shown.section), across);
    for (const member of rest)
      plan.shownIn.set(slot(member.surface, member.section), {
        representative: shown.surface,
        paths: shown.section.paths,
        title: across.title,
      });
  }
  return plan;
}

/** The section's cross-page role: shown for several groups (`across`), shown in another group (`shownIn`), or neither. */
export function crossPageRole(ctx: RenderCtx, surface: string, section: Pick<ChangeSection, 'paths'>) {
  const key = slot(surface, section);
  return { across: ctx.crossPage?.across.get(key), shownIn: ctx.crossPage?.shownIn.get(key) };
}
