import type { ElementEntry, StyleMap } from './capture.js';

/**
 * Structural correspondence between base and head captures. Certification keys
 * every element by its structural path, so path churn that leaves an element
 * visually where it was (a sibling inserted, a wrapper added) would read as
 * remove + add — and, structure being advisory, a real restyle on it would
 * vanish. Conservative passes rewrite the BEFORE map onto the head's paths:
 *
 *   0. own-text identity — where the capture recorded own text (`captureText`), an
 *      element whose tag + own text is unique on both sides pairs wherever it moved
 *      (a sibling inserted, a group re-parented), with the same hashed identities
 *      along the path. Its ancestors pair when every identified descendant agrees on
 *      one destination of the same tag/class/component; its unidentified descendants
 *      follow. Text is compared in memory only, never emitted.
 *   1. content shift — same hashed semantic path pattern, tag, class, own-text
 *      length and component on both sides pair k-th to k-th, only while the group
 *      is the same size on both sides (an nth-child shift, never an add/remove),
 *      and no member was already placed, or shown in place, by own-text identity.
 *      A move that reads as a rename in place is dropped: captured own text that
 *      differs, the same tag, class and component at each of its paths on both
 *      sides, unchanged sibling lists (same child paths and shapes on both sides)
 *      from each path's parent up to the root, and no other move (own-text identity
 *      or any group) shifting an element onto its base path or away from its head
 *      path.
 *      Moves that only permute paths present on both sides (a modifier class
 *      moved between same-shape siblings) are dropped: no sibling shifted.
 *   2. geometry — one-sided elements pair by tag + rect x/y/width + ownTextLength,
 *      unique on both sides, sharing an ancestor segment or re-nested. For
 *      certification the hashed identities along the path must also match.
 *
 * Ambiguous or incomplete signatures stay unmatched and fail closed as before.
 */

/** A path rewrite: the corresponding head path, or null to drop the entry. */
type PathRemap = (elementPath: string) => string | null;

/** Re-key a record's entries through `remap`, dropping the ones it maps to null. */
function remapKeys<V>(record: Record<string, V>, remap: PathRemap, value: (v: V) => V = (v) => v): Record<string, V> {
  const out: Record<string, V> = {};
  for (const [key, entry] of Object.entries(record)) {
    const to = remap(key);
    if (to) out[to] = value(entry);
  }
  return out;
}

/** Rewrite a forced-state target key (`path` or `path::before` / `path::after`) by its host path, keeping the suffix. */
function remapTargetKey(target: string, remap: PathRemap): string | null {
  const pseudoAt = target.indexOf('::');
  if (pseudoAt === -1) return remap(target);
  const host = remap(target.slice(0, pseudoAt));
  return host === null ? null : host + target.slice(pseudoAt);
}

/** Clone a map with every element, forced-state owner/target, volatile, live-candidate and overlay path rewritten. */
function remapStyleMap(before: StyleMap, remap: PathRemap): StyleMap {
  // Owner and target paths remap independently; an unmatched target keeps its
  // concrete before path and surfaces as a one-sided state inventory.
  type Targets = NonNullable<StyleMap['states']>[string][string];
  const remapTarget: PathRemap = (target) => remapTargetKey(target, remap);
  const remapStateLayer = (layer: StyleMap['states']): StyleMap['states'] =>
    remapKeys(layer, remap, (byState) =>
      Object.fromEntries(
        Object.entries(byState).map(([name, targets]) => [name, remapKeys<Targets[string]>(targets, remapTarget)]),
      ),
    );
  const states = remapStateLayer(before.states ?? {});
  // The forced margin proof is keyed like `states`; left on stale paths, a moved target would read as unchanged.
  const proof = before.stateComputedValueStyle;
  const withPath = <T extends { path: string }>(items: T[] | undefined): T[] | undefined =>
    items?.flatMap((item) => {
      const to = remap(item.path);
      return to ? [{ ...item, path: to }] : [];
    });
  return {
    ...before,
    elements: remapKeys(before.elements, remap),
    states,
    ...(before.stateTargets
      ? {
          stateTargets: Object.fromEntries(
            Object.entries(before.stateTargets).map(([state, owners]) => [
              state,
              owners.map(remap).filter((owner): owner is string => owner !== null),
            ]),
          ),
        }
      : {}),
    ...(proof ? { stateComputedValueStyle: remapStateLayer(proof) } : {}),
    volatile: before.volatile?.map(remap).filter((p): p is string => p !== null),
    // Box declarations are keyed by element path too: a moved element keeps its own evidence (#1569).
    ...(before.reach?.boxDeclarations
      ? {
          reach: {
            ...before.reach,
            boxDeclarations: {
              ...before.reach.boxDeclarations,
              elements: remapKeys(before.reach.boxDeclarations.elements, remap),
            },
          },
        }
      : {}),
    liveCandidates: withPath(before.liveCandidates),
    overlays: withPath(before.overlays),
  };
}

