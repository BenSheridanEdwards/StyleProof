import { collectElevatedNavigableChromeAdds, type ElevatedNavigableChrome } from './chrome-navigable-gate.js';
import type { DiffCounts } from './diff.js';
import { surfaceBase } from './change-groups.js';
import { contentSurfaces } from './report/content-layer.js';
import { pagesAndWidths } from './report/regions.js';
import { plural, sectionNoun } from './report/section-title.js';
import { structureGateRenderCtx, type RenderCtx } from './report/shared.js';
import {
  collectElevatedVisibleStructure,
  combinedStructureElevationCount,
  structureChangeIdentity,
  withElevatedVisibleStructureCounts,
  type ElevatedVisibleStructureResult,
} from './visible-structure-gate.js';

/** Structure changes the verdict treats as reviewable even with the content layer off. */
export type StructureElevation = {
  /** Navigable Global chrome additions (#766). */
  chrome: ElevatedNavigableChrome;
  /** Visible element adds/removes on paired surfaces. */
  visible: ElevatedVisibleStructureResult;
  /** DOM changes the two elevate, each counted once. */
  dom: number;
};

/**
 * Navigable Global chrome (#766) and visible paired-surface add/remove elevate into
 * reviewableCounts even when --include-content is off: structure is always on the maps.
 * Migration mode elevates nothing. The diff CLI and the report share this, so their
 * verdicts agree.
 */
export function collectStructureElevation(opts: {
  beforeDir: string;
  afterDir: string;
  migration: boolean;
  surfacePaths: Map<string, Set<string>>;
  surfaceKeyOf: (captureKey: string) => string | undefined;
}): StructureElevation {
  if (opts.migration) {
    return { chrome: { count: 0, elevated: [] }, visible: { count: 0, elevated: [] }, dom: 0 };
  }

  const dirs = opts;
  const ctx = structureGateRenderCtx(dirs.beforeDir, dirs.afterDir);
  const shared = { ...dirs, ctx, withContent: contentSurfaces(ctx) };
  const chrome = collectElevatedNavigableChromeAdds(shared);
  const visible = collectElevatedVisibleStructure(shared);

  return {
    chrome,
    visible,
    dom: combinedStructureElevationCount(
      visible,
      chrome.elevated.map((e) => e.change),
    ),
  };
}

/** Count elevated structure as reviewable DOM evidence. */
export function elevateReviewable(
  truth: { reviewableCounts: DiffCounts; hasReviewableEvidence: boolean },
  elevation: StructureElevation,
): { reviewableCounts: DiffCounts; hasReviewableEvidence: boolean } {
  return {
    reviewableCounts: withElevatedVisibleStructureCounts(truth.reviewableCounts, elevation.dom),
    hasReviewableEvidence: truth.hasReviewableEvidence || elevation.dom > 0,
  };
}

/** One line naming the elements it counts, all with the same name, change and pages. */
export type NamedStructureLine = { line: string; elements: number };

const DOCUMENT_ORDER = new Intl.Collator('en', { numeric: true });

/**
 * The elements the elevation counts, named the way the report names a restyled element, with their
 * pages in the summary's bounded wording: "The Rows link was added on `index` at 1280px wide." (#1611).
 * A name holds on every page listed: labels that differ between pages fall back to the class or tag.
 * Elements that would read the same are one counted line ("2 Help links were removed from …"), and
 * lines follow the elements' order on the page.
 */
export function namedStructureElevation(
  ctx: RenderCtx,
  elevation: StructureElevation,
  surfaceKeyOf: (captureKey: string) => string | undefined = () => undefined,
): NamedStructureLine[] {
  const visibleIds = new Set(elevation.visible.elevated.map((e) => structureChangeIdentity(e.change)));
  const chromeOnly = elevation.chrome.elevated.filter((e) => !visibleIds.has(structureChangeIdentity(e.change)));
  const elements = [...elevation.visible.elevated, ...chromeOnly].sort(
    (a, b) =>
      DOCUMENT_ORDER.compare(a.change.path, b.change.path) || DOCUMENT_ORDER.compare(a.surfaces[0], b.surfaces[0]),
  );
  const lines = new Map<string, { noun: string; verb: string; where: string; elements: number }>();
  for (const { change, surfaces } of elements) {
    const added = change.change === 'added';
    const entries = surfaces.map(
      (surface) => ctx.load(added ? ctx.afterDir : ctx.beforeDir, surface).elements[change.path],
    );
    const noun = sectionNoun({
      tag: entries.find(Boolean)?.tag ?? '',
      cls: change.cls,
      path: change.path,
      texts: entries.map((entry) => entry?.text ?? ''),
    });
    const verb = added ? 'added on' : 'removed from';
    const where = pagesAndWidths(surfaces, (key) => surfaceKeyOf(key) ?? surfaceBase(key));
    const key = `${noun}\0${verb}\0${where}`;
    const same = lines.get(key);
    if (same) same.elements++;
    else lines.set(key, { noun, verb, where, elements: 1 });
  }
  return [...lines.values()].map(({ noun, verb, where, elements: n }) => ({
    line: n === 1 ? `The ${noun} was ${verb} ${where}.` : `${n} ${plural(noun)} were ${verb} ${where}.`,
    elements: n,
  }));
}
