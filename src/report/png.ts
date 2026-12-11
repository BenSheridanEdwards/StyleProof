import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { Rect } from '../capture.js';
import { fillRect, type RGB } from '../png-util.js';
import { writeEntry } from './entry.js';
import { type Box } from './geometry.js';

/** A crop plus the document-space origin it was taken from. */
export type Crop = { png: PNG; ox: number; oy: number };

/** The rectangle of `src` that `cropPng` cuts: `w` × `h` centred on `box`, kept on the canvas. */
export function cutRect(src: PNG, box: Box, w: number, h: number): Box {
  const x = Math.max(0, Math.min(Math.round(box.x + box.w / 2 - w / 2), src.width - w));
  const y = Math.max(0, Math.min(Math.round(box.y + box.h / 2 - h / 2), src.height - h));
  return { x, y, w: Math.min(w, src.width), h: Math.min(h, src.height) };
}

/** Fixed-size crop centred on the box, clamped to the image. */
export function cropPng(src: PNG, box: Box, w: number, h: number): Crop {
  const cut = cutRect(src, box, w, h);
  const out = new PNG({ width: cut.w, height: cut.h });
  PNG.bitblt(src, out, cut.x, cut.y, cut.w, cut.h, 0, 0);
  return { png: out, ox: cut.x, oy: cut.y };
}

/** Deterministic 2×2 box average; duplicate the edge pixel for odd dimensions. */
export function halvePng(src: PNG): PNG {
  const out = new PNG({ width: Math.ceil(src.width / 2), height: Math.ceil(src.height / 2) });

  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const left = x * 2;
      const right = Math.min(left + 1, src.width - 1);
      const top = y * 2;
      const bottom = Math.min(top + 1, src.height - 1);

      for (let c = 0; c < 4; c++) {
        const value = (px: number, py: number) => src.data[(py * src.width + px) * 4 + c];
        out.data[(y * out.width + x) * 4 + c] = Math.round(
          (value(left, top) + value(right, top) + value(left, bottom) + value(right, bottom)) / 4,
        );
      }
    }
  }

  return out;
}

// Lossless but lean: opaque output, max deflate, adaptive filtering. Never lossy —
// these images are eyeballed for intentional change.
const PNG_OPTS = { deflateLevel: 9, filterType: -1, colorType: 2, inputColorType: 6 } as const;

export function encodePng(png: PNG): Buffer {
  return PNG.sync.write(png, PNG_OPTS);
}

export function writePng(file: string, png: PNG): void {
  writeEntry(file, encodePng(png));
}

export function readPng(file: string): PNG | null {
  return fs.existsSync(file) ? PNG.sync.read(fs.readFileSync(file)) : null;
}

/**
 * A surface key the stem keeps whole: lower-case letters, digits and `-`, then one `@` and the
 * width's decimal digits. Replacing that `@` with `-` loses nothing: the width is the digits after
 * the last `-`, and the key is what comes before it.
 */
const LOSSLESS_SURFACE = /^[a-z0-9-]+@\d+$/;

/**
 * The file-name stem of a surface, different for every two different keys. A lossless key keeps
 * its present name (`hero@1280` → `hero-1280`). Any other key (non-ASCII letters, `_`, capitals,
 * which a case-insensitive file system folds, anything else the readable form replaces) keeps
 * that readable form and gains `-h` and the first 10 hex digits of the key's SHA-256
 * (`ボタン--default@1280` → `-----default-1280-h<10 hex>`): the same on every run and machine.
 * A lossless stem ends in the width's digits and a marked one in `h<hex>`, so the two never meet;
 * two marked keys meet only if 40 bits of SHA-256 match, which `assertDistinctSurfaceStems` refuses.
 */
export function surfaceStem(surface: string): string {
  const readable = surface.replace(/[^a-z0-9-]/gi, '-');
  if (LOSSLESS_SURFACE.test(surface)) return readable;
  return `${readable}-h${createHash('sha256').update(surface, 'utf8').digest('hex').slice(0, 10)}`;
}

/** Path-safe, report-unique crop stem: `hero@1280` + `3` → `crops/hero-1280-3`. */
export const cropStem = (surface: string, suffix: string): string => `crops/${surfaceStem(surface)}-${suffix}`;