// ─── pass 1: content shift ─────────────────────────────────────────────────────

const positionAgnostic = (elementPath: string): string => elementPath.replace(/:nth-child\(\d+\)/g, ':nth-child(*)');

/**
 * Privacy-safe identity across an nth-child shift: positional indexes normalized,
 * hashed semantic segments exact (a developer-authored identity replacement stays
 * structural). Empty anonymous elements stay unmatched.
 */
function contentCorrespondenceSignature(elementPath: string, element: ElementEntry): string | null {
  const className = element.cls.trim();
  const componentName = element.component?.name ?? '';
  if (!className && !componentName && element.ownTextLength === undefined) return null;
  return JSON.stringify([
    positionAgnostic(elementPath),
    element.tag,
    className,
    element.ownTextLength ?? null,
    componentName,
  ]);
}

function pathsByContentSignature(map: StyleMap): Map<string, string[]> {
  const pathsBySignature = new Map<string, string[]>();
  for (const [elementPath, element] of Object.entries(map.elements)) {
    const signature = contentCorrespondenceSignature(elementPath, element);
    if (signature) pathsBySignature.set(signature, [...(pathsBySignature.get(signature) ?? []), elementPath]);
  }
  return pathsBySignature;
}

/**
 * Keep only moves whose chain ends on a head path no base element moves away from
 * (a sibling inserted or removed). A closed cycle only permutes paths present on both sides,
 * as when a modifier class moves between same-shape siblings: that is a restyle.
 */
function withoutClosedPermutations(moves: Map<string, string>): Map<string, string> {
  const sourceOf = new Map([...moves].map(([beforePath, afterPath]) => [afterPath, beforePath]));
  const kept = new Map<string, string>();
  for (const tail of sourceOf.keys()) {
    if (moves.has(tail)) continue;
    for (let afterPath = tail, beforePath = sourceOf.get(tail); beforePath !== undefined;) {
      kept.set(beforePath, afterPath);
      [afterPath, beforePath] = [beforePath, sourceOf.get(beforePath)];
    }
  }
  return kept;
}

/** True only when both sides captured own text (`captureText`) and it is not the same text. */
function ownTextDiffers(before: ElementEntry | undefined, after: ElementEntry | undefined): boolean {
  return before?.text !== undefined && after?.text !== undefined && before.text !== after.text;
}

/** True when both entries exist and share tag, class and component: the same kind of element. */
function sameElementShape(before: ElementEntry | undefined, after: ElementEntry | undefined): boolean {
  return (
    before !== undefined &&
    after !== undefined &&
    before.tag === after.tag &&
    before.cls.trim() === after.cls.trim() &&
    (before.component?.name ?? '') === (after.component?.name ?? '')
  );
}

type PathMove = readonly [beforePath: string, afterPath: string];

/** Parent path → its children's paths with tag, class and component, as one comparable key. */
function siblingListShapes(map: StyleMap): Map<string, string> {
  const childrenByParent = new Map<string, string[]>();
  for (const [elementPath, element] of Object.entries(map.elements)) {
    const parent = parentPath(elementPath) ?? '';
    const children = childrenByParent.get(parent) ?? [];
    children.push(JSON.stringify([elementPath, element.tag, element.cls.trim(), element.component?.name ?? '']));
    childrenByParent.set(parent, children);
  }
  return new Map([...childrenByParent].map(([parent, children]) => [parent, children.sort().join('\n')]));
}

