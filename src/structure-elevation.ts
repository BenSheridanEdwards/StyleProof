import { collectElevatedNavigableChromeAdds, type ElevatedNavigableChrome } from './chrome-navigable-gate.js';
import type { DiffCounts } from './diff.js';
import { andList } from './report/change-line.js';
import { contentSurfaces } from './report/content-layer.js';
import { sectionNoun } from './report/section-title.js';
import { formatSurfaceWithContext, structureGateRenderCtx, type RenderCtx } from './report/shared.js';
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

/**
 * Each element the elevation counts, named the way the report names a restyled element and with
 * the pages it is on: "The Rows link was added on index @ 1280." (#1611). One line per counted element.
 */
export function namedStructureElevation(ctx: RenderCtx, elevation: StructureElevation): string[] {
  const visibleIds = new Set(elevation.visible.elevated.map((e) => structureChangeIdentity(e.change)));
  const chromeOnly = elevation.chrome.elevated.filter((e) => !visibleIds.has(structureChangeIdentity(e.change)));
  return [...elevation.visible.elevated, ...chromeOnly].map(({ change, surfaces }) => {
    const added = change.change === 'added';
    const maps = surfaces.map((surface) => ({ surface, map: ctx.load(added ? ctx.afterDir : ctx.beforeDir, surface) }));
    const entry = maps.map(({ map }) => map.elements[change.path]).find(Boolean);
    const noun = sectionNoun({ tag: entry?.tag ?? '', cls: change.cls, path: change.path, texts: [entry?.text ?? ''] });
    const pages = andList(maps.map(({ surface, map }) => formatSurfaceWithContext(surface, map)));
    return `The ${noun} was ${added ? 'added on' : 'removed from'} ${pages}.`;
  });
}
