import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  captureStyleMap,
  diffStyleMapDirs,
  diffStyleMaps,
  generateStyleMapReport,
  trackServedRules,
  type StyleMap,
} from '../dist/index.js';
import { reviewDiffDigest } from '../dist/review-digest.js';
import { mkTmp, rmTmp } from './helpers.mjs';

// #1569, in a real browser: a size/position row is an element's own only when the declaration
// that wins it in the cascade changed. Captured with captureReach, each compared element whose
// box is not a keyword records its winning declared values (`reach.boxDeclarations`). A size that
// only followed a change elsewhere (`rem`, `em`, `cqw`, `ch`, a `calc()` term) keeps its winner and
// folds; without the evidence (captureReach off) every row folds, as on main.

type Side = { css: string; body: string };

async function capture(
  page: Page,
  side: Side,
  width: number,
  captureReach = true,
  boxDeclarationLimits?: { maxElements: number },
): Promise<StyleMap> {
  await page.unrouteAll();
  await page.setViewportSize({ width, height: 800 });
  await page.route('http://box.test/**', (route) =>
    new URL(route.request().url()).pathname === '/app.css'
      ? route.fulfill({ contentType: 'text/css', body: side.css })
      : route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><html><head><link rel="stylesheet" href="/app.css"></head><body>${side.body}</body></html>`,
        }),
  );
  const servedRules = captureReach
    ? await trackServedRules(page, boxDeclarationLimits ? { boxDeclarationLimits } : {})
    : undefined;
  try {
    await page.goto('http://box.test/', { waitUntil: 'load' });
    return await captureStyleMap(page, { stabilize: false, captureReach, ...(servedRules ? { servedRules } : {}) });
  } finally {
    await servedRules?.dispose();
  }
}

/** Base and head maps at `width`. */
async function pair(page: Page, base: Side, head: Side, width = 768, captureReach = true) {
  return [await capture(page, base, width, captureReach), await capture(page, head, width, captureReach)] as const;
}

/** The style finding for the element with class `cls`, as the CLI and the report diff it (structure excluded). */
function findingOf([base, head]: readonly [StyleMap, StyleMap], cls: string) {
  return diffStyleMaps(base, head, { includeStructure: false }).find(
    (f) => f.kind === 'style' && f.pseudo === null && f.cls === cls,
  ) as { props: { prop: string; before: string; after: string }[]; ownBoxProps?: string[] } | undefined;
}

const CARD = 'body > main:nth-child(1) > div:nth-child(1)';
/** The winning declared width the capture recorded for the card. */
const declaredWidth = (map: StyleMap) => map.reach?.boxDeclarations?.elements[CARD]?.width;

const row = (finding: ReturnType<typeof findingOf>, prop: string) =>
  finding?.props.find((p) => p.prop === prop) &&
  `${prop} ${finding.props.find((p) => p.prop === prop)!.before} → ${finding.props.find((p) => p.prop === prop)!.after}`;

/** A page with one `.card` (and any `extra` markup) under `css`. */
const page1 = (css: string, extra = '') => ({
  css,
  body: `<main class="wrap"><div class="card">Card</div>${extra}</main>`,
});

test('the issue’s card: an authored width change is the element’s own; without captureReach it folds', async ({
  page,
}) => {
  const base = page1('.card { width: 240px; padding: 12px; }');
  const head = page1('.card { width: 260px; padding: 12px; }');
  const card = findingOf(await pair(page, base, head), 'card');
  expect(row(card, 'width')).toBe('width 240px → 260px');
  expect(card?.ownBoxProps).toEqual(['inline-size', 'width']);
  // captureReach off: no declaration evidence, so the same change folds as on main.
  expect(findingOf(await pair(page, base, head, 768, false), 'card')?.ownBoxProps).toBeUndefined();
  const maps = await pair(page, base, head);
  expect([declaredWidth(maps[0]), declaredWidth(maps[1])]).toEqual(['240px', '260px']);
});

test('an authored icon resize keeps its section when the root font size changes too', async ({ page }) => {
  const icon = (root: number, width: number) =>
    page1(
      `:root { font-size: ${root}px; } .icon { display: block; width: ${width}px; height: 32px; }`,
      '<i class="icon"></i>',
    );
  const finding = findingOf(await pair(page, icon(16, 32), icon(20, 40)), 'icon');
  expect(row(finding, 'width')).toBe('width 32px → 40px');
  expect(finding?.ownBoxProps).toContain('width');
});

test('sizes that only followed a change elsewhere fold: rem, em, calc() terms, cqw and ch', async ({ page }) => {
  const cases: [string, Side, Side, string][] = [
    [
      'calc(1rem + 10px)',
      page1(':root { font-size: 16px; } .card { width: calc(1rem + 10px); }'),
      page1(':root { font-size: 20px; } .card { width: calc(1rem + 10px); }'),
      'width 26px → 30px',
    ],
    [
      'rem',
      page1(':root { font-size: 16px; } .card { font-size: 16px; width: 15rem; }'),
      page1(':root { font-size: 18px; } .card { font-size: 16px; width: 15rem; }'),
      'width 240px → 270px',
    ],
    [
      'em',
      page1('.wrap { font-size: 16px; } .card { width: 15em; }'),
      page1('.wrap { font-size: 20px; } .card { width: 15em; }'),
      'width 240px → 300px',
    ],
    [
      'calc(100% - 2rem)',
      page1(':root { font-size: 16px; } .wrap { display: block; width: 400px; } .card { width: calc(100% - 2rem); }'),
      page1(':root { font-size: 18px; } .wrap { display: block; width: 400px; } .card { width: calc(100% - 2rem); }'),
      'width 368px → 364px',
    ],
    [
      '50cqw',
      page1('.wrap { display: block; container-type: inline-size; width: 320px; } .card { width: 50cqw; }'),
      page1('.wrap { display: block; container-type: inline-size; width: 400px; } .card { width: 50cqw; }'),
      'width 160px → 200px',
    ],
    [
      '20ch',
      page1('.wrap { font-family: monospace; } .card { width: 20ch; }'),
      page1('.wrap { font-family: serif; } .card { width: 20ch; }'),
      '',
    ],
  ];
  for (const [name, base, head, expected] of cases) {
    const maps = await pair(page, base, head);
    const card = findingOf(maps, 'card');
    if (expected) expect(row(card, 'width'), name).toBe(expected);
    else expect(row(card, 'width'), name).toMatch(/^width \S+ → \S+$/);
    expect(card?.ownBoxProps ?? [], name).toEqual([]);
    // Folded because the winner held, not for want of evidence.
    expect(typeof declaredWidth(maps[0]), name).toBe('string');
    expect(declaredWidth(maps[0]), name).not.toBe('');
    expect(declaredWidth(maps[1]), name).toBe(declaredWidth(maps[0]));
  }
});

test('a changed @media rule is the element’s own only at the width where it wins', async ({ page }) => {
  const css = (wide: number) => `.card { width: 240px; } @media (min-width: 700px) { .card { width: ${wide}px; } }`;
  const [base, head] = [page1(css(300)), page1(css(320))];
  const wide = findingOf(await pair(page, base, head, 768), 'card');
  expect(row(wide, 'width')).toBe('width 300px → 320px');
  expect(wide?.ownBoxProps).toContain('width');
  expect(row(findingOf(await pair(page, base, head, 360), 'card'), 'width')).toBeUndefined();
});

test('a var() token a stylesheet sets is the element’s own', async ({ page }) => {
  const token = (width: number) => page1(`:root { --card-w: ${width}px; } .card { width: var(--card-w); }`);
  const card = findingOf(await pair(page, token(240), token(260)), 'card');
  expect(row(card, 'width')).toBe('width 240px → 260px');
  expect(card?.ownBoxProps).toContain('width');
});

// ── sizes page script writes fold, as on main ─────────────────────────────────
// Script writes the style attribute and presentational attributes from measurements, so they
// change whenever something else moves. Their winner is no evidence (authored inline styles too).

// A heading above grew, so the positioning script moved the dropdown down.
const dropdown = (heading: number, top: number) => ({
  css: `.wrap { position: relative; } .title { font-size: ${heading}px; margin: 0; }`,
  body: `<main class="wrap"><h1 class="title">Plans</h1><div class="menu" style="position: absolute; left: 8px; top: ${top}px; width: 120px">Menu</div></main>`,
});
// An autosizing textarea grew with its text.
const textarea = (rows: number) => ({
  css: '.note { width: 200px; }',
  body: `<main class="wrap"><textarea class="note" style="height: ${rows * 20}px">${'line\n'.repeat(rows)}</textarea></main>`,
});
// A chart script sized its bar from the data.
const chart = (bar: number) => ({
  css: '.chart { display: block; }',
  body: `<main class="wrap"><svg class="chart" width="200" height="40"><rect class="bar" width="${bar}" height="20"></rect></svg></main>`,
});

/** The row for `prop` on `cls` changed and is not tagged as the element's own. */
async function folds(page: Page, base: Side, head: Side, cls: string, prop: string) {
  const finding = findingOf(await pair(page, base, head), cls);
  expect(row(finding, prop), `the ${prop} changed`).toBeTruthy();
  expect(finding?.ownBoxProps ?? []).toEqual([]);
}

test('script-written sizes fold: a dropdown’s inline top that moved because a heading above grew', async ({ page }) =>
  folds(page, dropdown(24, 40), dropdown(48, 72), 'menu', 'top'));

test('script-written sizes fold: an autosized textarea’s inline height', async ({ page }) =>
  folds(page, textarea(2), textarea(4), 'note', 'height'));

test('script-written sizes fold: an SVG rect width attribute', async ({ page }) =>
  folds(page, chart(50), chart(80), 'bar', 'width'));

test('a var() token set only in a style attribute folds (a trigger-width token on a popover)', async ({ page }) => {
  const popover = (trigger: number) => ({
    css: '.content { width: var(--trigger-width); }',
    body: `<main class="wrap"><div class="popper" style="--trigger-width: ${trigger}px"><div class="content">Options</div></div></main>`,
  });
  const content = findingOf(await pair(page, popover(120), popover(160)), 'content');
  expect(row(content, 'width')).toBe('width 120px → 160px');
  expect(content?.ownBoxProps ?? []).toEqual([]);
});

test('an empty winner is no evidence: a lower rule changes under an unchanged inset: var(--g)', async ({ page }) => {
  // `.card { top }` changes but loses to `.wrap .card { inset: var(--g) }`; the root's font size moves --g.
  const side = (root: number, top: number) =>
    page1(
      `:root { font-size: ${root}px; --g: 1rem; } .wrap { position: relative; display: block; height: 200px; } .card { position: absolute; top: ${top}px; } .wrap .card { inset: var(--g); }`,
    );
  const maps = await pair(page, side(16, 10), side(20, 20));
  const card = findingOf(maps, 'card');
  expect(row(card, 'top')).toBe('top 16px → 20px');
  expect(card?.ownBoxProps ?? []).toEqual([]);
  expect(maps[1].reach?.boxDeclarations?.elements[CARD]?.top).toBeNull();
});

test('a changed rule overridden by an unchanged winner is not the element’s own', async ({ page }) => {
  // `.card` changes but loses to `.wrap .card { width: 50cqw }`, whose container widens.
  const side = (cardWidth: number, container: number) =>
    page1(
      `.wrap { display: block; container-type: inline-size; width: ${container}px; } .card { width: ${cardWidth}px; } .wrap .card { width: 50cqw; }`,
    );
  const maps = await pair(page, side(200, 320), side(210, 400));
  const card = findingOf(maps, 'card');
  expect(row(card, 'width')).toBe('width 160px → 200px');
  expect(card?.ownBoxProps ?? []).toEqual([]);
  expect([declaredWidth(maps[0]), declaredWidth(maps[1])]).toEqual(['50cqw', '50cqw']);
});

test('!important: one layer is resolved; !important across layers is no evidence and folds', async ({ page }) => {
  const single = (width: number) => page1(`.card { width: ${width}px !important; } .wrap .card { width: 100px; }`);
  expect(findingOf(await pair(page, single(240), single(260)), 'card')?.ownBoxProps).toContain('width');
  const layered = (width: number) =>
    page1(
      `@layer a, b; @layer a { .card { width: ${width}px !important; } } @layer b { .card { width: 250px !important; } }`,
    );
  const maps = await pair(page, layered(240), layered(260));
  const card = findingOf(maps, 'card');
  expect(row(card, 'width')).toBe('width 240px → 260px');
  expect(card?.ownBoxProps ?? []).toEqual([]);
  expect(declaredWidth(maps[1])).toBeNull();
});

// ── item 1: the rows shown as own are exactly the rows the digest hashes ─────

/** Two same-class cards labelled `first`/`second`, positional widths `widths`, and a Go button in `color`. */
const cards = (labels: [string, string], widths: [number, number], color: string): Side => ({
  css: `.card { padding: 4px; } .card:nth-child(1) { width: ${widths[0]}px; } .card:nth-child(2) { width: ${widths[1]}px; } .go { color: ${color}; }`,
  body: `<main class="wrap"><div class="card">${labels[0]}</div><div class="card">${labels[1]}</div></main><button class="go">Go</button>`,
});

function writeMaps(root: string, base: StyleMap, head: StyleMap) {
  for (const [side, map] of [
    ['before', base],
    ['after', head],
  ] as const) {
    fs.mkdirSync(path.join(root, side), { recursive: true });
    fs.writeFileSync(path.join(root, side, 'index@768.json.gz'), gzipSync(JSON.stringify(map)));
  }
  return { beforeDir: path.join(root, 'before'), afterDir: path.join(root, 'after') };
}

/** The review digest the Action takes from the diff CLI (structure included in migration), and report.md. */
function digestAndReport(base: StyleMap, head: StyleMap, migration: boolean) {
  const root = mkTmp();
  try {
    const dirs = writeMaps(root, base, head);
    const { surfaces } = diffStyleMapDirs(dirs.beforeDir, dirs.afterDir, { includeStructure: migration });
    const digest = reviewDiffDigest({ surfaces }, 'STYLE_REVIEW_REQUIRED');
    const result = generateStyleMapReport({
      ...dirs,
      outDir: path.join(root, 'out'),
      layout: 'visual-first',
      migration,
    });
    return { digest, md: fs.readFileSync(result.reportMdPath, 'utf8') };
  } finally {
    rmTmp(root);
  }
}

const withoutEvidence = (map: StyleMap): StyleMap => ({ ...map, reach: undefined });
const shownWidths = (md: string) => md.match(/`width` from `\d+px` to `\d+px`/g) ?? [];

test('migration: the labels-swapped cards never promote, and the digest is the one without evidence', async ({
  page,
}) => {
  const base = await capture(page, cards(['One', 'Two'], [100, 200], 'red'), 768);
  for (const labels of [
    ['One', 'Two'],
    ['Two', 'One'],
  ] as [string, string][]) {
    const head = await capture(page, cards(labels, [120, 220], 'blue'), 768);
    const run = digestAndReport(base, head, true);
    expect(shownWidths(run.md), labels.join()).toEqual([]);
    expect(run.digest, labels.join()).toBe(digestAndReport(withoutEvidence(base), withoutEvidence(head), true).digest);
  }
});

test('normal mode: swapping the labels changes both the rows shown and the digest', async ({ page }) => {
  const base = await capture(page, cards(['One', 'Two'], [100, 200], 'red'), 768);
  const inPlace = digestAndReport(base, await capture(page, cards(['One', 'Two'], [120, 220], 'blue'), 768), false);
  const swapped = digestAndReport(base, await capture(page, cards(['Two', 'One'], [120, 220], 'blue'), 768), false);
  expect(shownWidths(inPlace.md).sort()).toEqual([
    '`width` from `100px` to `120px`',
    '`width` from `200px` to `220px`',
  ]);
  expect(shownWidths(swapped.md)).not.toEqual(shownWidths(inPlace.md));
  expect(swapped.digest).not.toBe(inPlace.digest);
});

test('self-check: reads that disagree only in which declaration wins never fail, and lose that evidence', async ({
  page,
}) => {
  // Both reads compute 240px; the first from `.card { width: 15rem }`, the second from the style attribute.
  const css = ':root { font-size: 16px; } .card { width: 15rem; }';
  const first = await capture(page, page1(css), 768);
  const again = await capture(
    page,
    { css, body: `<main class="wrap"><div class="card" style="width: 240px">Card</div></main>` },
    768,
  );
  expect(diffStyleMaps(first, again)).toEqual([]);
  // The style attribute's winner is no evidence; the rule's is `15rem`.
  expect([declaredWidth(first), declaredWidth(again)]).toEqual(['15rem', null]);
  const { reconcileReach } = await import('../dist/runner/self-check.js');
  expect(() => reconcileReach(first, again)).not.toThrow();
  expect(first.reach?.unknown).toBeUndefined();
  expect(first.reach?.boxDeclarations?.elements[CARD]).toBeNull();
  // Agreeing reads keep their evidence.
  const kept = await capture(page, page1(css), 768);
  expect(() => reconcileReach(kept, structuredClone(kept))).not.toThrow();
  expect(declaredWidth(kept)).toBe('15rem');
});

// ── every case, every neighbour ─────────────────────────────────────────────────
// Each case runs in both directions (a → b and b → a), with captureReach on both sides, off on
// both, and on one side only. A row is the element's own only with evidence on both sides; it is
// own in both directions or in neither.

type Case = { name: string; a: Side; b: Side; cls?: string; width?: number; own: boolean };
const root = (px: number, rest: string) => page1(`:root { font-size: ${px}px; } ${rest}`);
const CASES: Case[] = [
  {
    name: 'issue card 240px ↔ 260px',
    a: page1('.card { width: 240px; }'),
    b: page1('.card { width: 260px; }'),
    own: true,
  },
  {
    name: 'icon 32px ↔ 40px with root 16px ↔ 20px',
    a: root(16, '.card { width: 32px; }'),
    b: root(20, '.card { width: 40px; }'),
    own: true,
  },
  {
    name: '@media winner 300px ↔ 320px at 768',
    a: page1('.card { width: 240px; } @media (min-width: 700px) { .card { width: 300px; } }'),
    b: page1('.card { width: 240px; } @media (min-width: 700px) { .card { width: 320px; } }'),
    own: true,
  },
  {
    name: 'style attribute 240px ↔ 260px (folds, as script-written sizes do)',
    a: { css: '', body: '<main class="wrap"><div class="card" style="width: 240px">Card</div></main>' },
    b: { css: '', body: '<main class="wrap"><div class="card" style="width: 260px">Card</div></main>' },
    own: false,
  },
  {
    name: 'var() token 240px ↔ 260px',
    a: page1(':root { --w: 240px; } .card { width: var(--w); }'),
    b: page1(':root { --w: 260px; } .card { width: var(--w); }'),
    own: true,
  },
  {
    name: 'one !important 240px ↔ 260px',
    a: page1('.card { width: 240px !important; } .wrap .card { width: 100px; }'),
    b: page1('.card { width: 260px !important; } .wrap .card { width: 100px; }'),
    own: true,
  },
  {
    name: 'calc(1rem + 10px) with root 16px ↔ 20px',
    a: root(16, '.card { width: calc(1rem + 10px); }'),
    b: root(20, '.card { width: calc(1rem + 10px); }'),
    own: false,
  },
  {
    name: '15rem with root 16px ↔ 18px',
    a: root(16, '.card { font-size: 16px; width: 15rem; }'),
    b: root(18, '.card { font-size: 16px; width: 15rem; }'),
    own: false,
  },
  {
    name: '15em with an ancestor 16px ↔ 20px',
    a: page1('.wrap { font-size: 16px; } .card { width: 15em; }'),
    b: page1('.wrap { font-size: 20px; } .card { width: 15em; }'),
    own: false,
  },
  {
    name: 'calc(100% - 2rem) with root 16px ↔ 18px',
    a: root(16, '.wrap { display: block; width: 400px; } .card { width: calc(100% - 2rem); }'),
    b: root(18, '.wrap { display: block; width: 400px; } .card { width: calc(100% - 2rem); }'),
    own: false,
  },
  {
    name: '50cqw in a 320px ↔ 400px container',
    a: page1('.wrap { display: block; container-type: inline-size; width: 320px; } .card { width: 50cqw; }'),
    b: page1('.wrap { display: block; container-type: inline-size; width: 400px; } .card { width: 50cqw; }'),
    own: false,
  },
  {
    name: '20ch with monospace ↔ serif',
    a: page1('.wrap { font-family: monospace; } .card { width: 20ch; }'),
    b: page1('.wrap { font-family: serif; } .card { width: 20ch; }'),
    own: false,
  },
  {
    name: 'changed rule under an unchanged 50cqw winner',
    a: page1(
      '.wrap { display: block; container-type: inline-size; width: 320px; } .card { width: 200px; } .wrap .card { width: 50cqw; }',
    ),
    b: page1(
      '.wrap { display: block; container-type: inline-size; width: 400px; } .card { width: 210px; } .wrap .card { width: 50cqw; }',
    ),
    own: false,
  },
  {
    name: '!important across layers',
    a: page1(
      '@layer a, b; @layer a { .card { width: 240px !important; } } @layer b { .card { width: 250px !important; } }',
    ),
    b: page1(
      '@layer a, b; @layer a { .card { width: 260px !important; } } @layer b { .card { width: 250px !important; } }',
    ),
    own: false,
  },
];

for (const c of CASES)
  test(`neighbours: ${c.name} is ${c.own ? 'own' : 'folded'} in both directions, only with evidence on both sides`, async ({
    page,
  }) => {
    const width = c.width ?? 768;
    const cls = c.cls ?? 'card';
    const [aOn, bOn, aOff, bOff] = [
      await capture(page, c.a, width, true),
      await capture(page, c.b, width, true),
      await capture(page, c.a, width, false),
      await capture(page, c.b, width, false),
    ];
    const ownWidth = (base: StyleMap, head: StyleMap) =>
      findingOf([base, head], cls)?.ownBoxProps?.includes('width') ?? false;
    for (const [label, base, head] of [
      ['a → b', aOn, bOn],
      ['b → a', bOn, aOn],
    ] as const) {
      expect(row(findingOf([base, head], cls), 'width'), `${label}: the width changed`).toBeTruthy();
      expect(ownWidth(base, head), `${label}, reach on both sides`).toBe(c.own);
    }
    for (const [label, base, head] of [
      ['reach off on both sides', aOff, bOff],
      ['reach on the base only', aOn, bOff],
      ['reach on the head only', aOff, bOn],
      ['reach off on both sides, b → a', bOff, aOff],
      ['reach on the base only, b → a', bOn, aOff],
      ['reach on the head only, b → a', bOff, aOn],
    ] as const)
      expect(ownWidth(base, head), label).toBe(false);
  });

test('neighbours main already gets right stay as main, reach on and off, both directions', async ({ page }) => {
  // An own padding change is a styling row: shown either way. An `auto` box that grew with its
  // child's text has no size row at all, because its computed value never changed.
  const padding = [page1('.card { padding: 8px; }'), page1('.card { padding: 12px; }')] as const;
  const text = [
    { css: '.copy { margin: 0; }', body: '<main class="wrap"><p class="copy">Hello</p></main>' },
    {
      css: '.copy { margin: 0; }',
      body: '<main class="wrap"><p class="copy">Hello hello hello hello hello hello hello hello hello hello hello hello hello hello hello</p></main>',
    },
  ] as const;
  for (const reach of [true, false])
    for (const [from, to] of [
      [0, 1],
      [1, 0],
    ] as const) {
      const pad = findingOf(
        [await capture(page, padding[from], 360, reach), await capture(page, padding[to], 360, reach)],
        'card',
      );
      expect(
        pad?.props.some((p) => p.prop === 'padding-top'),
        `padding, reach ${reach}`,
      ).toBe(true);
      const maps = [await capture(page, text[from], 360, reach), await capture(page, text[to], 360, reach)] as const;
      const wrap = findingOf(maps, 'wrap');
      expect(wrap?.props.some((p) => p.prop === 'height') ?? false, `auto wrap, reach ${reach}`).toBe(false);
      expect(
        diffStyleMaps(maps[0], maps[1], { includeStructure: false }).some((f) => 'ownBoxProps' in f && f.ownBoxProps),
      ).toBe(false);
    }
});

// ── binding: for one digest, one set of own rows on screen ──────────────────────

test('binding: for each digest one set of own rows, both swap directions, in migration and outside it', async ({
  page,
}) => {
  const labels: [string, string][] = [
    ['One', 'Two'],
    ['Two', 'One'],
  ];
  const seen = new Map<string, string>();
  for (const migration of [true, false])
    for (const baseLabels of labels)
      for (const headLabels of labels) {
        const base = await capture(page, cards(baseLabels, [100, 200], 'red'), 768);
        const head = await capture(page, cards(headLabels, [120, 220], 'blue'), 768);
        const run = digestAndReport(base, head, migration);
        const shown = JSON.stringify(shownWidths(run.md).sort());
        const what = `${migration ? 'migration' : 'normal'} ${baseLabels.join('')} → ${headLabels.join('')}`;
        if (migration) expect(shown, what).toBe('[]');
        else expect(shown, what).not.toBe('[]');
        expect(seen.get(run.digest) ?? shown, `${what}: one digest, one set of rows`).toBe(shown);
        seen.set(run.digest, shown);
      }
});

// ── the read is bounded by a count: past the element cap, evidence is unknown ──

test('a page over the element cap captures, marks its box evidence unknown, and folds', async ({ page }) => {
  // 1,501 fixed-width tiles plus the Card: over BOX_DECLARATION_MAX_ELEMENTS (1,500).
  const { BOX_DECLARATION_MAX_ELEMENTS } = await import('../dist/capture/reach.js');
  expect(BOX_DECLARATION_MAX_ELEMENTS).toBe(1500);
  const tiles = '<i class="tile"></i>'.repeat(1501);
  const side = (width: number) => ({
    css: `.tile { display: block; width: 10px; height: 2px; } .card { width: ${width}px; }`,
    body: `<main class="wrap"><div class="card">Card</div>${tiles}</main>`,
  });
  const maps = await pair(page, side(240), side(260));
  for (const map of maps) {
    expect(Object.keys(map.elements).length).toBeGreaterThan(1500);
    expect(map.reach?.boxDeclarations).toEqual({ unknown: '1502 elements to read, over the 1500 limit', elements: {} });
  }
  const card = findingOf(maps, 'card');
  expect(row(card, 'width')).toBe('width 240px → 260px');
  expect(card?.ownBoxProps ?? []).toEqual([]);
});

test('the cap is a count: the same page reads the same on every run, never a time budget', async ({ page }) => {
  // A cap of 0 makes any candidate exceed it; the evidence is unknown and the card folds.
  const capped = { maxElements: 0 };
  const maps = [
    await capture(page, page1('.card { width: 240px; }'), 768, true, capped),
    await capture(page, page1('.card { width: 260px; }'), 768, true, capped),
  ] as const;
  expect(maps[1].reach?.boxDeclarations).toEqual({ unknown: '1 elements to read, over the 0 limit', elements: {} });
  expect(findingOf(maps, 'card')?.ownBoxProps ?? []).toEqual([]);
});

test('an unsupported nested rule does not conceal an independent card resize', async ({ page }) => {
  const sizes = (n: number) => page1(`.card {width:${n}px; & div {color: red;} }`);
  const maps = await pair(page, sizes(240), sizes(260));
  expect(maps[0].reach?.unknown).toBeTruthy();
  expect(findingOf(maps, 'card')?.ownBoxProps).toContain('width');
});

test('registered lengths that only change with the root font still fold', async ({ page }) => {
  const size = (px: number) =>
    page1(
      `@property --w { syntax: "<length>"; inherits: false; initial-value: 0px; } :root {font-size:${px}px} .card {--w:15rem; width:var(--w);}`,
    );
  const card = findingOf(await pair(page, size(16), size(18)), 'card');
  expect(row(card, 'width')).toBe('width 240px → 270px');
  expect(card?.ownBoxProps ?? []).toEqual([]);
});
