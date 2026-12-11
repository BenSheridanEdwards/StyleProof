import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeMap, solidPng, writeCapture } from './helpers.mjs';

/**
 * The #1569 scenes: one page at 768px, as Chromium captures it. A capture records an element's
 * CSS Typed OM computed value wherever it differs from the used value (`computedValueStyle`), so
 * an `auto` box records `auto` and an authored `240px` records nothing. `typedOm: false` drops
 * those values, the shape of a capture that had none (a legacy map).
 */

/** Typed OM computed values of a box whose size the layout decides. */
const AUTO_BOX = {
  width: 'auto',
  'inline-size': 'auto',
  height: 'auto',
  'block-size': 'auto',
  'transform-origin': '50% 50%',
  'perspective-origin': '50% 50%',
};
/** An authored width and height: only the origins differ from the used values. */
const SIZED_BOX = { 'transform-origin': '50% 50%', 'perspective-origin': '50% 50%' };

const px = (n) => `${n}px`;
const origin = (w, h) => `${w / 2}px ${h / 2}px`;

/** A box's used size and origins, as getComputedStyle reports them. */
const box = (w, h) => ({
  width: px(w),
  'inline-size': px(w),
  height: px(h),
  'block-size': px(h),
  'transform-origin': origin(w, h),
  'perspective-origin': origin(w, h),
});

export const CARD = 'body > main > div:nth-child(1)';

/** A capture's winning box declarations for one element: `width`/`height` and their logical twins. */
export const declared = ({ width = '', height = '' } = {}) => ({
  width,
  'inline-size': width,
  height,
  'block-size': height,
  'transform-origin': '',
  'perspective-origin': '',
});

/** `map` as captureReach records it: an empty served-rule ledger and these box declarations. */
export const withEvidence = (map, elements) => ({
  ...map,
  reach: { version: 2, scope: 'compared', sheets: [], rules: [], boxDeclarations: { elements } },
});
export const COPY = 'body > main > p:nth-child(2)';
export const WRAP = 'body > main';
export const BUTTON = 'body > button:nth-child(2)';

/**
 * One page: a `main.wrap` holding the Card (`div.card`, authored width and height) and a copy
 * paragraph, then a Go button. The wrap's height follows its children, the button's width its
 * padding, so a change to either child moves the wrap the way a browser would.
 */
export function scene({
  cardWidth = 240,
  cardHeight = 40,
  cardPadding = 8,
  copyLines = 1,
  copyColor = 'rgb(17, 24, 39)',
  buttonColor = 'rgb(37, 99, 235)',
  buttonPadding = 16,
  typedOm = true,
  evidence = false,
} = {}) {
  const typed = (values) => (typedOm ? { computedValueStyle: values } : {});
  const cardBox = cardHeight + 2 * cardPadding;
  const copyHeight = 18 * copyLines;
  const wrapHeight = 20 + cardBox + 12 + copyHeight + 20;
  const buttonWidth = 40 + 2 * buttonPadding;
  const map = makeMap({
    elements: {
      body: { tag: 'body', rect: [0, 0, 768, 600], ownTextLength: 0, style: box(768, 600), ...typed(AUTO_BOX) },
      [WRAP]: {
        tag: 'main',
        cls: 'wrap',
        rect: [0, 0, 768, wrapHeight],
        ownTextLength: 0,
        style: box(768, wrapHeight),
        ...typed(AUTO_BOX),
      },
      [CARD]: {
        tag: 'div',
        cls: 'card',
        text: 'Card',
        ownTextLength: 4,
        rect: [20, 20, cardWidth + 2 * cardPadding, cardBox],
        style: {
          ...box(cardWidth, cardHeight),
          ...Object.fromEntries(['top', 'right', 'bottom', 'left'].map((side) => [`padding-${side}`, px(cardPadding)])),
          'background-color': 'rgb(255, 255, 255)',
        },
        ...typed(SIZED_BOX),
      },
      [COPY]: {
        tag: 'p',
        cls: 'copy',
        text: 'Hello'.repeat(copyLines),
        ownTextLength: 5 * copyLines,
        rect: [20, 32 + cardBox, 728, copyHeight],
        style: { ...box(728, copyHeight), color: copyColor },
        ...typed(AUTO_BOX),
      },
      [BUTTON]: {
        tag: 'button',
        cls: 'btn',
        text: 'Go',
        ownTextLength: 2,
        rect: [20, wrapHeight + 20, buttonWidth, 40],
        style: {
          ...box(buttonWidth, 40),
          'padding-left': px(buttonPadding),
          'padding-right': px(buttonPadding),
          'background-color': buttonColor,
        },
        ...typed(AUTO_BOX),
      },
    },
  });
  // With captureReach the capture records the Card's winning declarations: its authored size.
  return evidence ? withEvidence(map, { [CARD]: declared({ width: px(cardWidth), height: px(cardHeight) }) }) : map;
}

/** Write `index@768` (and any other `pages`) for a base and a head scene under `root`. */
export function writeScenes(root, pages) {
  const beforeDir = path.join(root, 'before');
  const afterDir = path.join(root, 'after');
  for (const [surface, [base, head]] of Object.entries(pages)) {
    writeCapture(beforeDir, surface, scene(base), solidPng(768, 600, [200, 200, 200]));
    writeCapture(afterDir, surface, scene(head), solidPng(768, 600, [220, 220, 220]));
  }
  return { beforeDir, afterDir };
}

/**
 * The byte-for-byte reference: changes this fix leaves alone. On `index`, the Go button's own
 * padding and background (its `auto` width grows), and the copy's colour and a second line, which
 * grows the wrap; on `legacy`, captured without Typed OM values, the Go button's background and a Card
 * width change, which folds.
 * `test/fixtures/own-box-main-reference` holds main's report.md, report.html and report.json for
 * it, generated once with a build of main 9f6e00370 by
 * `node test/own-box-reference-fixture.mjs <styleproof-root> <out>`.
 */
export function writeOwnBoxReferenceCaptures(root) {
  return writeScenes(root, {
    'index@768': [
      {},
      { buttonPadding: 20, buttonColor: 'rgb(124, 58, 237)', copyColor: 'rgb(220, 38, 38)', copyLines: 2 },
    ],
    'legacy@768': [{ typedOm: false }, { typedOm: false, cardWidth: 280, buttonColor: 'rgb(124, 58, 237)' }],
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, out] = process.argv.slice(2);
  const { generateStructuralStyleMapReportForTesting: report } = await import(
    pathToFileURL(path.resolve(root, 'dist/report.js')).href
  );
  const work = fs.mkdtempSync(path.join(out, 'captures-'));
  const result = report({
    ...writeOwnBoxReferenceCaptures(work),
    outDir: path.join(work, 'out'),
    layout: 'visual-first',
  });
  // A fresh file in `out`, renamed over the destination: a link already there is replaced, never followed.
  for (const file of [result.reportMdPath, result.reportJsonPath, path.join(work, 'out', 'report.html')]) {
    const fresh = path.join(out, `.${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`);
    fs.copyFileSync(file, fresh, fs.constants.COPYFILE_EXCL);
    fs.renameSync(fresh, path.join(out, path.basename(file)));
  }
  fs.rmSync(work, { recursive: true, force: true });
}