/**
 * True when a text-differing move is better explained by elements renamed in place (two sibling
 * labels renamed to texts of equal length) than by a shift. Each path must hold the same kind of
 * element (tag, class, component) on both sides. A shift needs a sibling inserted or removed
 * beside one of the elements or one of their ancestors, so every sibling list from each path's
 * parent up to the root must be unchanged: the same child paths with the same tag, class and
 * component on both sides. And no move may account for either occupant: an element shifted onto
 * the base path, or the base element at the head path shifted away, means the shift is the
 * explanation.
 * When an equal-length rename comes with an insertion and a removal, or a reorder, that leaves every position's paths, shapes and styles the same, the capture cannot tell a shift from renames in place; certification reads it as in place (best-effort, #1330).
 */
function isRenameInPlace(
  before: StyleMap,
  after: StyleMap,
  [beforePath, afterPath]: PathMove,
  shiftedOnto: Set<string>,
  shiftedAway: Set<string>,
  isUnchangedSiblingList: (parent: string) => boolean,
): boolean {
  if (
    !ownTextDiffers(before.elements[beforePath], after.elements[afterPath]) ||
    !sameElementShape(before.elements[beforePath], after.elements[beforePath]) ||
    !sameElementShape(before.elements[afterPath], after.elements[afterPath]) ||
    shiftedOnto.has(beforePath) ||
    shiftedAway.has(afterPath)
  ) {
    return false;
  }
  return (
    listsUnchangedToRoot(beforePath, isUnchangedSiblingList) && listsUnchangedToRoot(afterPath, isUnchangedSiblingList)
  );
}

/** True when every sibling list from the path's parent up to the root is unchanged. */
// Assumes every ancestor and sibling of both paths is in the captured map; a capture that omits wrapper elements can make a real shift read as a rename in place.
function listsUnchangedToRoot(elementPath: string, isUnchangedSiblingList: (parent: string) => boolean): boolean {
  for (let parent = parentPath(elementPath) ?? ''; ; parent = parentPath(parent) ?? '') {
    if (!isUnchangedSiblingList(parent)) return false;
    if (parent === '') return true;
  }
}

/** Lazily compares each parent's sibling list across the two maps; built only when a veto needs it. */
function unchangedSiblingLists(before: StyleMap, after: StyleMap): (parent: string) => boolean {
  let shapes: [Map<string, string>, Map<string, string>] | undefined;
  return (parent) => {
    shapes ??= [siblingListShapes(before), siblingListShapes(after)];
    return shapes[0].get(parent) === shapes[1].get(parent);
  };
}

/** base path → head path for elements whose identity is recognisable on both sides but whose path moved. */
function correspondingPathsByContentSignature(
  before: StyleMap,
  after: StyleMap,
  identified: Map<string, string>,
  inPlace: Set<string>,
): Map<string, string> {
  const bySignatureAfter = pathsByContentSignature(after);
  const identifiedTargets = new Set(identified.values());
  const candidates: PathMove[] = [];
  for (const [signature, beforePaths] of pathsByContentSignature(before)) {
    const afterPaths = bySignatureAfter.get(signature) ?? [];
    // A size change means a real add/remove somewhere in the group: stay concrete.
    if (afterPaths.length !== beforePaths.length) continue;
    // Own-text identity already placed part of this group; k-th pairing could contradict it.
    if (beforePaths.some((p) => identified.has(p)) || afterPaths.some((p) => identifiedTargets.has(p))) continue;
    const moves = beforePaths.flatMap((beforePath, i): PathMove[] =>
      afterPaths[i] !== beforePath ? [[beforePath, afterPaths[i]!]] : [],
    );
    // Own text shows an element stayed put; moving it, or something onto its path, contradicts that.
    if (moves.some(([beforePath, afterPath]) => inPlace.has(beforePath) || inPlace.has(afterPath))) continue;
    for (const move of moves) candidates.push(move);
  }
  // Drop closed permutations across every group first, so dropping a move below cannot open one.
  const shifts = withoutClosedPermutations(new Map(candidates));
  // A shift chain can span groups and own-text identity, so judge each occupant against every move.
  const everyMove: PathMove[] = [...identified, ...shifts];
  const shiftedOnto = new Set(everyMove.map(([, afterPath]) => afterPath));
  const shiftedAway = new Set(everyMove.map(([beforePath]) => beforePath));
  const isUnchangedSiblingList = unchangedSiblingLists(before, after);
  // A rename in place makes that k-th pairing a coincidence of length; the group's other moves stand.
  // No other move touches a dropped move's paths, so dropping it cannot break another chain.
  return new Map(
    [...shifts].filter(
      (move) => !isRenameInPlace(before, after, move, shiftedOnto, shiftedAway, isUnchangedSiblingList),
    ),
  );
}

