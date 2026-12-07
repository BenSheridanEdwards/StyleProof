import type { StyleMap } from '../capture.js';
import type { Finding } from '../diff.js';
import { tokenIndex } from '../describe.js';
import {
  SURFACE_SUBJECT,
  buildChangeSections,
  renderedSectionText,
  sectionEvidenceKey,
  subjectPath,
  type ChangeSection,
} from './change-sections.js';
import { cropChangeParts } from './markdown.js';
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
 * otherwise get one section per page. Copies merge only when each, rendered on its own page with
 * main's code, gives the same title, sentence, Show the CSS and folded rows over the same elements,
 * made by the same interaction triggers, with the same exact properties and values. The shown copy
 * is then exactly what each page would show; only its "On" line adds the other pages. Any
 * difference keeps the copies apart.
 */

/** One group's copy of a section: where it was captured and the maps it was read from. */
type Member = { surface: string; surfaces: string[]; maps: [StyleMap, StyleMap]; section: ChangeSection };

/** What a shown section adds for the copies it stands for: every capture key, in render order. */
export type SectionAcross = { surfaces: string[] };

/** Where a later group's copy is shown instead: that section's representative surface, paths and title. */
export type SectionShownIn = { representative: string; paths: string[]; title: string };

export type CrossPagePlan = {
  across: Map<string, SectionAcross>;
  shownIn: Map<string, SectionShownIn>;
};

/** A group's visual-first sections in the order the renderer renders them. */
export type RenderOrder = (sections: ChangeSection[], maps: [StyleMap, StyleMap]) => ChangeSection[];

const slot = (surface: string, section: Pick<ChangeSection, 'paths'>): string => `${surface}\0${section.paths[0]}`;
const textOf = (maps: [StyleMap, StyleMap], path: string): string =>
  (maps[1].elements[path] ?? maps[0].elements[path])?.text ?? '';
/** An element is the same on two surfaces when its path and own text match. */
const identity = (maps: [StyleMap, StyleMap], path: string): string =>
  `${path}\0${textOf(maps, path).replace(/\s+/g, ' ').trim()}`;

/**
 * What a section shows on its own page, without page-specific parts (page label, crops, Where
 * maps, boxes), or `null` when it must stay on its page: its rendered text and folded rows, its
 * elements, each state change as (trigger, target, state, values), and its exact properties and values.
 */
function mergeKey(
  ctx: RenderCtx,
  section: ChangeSection,
  maps: [StyleMap, StyleMap],
  folded: Finding[],
): string | null {
  const own = folded.filter((f) => section.paths.includes(subjectPath(f)));
  const evidence = sectionEvidenceKey(section, maps, own);
  if (evidence === null) return null;
  const describe = { tokensBefore: tokenIndex(maps[0].tokens), tokensAfter: tokenIndex(maps[1].tokens) };
  // Each state change as one tuple: which element's state (trigger) changed which element (target),
  // in which state, by how much. Separate trigger and target sets would let swapped pairs match.
  const interactions = section.findings.flatMap((f) =>
    f.kind === 'state'
      ? [
          JSON.stringify([
            identity(maps, f.path),
            identity(maps, subjectPath(f)),
            f.sub.slice(subjectPath(f).length),
            f.state,
            f.props.map((p) => [p.prop, p.before, p.after]).sort(),
          ]),
        ]
      : [],
  );
  return JSON.stringify([
    renderedSectionText(section, maps),
    cropChangeParts([], ctx.foldDetailsAt, describe, own).details,
    section.paths.map((p) => identity(maps, p)).sort(),
    interactions.sort(),
    evidence,
  ]);
}

/**
 * The pairs (at rest and in each state) a copy's page would show: none past the group's crop limit,
 * else those whose screenshots exist and show a changed element, as renderChangeSection requires
 * before cropping.
 */
function shownStates(ctx: RenderCtx, { surface, maps, section }: Member, index: number): Set<string> {
  if (index >= ctx.maxCrops) return new Set();
  return new Set(
    section.states.filter((state) => {
      const pngs = screenshotPair(ctx, surface, state === 'rest' ? '' : `.${state}`);
      return Boolean(pngs[0] && pngs[1]) && hasExposedChangedEntry(maps[0], maps[1], section.paths, pngs);
    }),
  );
}