/** Fail rather than let two surfaces of one report write the same image files. */
export function assertDistinctSurfaceStems(surfaces: Iterable<string>): void {
  const owners = new Map<string, string>();
  for (const surface of surfaces) {
    const stem = surfaceStem(surface);
    const other = owners.get(stem);
    if (other !== undefined && other !== surface)
      throw new Error(
        `styleproof: surfaces '${other}' and '${surface}' would share the image files crops/${stem}-*; rename one of them.`,
      );
    owners.set(stem, surface);
  }
}

// A magenta no real UI palette uses, drawn hollow so the UI underneath stays visible.
const HILITE: RGB = [255, 0, 200];
function strokeRect(png: PNG, x: number, y: number, w: number, h: number, t = 2): void {
  fillRect(png, x, y, w, t, HILITE);
  fillRect(png, x, y + h - t, w, t, HILITE);
  fillRect(png, x, y, t, h, HILITE);
  fillRect(png, x + w - t, y, t, h, HILITE);
}

/** Clone a crop and outline each rect (page coords mapped via the crop origin). */
export function annotateCrop(crop: Crop, rects: Rect[]): { png: PNG; highlighted: boolean } {
  const out = new PNG({ width: crop.png.width, height: crop.png.height });
  PNG.bitblt(crop.png, out, 0, 0, crop.png.width, crop.png.height, 0, 0);
  let highlighted = false;
  for (const [rx, ry, rw, rh] of rects) {
    if (rw <= 0 || rh <= 0) continue;
    const left = Math.max(0, rx - crop.ox);
    const top = Math.max(0, ry - crop.oy);
    const right = Math.min(crop.png.width, rx - crop.ox + rw);
    const bottom = Math.min(crop.png.height, ry - crop.oy + rh);
    if (right <= left || bottom <= top) continue;
    strokeRect(out, left, top, right - left, bottom - top, Math.min(2, right - left, bottom - top));
    highlighted = true;
  }
  return { png: out, highlighted };
}

/** One before|after image: two panels on a dark canvas with a divider (captions live in markdown). */
export function compositePair(before: PNG, after: PNG): PNG {
  const PAD = 20;
  const GAP = 28;
  const w = Math.max(before.width, after.width);
  const h = Math.max(before.height, after.height);
  const width = PAD + w + GAP + w + PAD;
  const canvas = new PNG({ width, height: PAD + h + PAD });
  fillRect(canvas, 0, 0, width, canvas.height, [13, 17, 23]); // GitHub dark
  const rightX = PAD + w + GAP;
  PNG.bitblt(before, canvas, 0, 0, before.width, before.height, PAD, PAD);
  PNG.bitblt(after, canvas, 0, 0, after.width, after.height, rightX, PAD);
  fillRect(canvas, PAD + w + GAP / 2 - 1, PAD, 2, h, [48, 54, 61]); // divider
  return canvas;
}

// Nearest-neighbour so the zoom invents no colours that weren't captured.
function scalePng(src: PNG, s: number): PNG {
  if (s <= 1) return src;
  const out = new PNG({ width: src.width * s, height: src.height * s });
  for (let y = 0; y < out.height; y++) {
    const sy = Math.floor(y / s);
    for (let x = 0; x < out.width; x++) {
      const si = (sy * src.width + Math.floor(x / s)) << 2;
      const oi = (y * out.width + x) << 2;
      out.data.set(src.data.subarray(si, si + 4), oi);
    }
  }
  return out;
}

/** Magnified crop of the box with the change rects outlined (stroke scaled to stay visible). */
export function zoomCrop(src: PNG, box: Box, rects: Rect[], factor: number): PNG {
  const crop = cropPng(src, box, box.w, box.h);
  const scaled = scalePng(crop.png, factor);
  const t = Math.max(2, factor);
  for (const [rx, ry, rw, rh] of rects) {
    strokeRect(scaled, (rx - crop.ox) * factor, (ry - crop.oy) * factor, rw * factor, rh * factor, t);
  }
  return scaled;
}

/** Write a before|after composite under `outDir`. */
export function writeComposite(outDir: string, rel: string, pair: [PNG, PNG]): void {
  writePng(path.join(outDir, rel), compositePair(pair[0], pair[1]));
}