/** Re-key base elements onto their head paths; an unmatched occupant of a claimed path is dropped. */
function applyPathMoves(before: StyleMap, beforeToAfter: Map<string, string>): StyleMap {
  if (beforeToAfter.size === 0) return before;
  // A matched element can move onto a path held by an ambiguous base element; that
  // occupant has no trustworthy head identity and must not overwrite the match.
  const displaced = new Set(
    [...beforeToAfter.values()].filter((afterPath) => afterPath in before.elements && !beforeToAfter.has(afterPath)),
  );
  return remapStyleMap(before, (p) => beforeToAfter.get(p) ?? (displaced.has(p) ? null : p));
}

/** Re-key identifiable base elements onto their head paths: own-text identity, plus the nth-child shift for the rest. */
export function correspondContentShiftedPaths(before: StyleMap, after: StyleMap): StyleMap {
  const identified = ownTextIdentityMoves(before, after);
  const inPlace = new Set(
    ownTextAnchors(before, after).flatMap(([beforePath, afterPath]) => (beforePath === afterPath ? [beforePath] : [])),
  );
  const shifted = correspondingPathsByContentSignature(before, after, identified, inPlace);

  return applyPathMoves(before, new Map([...shifted, ...identified]));
}

// ─── pass 2: geometry ──────────────────────────────────────────────────────────

/** Privacy-safe correspondence key, or null when the entry cannot be paired. */
export function correspondenceSignature(entry: ElementEntry | undefined): string | null {
  // Legacy maps without ownTextLength stay unpaired: geometry alone is not enough evidence.
  if (!entry?.rect || entry.ownTextLength === undefined) return null;
  const [x, y, width] = entry.rect;
  return JSON.stringify([entry.tag, x, y, width, entry.ownTextLength]);
}

/** Longest exact leading path-segment prefix (`a > b` style). */
export function sharedPathPrefix(beforePath: string, afterPath: string): string {
  const beforeSegs = beforePath.split(' > ');
  const afterSegs = afterPath.split(' > ');
  const shared: string[] = [];
  const limit = Math.min(beforeSegs.length, afterSegs.length);
  for (let i = 0; i < limit && beforeSegs[i] === afterSegs[i]; i++) shared.push(beforeSegs[i]!);
  return shared.join(' > ');
}

/** A non-empty shared ancestor segment, so unrelated subtrees with the same geometry cannot pair. */
export function hasMeaningfulSharedPrefix(beforePath: string, afterPath: string): boolean {
  return sharedPathPrefix(beforePath, afterPath).length > 0;
}

const positionAgnosticSegments = (elementPath: string): string[] => positionAgnostic(elementPath).split(' > ');

/** True when one path is the other with ancestor segments inserted (a wrapper added/removed around the same leaf). */
export function isReNestedPath(beforePath: string, afterPath: string): boolean {
  const before = positionAgnosticSegments(beforePath);
  const after = positionAgnosticSegments(afterPath);
  if (before.length === after.length) return false;
  const [shorter, longer] = before.length < after.length ? [before, after] : [after, before];
  if (shorter[shorter.length - 1] !== longer[longer.length - 1]) return false;
  let matched = 0;
  for (const segment of longer) if (matched < shorter.length && segment === shorter[matched]) matched++;
  return matched === shorter.length;
}

