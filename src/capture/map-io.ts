import fs from 'node:fs';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { isMapFile } from '../map-store.js';
import { readRegularFileNoFollow } from '../safe-filesystem.js';
import type { NavigableItem } from '../inventory.js';
import type { DataResidueEntry } from '../data-residue.js';
import type { StyleMap } from './types.js';

// Let CLI consumers distinguish unreadable maps without exposing raw parser or filesystem errors.
export class CaptureReadError extends Error {}

/** Write a style map to disk; gzipped when the path ends in `.gz`. */
export function saveStyleMap(filePath: string, map: StyleMap): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const json = JSON.stringify(map);
  fs.writeFileSync(filePath, filePath.endsWith('.gz') ? gzipSync(json) : json);
}

/**
 * Size caps for reading one style map. Real maps are kilobytes to a few MiB (and the
 * Action's evidence binding already refuses any capture file over 16 MiB), so these are
 * generous backstops: a hostile or corrupt capture — e.g. a gzip bomb uploaded by an
 * untrusted fork capture job — fails closed instead of exhausting the runner's memory.
 */
export const MAX_STYLE_MAP_FILE_BYTES = 256 * 1024 * 1024;
export const MAX_STYLE_MAP_DECOMPRESSED_BYTES = 1024 * 1024 * 1024;

export type StyleMapReadLimits = { maxFileBytes?: number; maxDecompressedBytes?: number };