/**
 * Plan which groups' sections merge. A merged section is always shown by its first copy in render
 * order, so it renders where main renders that copy, with the crop budget main gives it; the budget
 * only shrinks after it, and once it runs out it stays closed for every later copy. A later copy
 * joins only when its page would show no pair the shown copy's page would not; otherwise it keeps
 * its own section.
 */
export function planCrossPageSections(
  ctx: RenderCtx,
  groups: ChangeGroup[],
  inRenderOrder: RenderOrder,
): CrossPagePlan {
  const copies = new Map<string, Member[]>();
  const indexOf = new Map<Member, number>();
  for (const cg of groups) collectCopies(ctx, cg, inRenderOrder, { copies, indexOf });
  const plan: CrossPagePlan = { across: new Map(), shownIn: new Map() };
  for (const candidates of copies.values())
    for (const members of clusterCopies(ctx, candidates, indexOf)) if (members.length > 1) addMerge(plan, members);
  return plan;
}

/** Add a group's mergeable sections, in render order, to the copies of their merge key. */
function collectCopies(
  ctx: RenderCtx,
  cg: ChangeGroup,
  inRenderOrder: RenderOrder,
  into: { copies: Map<string, Member[]>; indexOf: Map<Member, number> },
): void {
  if (!cg.rep.findings.length) return;
  const maps = presentationMaps(ctx, cg.rep.sd.surface);
  const sections = inRenderOrder(buildChangeSections(cg.rep.findings, maps, true), maps);
  // A section that sibling spacing lines attach to stays per page: those lines are the page's own.
  const spacing = siblingSpacingChanges(ctx.load(ctx.beforeDir, cg.rep.sd.surface), maps[1]);
  const keys = sections.map((s) =>
    claimSpacing(spacing, s.paths, new Set()).length ? null : mergeKey(ctx, s, maps, cg.rep.folded ?? []),
  );
  sections.forEach((section, i) => {
    const key = keys[i];
    // Surface-wide state layers, sections that must stay on their page, and a key split in one
    // group (owners not shared) stay per page.
    if (section.paths[0] === SURFACE_SUBJECT || key === null || keys.indexOf(key) !== keys.lastIndexOf(key)) return;
    const member = { surface: cg.rep.sd.surface, surfaces: cg.surfaces, maps, section };
    into.indexOf.set(member, i);
    const members = into.copies.get(key) ?? [];
    members.push(member);
    into.copies.set(key, members);
  });
}

/**
 * Split one key's copies, in render order, into the sections that merge: each starts at a copy, and
 * a later copy joins the first whose page shows every pair it would show.
 */
function clusterCopies(ctx: RenderCtx, candidates: Member[], indexOf: Map<Member, number>): Member[][] {
  const clusters: Array<{ states: Set<string>; members: Member[] }> = [];
  for (const member of candidates) {
    const states = shownStates(ctx, member, indexOf.get(member)!);
    const cluster = clusters.find((c) => [...states].every((state) => c.states.has(state)));
    if (cluster) cluster.members.push(member);
    else clusters.push({ states, members: [member] });
  }
  return clusters.map((c) => c.members);
}

/** Record one merged section: its first member shows it, every later member points to it. */
function addMerge(plan: CrossPagePlan, [shown, ...rest]: Member[]): void {
  plan.across.set(slot(shown.surface, shown.section), {
    surfaces: [...new Set([shown, ...rest].flatMap((m) => m.surfaces))],
  });
  for (const member of rest)
    plan.shownIn.set(slot(member.surface, member.section), {
      representative: shown.surface,
      paths: shown.section.paths,
      title: shown.section.title,
    });
}

/** The section's cross-page role: shown for several groups (`across`), shown in another group (`shownIn`), or neither. */
export function crossPageRole(ctx: RenderCtx, surface: string, section: Pick<ChangeSection, 'paths'>) {
  const key = slot(surface, section);
  return { across: ctx.crossPage?.across.get(key), shownIn: ctx.crossPage?.shownIn.get(key) };
}