/** The hashed developer-authored identities along a path (`:sp-key(…)` segments), positional indexes ignored. */
const hashedIdentitySequence = (elementPath: string): string =>
  positionAgnosticSegments(elementPath)
    .filter((segment) => segment.includes(':sp-key('))
    .join(' > ');

export type CorrespondenceOptions = {
  /** Refuse to pair elements whose hashed identity sequence differs: an identity swap is structural. Certification sets this. */
  requireSameHashedIdentity?: boolean;
};

function indexBySignature(map: StyleMap, paths: string[]): Map<string, string[]> {
  const bySig = new Map<string, string[]>();
  for (const elementPath of paths) {
    const sig = correspondenceSignature(map.elements[elementPath]);
    if (sig !== null) bySig.set(sig, [...(bySig.get(sig) ?? []), elementPath]);
  }
  return bySig;
}

/** Conservative before→after path map among one-sided elements only (unique signature on both sides). */
export function correspondElementPaths(
  before: StyleMap,
  after: StyleMap,
  options: CorrespondenceOptions = {},
): Map<string, string> {
  const removed = Object.keys(before.elements).filter((p) => !(p in after.elements));
  const added = Object.keys(after.elements).filter((p) => !(p in before.elements));
  if (removed.length === 0 || added.length === 0) return new Map();
  const addedBySig = indexBySignature(after, added);
  const mapping = new Map<string, string>();
  for (const [sig, beforePaths] of indexBySignature(before, removed)) {
    const afterPaths = addedBySig.get(sig);
    if (beforePaths.length !== 1 || afterPaths?.length !== 1) continue;
    const [beforePath] = beforePaths;
    const [afterPath] = afterPaths;
    if (!hasMeaningfulSharedPrefix(beforePath, afterPath) && !isReNestedPath(beforePath, afterPath)) continue;
    if (options.requireSameHashedIdentity && hashedIdentitySequence(beforePath) !== hashedIdentitySequence(afterPath)) {
      continue;
    }
    mapping.set(beforePath, afterPath);
  }
  return mapping;
}

/** Clone a before map with matched element (and forced-state) paths rewritten; unmatched paths stay put. */
export function remapBeforeStyleMap(before: StyleMap, beforeToAfter: Map<string, string>): StyleMap {
  if (beforeToAfter.size === 0) return before;
  return remapStyleMap(before, (p) => beforeToAfter.get(p) ?? p);
}

// ─── pass 0: own-text identity ─────────────────────────────────────────────────

const parentPath = (elementPath: string): string | null => {
  const at = elementPath.lastIndexOf(' > ');
  return at === -1 ? null : elementPath.slice(0, at);
};

const isStrictAncestor = (ancestor: string, elementPath: string): boolean => elementPath.startsWith(`${ancestor} > `);

/** tag + own text → paths. Only captures taken with `captureText` carry text; nothing here is emitted. */
function pathsByOwnText(map: StyleMap): Map<string, string[]> {
  const byText = new Map<string, string[]>();
  for (const [elementPath, element] of Object.entries(map.elements)) {
    if (!element.text) continue;
    const key = JSON.stringify([element.tag, element.text]);
    const paths = byText.get(key);
    if (paths) paths.push(elementPath);
    else byText.set(key, [elementPath]);
  }
  return byText;
}

/** Elements whose tag + own text is unique on both sides: base path → head path (possibly unchanged). */
function ownTextAnchors(before: StyleMap, after: StyleMap): Array<[string, string]> {
  const afterByText = pathsByOwnText(after);
  const anchors: Array<[string, string]> = [];
  for (const [key, beforePaths] of pathsByOwnText(before)) {
    const afterPaths = afterByText.get(key);
    if (beforePaths.length === 1 && afterPaths?.length === 1) anchors.push([beforePaths[0]!, afterPaths[0]!]);
  }
  return anchors;
}

/**
 * Where each anchor, and each ancestor it walks up through, says its base path went.
 * The walk stops once one side's ancestor contains the other's (a wrapper added or
 * removed); an anchor that did not move votes its whole ancestor chain in place.
 */