/** Read a style map written by {@link saveStyleMap} (`.json` or `.json.gz`). */
export function loadStyleMap(filePath: string, limits: StyleMapReadLimits = {}): StyleMap {
  return parseStyleMap(filePath, limits);
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function valuesMatch(value: unknown, valid: (entry: unknown) => boolean): boolean {
  if (!record(value)) return false;
  for (const key in value) {
    if (Object.hasOwn(value, key) && !valid(value[key])) return false;
  }
  return true;
}

const props = (value: unknown): boolean => valuesMatch(value, (v) => typeof v === 'string');
const elementEntry = (value: unknown): boolean =>
  record(value) && typeof value.tag === 'string' && typeof value.cls === 'string' && props(value.style);

const positiveSize = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function validViewport(value: unknown): boolean {
  if (!record(value) || !positiveSize(value.width) || !positiveSize(value.height)) return false;
  for (const key of ['scrollX', 'scrollY']) {
    if (Object.hasOwn(value, key) && !Number.isFinite(value[key])) return false;
  }
  for (const key of ['documentHeight', 'screenshotHeight']) {
    if (Object.hasOwn(value, key) && !positiveSize(value[key])) return false;
  }
  return true;
}

function validLayers(value: unknown): boolean {
  // An explicit empty list means no forced layers. Keep new layer names forwards-compatible.
  return Array.isArray(value) && value.every((layer) => typeof layer === 'string' && layer.trim().length > 0);
}

// Check the required wire shape before caching or comparing. Legacy maps need no
// viewport, stateLayers or metadata. An empty record at any layer is legitimate.
function validCore(value: unknown): value is StyleMap {
  return (
    record(value) &&
    (!Object.hasOwn(value, 'viewport') || validViewport(value.viewport)) &&
    (!Object.hasOwn(value, 'stateLayers') || validLayers(value.stateLayers)) &&
    valuesMatch(value.defaults, props) &&
    valuesMatch(value.elements, elementEntry) &&
    valuesMatch(value.states, (owner) => valuesMatch(owner, (targets) => valuesMatch(targets, props)))
  );
}

function parseStyleMap(filePath: string, limits: StyleMapReadLimits = {}): StyleMap {
  const maxFileBytes = limits.maxFileBytes ?? MAX_STYLE_MAP_FILE_BYTES;
  const maxDecompressedBytes = limits.maxDecompressedBytes ?? MAX_STYLE_MAP_DECOMPRESSED_BYTES;
  let raw: Buffer;
  try {
    raw = readRegularFileNoFollow(filePath, maxFileBytes);
  } catch (e) {
    throw new CaptureReadError(`styleproof: cannot read capture ${filePath}: ${(e as Error).message}`, { cause: e });
  }
  const oversized = (): Error =>
    new CaptureReadError(
      `styleproof: capture ${filePath} is larger than the ${maxDecompressedBytes}-byte style-map limit once ` +
        'decompressed — refusing to parse it. A real map is far smaller; re-capture it.',
    );
  let bytes: Buffer;
  try {
    bytes = filePath.endsWith('.gz') ? gunzipSync(raw, { maxOutputLength: maxDecompressedBytes }) : raw;
  } catch (e) {
    // zlib throws a RangeError (ERR_BUFFER_TOO_LARGE) once output passes maxOutputLength.
    throw e instanceof RangeError ? oversized() : corruptCapture(filePath, e);
  }
  if (bytes.length > maxDecompressedBytes) throw oversized();
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch (e) {
    throw corruptCapture(filePath, e);
  }
  if (!validCore(parsed)) throw new CaptureReadError('styleproof: invalid style map structure');
  return parsed;
}

const MAX_SHARED_MAPS = 128;
const sharedMaps = new Map<string, { id: string; map: StyleMap }>();
let scopedMaps: typeof sharedMaps | undefined;
let requireNamedWidth = false;

/** Retain maps across a synchronous compare's audit passes; release them even if a reader throws. */
export function withStyleMapReadScope<T>(read: () => T, checkWidth = false): T {
  if (scopedMaps) return read();
  scopedMaps = new Map();
  requireNamedWidth = checkWidth;

  try {
    return read();
  } finally {
    scopedMaps = undefined;
    requireNamedWidth = false;
  }
}

function fileIdentity(filePath: string): string | undefined {
  try {
    const stat = fs.lstatSync(filePath, { bigint: true });

    // Same-size rewrites within one filesystem clock tick can retain this identity.
    return stat.isFile() ? [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':') : undefined;
  } catch {
    return undefined;
  }
}

function deepFreeze(map: StyleMap): StyleMap {
  const pending: object[] = [map];

  while (pending.length) {
    const value = pending.pop()!;
    Object.freeze(value);

    for (const child of Object.values(value)) {
      // JSON.parse creates plain objects and arrays in this realm.
      if (child instanceof Object) pending.push(child);
    }
  }

  return map;
}

/** Bounded internal process memo at default limits. Deep-frozen; keeps the StyleMap type for reader compatibility. */
export function loadSharedStyleMap(filePath: string): StyleMap {
  const map = readSharedMap(filePath);
  // Only bound comparisons treat the numeric artifact suffix as a claimed capture width.
  if (requireNamedWidth && map.viewport) {
    const width = /@(\d+)\.json(?:\.gz)?$/u.exec(path.basename(filePath))?.[1];
    if (width !== undefined && Number(width) !== map.viewport.width) {
      throw new CaptureReadError('styleproof: capture width does not match its name');
    }
  }
  return map;
}

function readSharedMap(filePath: string): StyleMap {
  const id = fileIdentity(filePath);

  if (id === undefined) return parseStyleMap(filePath);
  const key = path.resolve(filePath);
  const cached = scopedMaps?.get(key) ?? sharedMaps.get(key);

  if (cached?.id === id) {
    scopedMaps?.set(key, cached);

    return cached.map;
  }
  const map = deepFreeze(parseStyleMap(filePath));

  if (fileIdentity(filePath) === id) {
    sharedMaps.delete(key);
    sharedMaps.set(key, { id, map });
    scopedMaps?.set(key, { id, map });

    if (sharedMaps.size > MAX_SHARED_MAPS) sharedMaps.delete(sharedMaps.keys().next().value!);
  }

  return map;
}

function corruptCapture(filePath: string, e: unknown): Error {
  return new CaptureReadError(
    `styleproof: capture ${filePath} is corrupt or truncated (${(e as Error).message}). ` +
      'Re-capture it — a partial write or interrupted upload produces an unreadable .gz.',
    { cause: e },
  );
}

/** Capture key from a map filename (`home@1280.json.gz` → `home@1280`). */
export function captureKeyFromMapFile(filename: string): string {
  return filename.replace(/\.json(\.gz)?$/, '');
}

const mapFiles = (dir: string): string[] => fs.readdirSync(dir).filter(isMapFile);

/** `[captureKey, map]` for every map file in `dir`; `[]` when the dir is missing. */
export function loadDirMaps(dir: string): Array<[string, StyleMap]> {
  if (!fs.existsSync(dir)) return [];

  return mapFiles(dir).map((f) => [captureKeyFromMapFile(f), loadSharedStyleMap(path.join(dir, f))]);
}

/** Every surface map's navigable inventory, keyed by capture key, in the shape the inventory audit consumes. */
export function readInventories(dir: string): Array<{ inventory?: NavigableItem[]; surface: string }> {
  return mapFiles(dir).map((f) => {
    const m = loadSharedStyleMap(path.join(dir, f));
    const surface = captureKeyFromMapFile(f);
    return m.inventory ? { inventory: m.inventory, surface } : { surface };
  });
}

/** Every surface map's `dataResidue`, in the shape the data-residue audit consumes. */
export function readResidue(dir: string): Array<{ dataResidue?: DataResidueEntry[] }> {
  return mapFiles(dir).map((f) => {
    const m = loadSharedStyleMap(path.join(dir, f));
    return m.dataResidue ? { dataResidue: m.dataResidue } : {};
  });
}

/** Capture key → element paths it renders, unioned across `dirs` (feeds the shared-chrome tier). */
export function surfaceElementPaths(...dirs: string[]): Map<string, Set<string>> {
  const bySurface = new Map<string, Set<string>>();
  for (const dir of dirs) {
    for (const [surface, map] of loadDirMaps(dir)) {
      const set = bySurface.get(surface) ?? new Set<string>();
      for (const p of Object.keys(map.elements)) set.add(p);
      bySurface.set(surface, set);
    }
  }
  return bySurface;
}

/** Every capture key present as a map file in `dir`. */
export function captureKeysIn(dir: string): string[] {
  return fs.existsSync(dir) ? mapFiles(dir).map(captureKeyFromMapFile) : [];
}

/** Per capture key, the authoring `metadata.surfaceKey` from that map (if any). */
export function surfaceKeyByCaptureKey(dir: string): Map<string, string | undefined> {
  return new Map(loadDirMaps(dir).map(([key, map]) => [key, map.metadata?.surfaceKey]));
}

/** Authoring `surfaceKey` lookup across dirs: a later dir's defined value wins, undefined never clobbers. */
export function mergeSurfaceKeyLookup(...dirs: string[]): (captureKey: string) => string | undefined {
  const merged = new Map<string, string | undefined>();
  for (const dir of dirs) {
    for (const [k, v] of surfaceKeyByCaptureKey(dir)) {
      if (v !== undefined) merged.set(k, v);
      else if (!merged.has(k)) merged.set(k, undefined);
    }
  }
  return (captureKey) => merged.get(captureKey);
}