function destinationVotes(anchors: Array<[string, string]>): Map<string, Set<string>> {
  const votes = new Map<string, Set<string>>();
  for (const [beforePath, afterPath] of anchors) {
    let [b, a]: Array<string | null> = [beforePath, afterPath];
    while (b && a && !isStrictAncestor(b, a) && !isStrictAncestor(a, b)) {
      votes.set(b, (votes.get(b) ?? new Set<string>()).add(a));
      [b, a] = [parentPath(b), parentPath(a)];
    }
  }
  return votes;
}

/** An ancestor pairs only onto the same tag/class/component; an anchor's own text already names it. */
function samePairableShape(
  before: ElementEntry | undefined,
  after: ElementEntry | undefined,
  anchor: boolean,
): boolean {
  if (!before || !after || before.tag !== after.tag) return false;
  return anchor || (before.cls === after.cls && before.component?.name === after.component?.name);
}

/** Moves every vote agrees on, one base path to one head path, with the same hashed identities along the path. */
function unanimousMoves(
  before: StyleMap,
  after: StyleMap,
  anchors: Array<[string, string]>,
  votes: Map<string, Set<string>>,
): Map<string, string> {
  const claims = new Map<string, number>();
  for (const targets of votes.values()) for (const target of targets) claims.set(target, (claims.get(target) ?? 0) + 1);
  const anchorPaths = new Set(anchors.map(([beforePath]) => beforePath));
  const moves = new Map<string, string>();
  for (const [beforePath, targets] of votes) {
    const [afterPath] = [...targets];
    if (targets.size !== 1 || afterPath === beforePath || claims.get(afterPath!) !== 1) continue;
    const anchor = anchorPaths.has(beforePath);
    if (!samePairableShape(before.elements[beforePath], after.elements[afterPath!], anchor)) continue;
    if (hashedIdentitySequence(beforePath) === hashedIdentitySequence(afterPath!)) moves.set(beforePath, afterPath!);
  }
  return moves;
}

/** The head path of an unidentified element inside a moved ancestor, when the head captured it. */
function followMovedAncestor(elementPath: string, moves: Map<string, string>, after: StyleMap): string | null {
  for (let ancestor = parentPath(elementPath); ancestor; ancestor = parentPath(ancestor)) {
    const to = moves.get(ancestor);
    if (to === undefined) continue;
    const target = to + elementPath.slice(ancestor.length);
    return target in after.elements ? target : null;
  }
  return null;
}

/** base path → head path for identified elements and the subtrees they carry; a contested target stays concrete. */
function ownTextIdentityMoves(before: StyleMap, after: StyleMap): Map<string, string> {
  const anchors = ownTextAnchors(before, after);
  const votes = destinationVotes(anchors);
  const moves = unanimousMoves(before, after, anchors, votes);
  if (moves.size === 0) return moves;
  const sourcesByTarget = new Map<string, string[]>();
  for (const beforePath of Object.keys(before.elements)) {
    // An element with its own (contested or in-place) vote never follows an ancestor.
    const target =
      moves.get(beforePath) ?? (votes.has(beforePath) ? null : followMovedAncestor(beforePath, moves, after));
    if (target) sourcesByTarget.set(target, [...(sourcesByTarget.get(target) ?? []), beforePath]);
  }
  return new Map(
    [...sourcesByTarget].flatMap(([target, sources]) => (sources.length === 1 ? [[sources[0]!, target] as const] : [])),
  );
}

/** Presentation shares every certifier content shift, then applies broader geometry pairing. */
export function presentationBeforeMap(before: StyleMap, after: StyleMap): StyleMap {
  const shifted = correspondContentShiftedPaths(before, after);

  return remapBeforeStyleMap(shifted, correspondElementPaths(shifted, after));
}

/** Certification: own-text identity and content shift first, then geometry among whatever is still one-sided. */
export function correspondBeforeMap(before: StyleMap, after: StyleMap): StyleMap {
  const shifted = correspondContentShiftedPaths(before, after);
  return remapBeforeStyleMap(shifted, correspondElementPaths(shifted, after, { requireSameHashedIdentity: true }));
}
