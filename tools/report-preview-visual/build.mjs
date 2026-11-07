#!/usr/bin/env node
// THROWAWAY design preview for the StyleProof report (scratch branch only, never merged).
// Builds index.html from REAL fixture captures: the full-page screenshots and style maps
// StyleProof captured for the fixture app (main vs s1-colour / s2-spacing / s3-hover-focus),
// and the report.json that main's `styleproof report` produced for each pair.
// Every element box, colour and CSS value on the page is read from those files.
//
//   node tools/report-preview-visual/build.mjs <fixture-tools-dir>
//
// <fixture-tools-dir> holds maps/<branch>/index@1280{,.hover,.focus}.png + .json.gz
// and reports/main/<branch>/report.json.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// pngjs comes from any StyleProof checkout with dependencies installed
// (PNGJS_FROM=<checkout>/package.json); a worktree without node_modules can borrow one.
const { PNG } = createRequire(process.env.PNGJS_FROM || import.meta.url)('pngjs');

const here = path.dirname(fileURLToPath(import.meta.url));
const source = process.argv[2];
if (!source) throw new Error('usage: build.mjs <fixture-tools-dir>');

const readMap = (branch) =>
  JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(source, 'maps', branch, 'index@1280.json.gz'))));
const readReport = (branch) =>
  JSON.parse(fs.readFileSync(path.join(source, 'reports', 'main', branch, 'report.json'), 'utf8'));

fs.mkdirSync(path.join(here, 'shots'), { recursive: true });
function shot(branch, state) {
  const file = `index@1280${state ? `.${state}` : ''}.png`;
  const out = `shots/${branch}-${state || 'rest'}.png`;
  fs.copyFileSync(path.join(source, 'maps', branch, file), path.join(here, out));
  return out;
}

const hex = (value) => {
  const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value);
  return match ? '#' + match.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, '0')).join('') : value;
};
const escape = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Collapse longhands into the shorthand the author wrote when every longhand moved identically
// (the same folding report.md does), keep currentColor followers as secondary rows.
const SHORTHANDS = {
  'border-color': /^border-(top|right|bottom|left|block-start|block-end|inline-start|inline-end)-color$/,
  padding: /^padding-(top|right|bottom|left|block-start|block-end|inline-start|inline-end)$/,
};
const FOLLOWERS = new Set([
  'caret-color', 'outline-color', 'column-rule-color', 'row-rule-color', 'text-decoration-color',
  'text-emphasis-color', '-webkit-text-fill-color', '-webkit-text-stroke-color',
]);
function cssRows(props) {
  const rows = [];
  const used = new Set();
  for (const [name, pattern] of Object.entries(SHORTHANDS)) {
    const group = props.filter((p) => pattern.test(p.prop));
    if (group.length && group.every((p) => p.before === group[0].before && p.after === group[0].after)) {
      rows.push({ prop: name, before: group[0].before, after: group[0].after, longhands: group.length });
      group.forEach((p) => used.add(p.prop));
    }
  }
  // A follower is only a follower when `color` moved the same way in this finding.
  const color = props.find((p) => p.prop === 'color');
  const follows = (p) => color && FOLLOWERS.has(p.prop) && p.before === color.before && p.after === color.after;
  const primary = props.filter((p) => !used.has(p.prop) && !follows(p));
  const followers = props.filter(follows);
  return [...primary.map((p) => ({ ...p })), ...rows].concat(followers.map((p) => ({ ...p, follower: true })));
}

const elements = (map, cls, tag) =>
  Object.entries(map.elements).filter(([, e]) => e.cls === cls && e.tag === tag).map(([p, e]) => ({ path: p, ...e }));

// The crop window: the first product card plus a 12px margin, identical on both sides so
// size and position changes read directly.
const CROP = { x: 12, y: 151, w: 424, h: 179 };
const LOCATOR = { x: 0, y: 0, w: 1280, h: 340 };

function frame(image, rects, view, { label, tone }) {
  const pad = 8;
  const holes = rects
    .map((r) => `<rect x="${r[0] - pad}" y="${r[1] - pad}" width="${r[2] + 2 * pad}" height="${r[3] + 2 * pad}" rx="6" fill="#000"/>`)
    .join('');
  const outlines = rects
    .map((r) => `<rect class="ring" x="${r[0] - pad}" y="${r[1] - pad}" width="${r[2] + 2 * pad}" height="${r[3] + 2 * pad}" rx="6"/>`)
    .join('');
  const id = `m${Math.random().toString(36).slice(2, 8)}`;
  return `<svg viewBox="${view.x} ${view.y} ${view.w} ${view.h}" role="img" aria-label="${escape(label)}" class="shot ${tone}">
  <defs><mask id="${id}"><rect x="0" y="0" width="1280" height="800" fill="#fff"/>${holes}</mask></defs>
  <image href="${image}" x="0" y="0" width="1280" height="800"/>
  <rect class="dim" x="0" y="0" width="1280" height="800" mask="url(#${id})"/>
  ${outlines}
</svg>`;
}

// Before/after images are PLAIN crops of the original capture: copied pixel rows, no
// boxes, dimming or outlines, so the reader sees only the app's own styling.
// Location boxes live only in the small overview map.
fs.mkdirSync(path.join(here, 'shots', 'clean'), { recursive: true });
function cleanCrop(fullShot) {
  const source = PNG.sync.read(fs.readFileSync(path.join(here, fullShot)));
  const crop = new PNG({ width: CROP.w, height: CROP.h });
  PNG.bitblt(source, crop, CROP.x, CROP.y, CROP.w, CROP.h, 0, 0);
  const out = `shots/clean/${path.basename(fullShot, '.png')}-crop-${CROP.x}-${CROP.y}-${CROP.w}x${CROP.h}.png`;
  fs.writeFileSync(path.join(here, out), PNG.sync.write(crop));
  cropSources.push({ crop: out, source: fullShot, ...CROP });
  return out;
}
const cropSources = [];

function pair({ beforeImage, afterImage, state, what }) {
  const tag = state ? `<span class="state">while ${state === 'hover' ? 'hovered' : 'focused'}</span>` : '';
  const img = (file, side) =>
    `<img class="shot ${side}" src="${cleanCrop(file)}" width="${CROP.w}" height="${CROP.h}" alt="${side === 'before' ? 'Before' : 'After'}: ${escape(what)}">`;
  return `<div class="pair">
  <figure><figcaption><span class="side before">Before</span>${tag}</figcaption>
    ${img(beforeImage, 'before')}</figure>
  <figure><figcaption><span class="side after">After</span>${tag}</figcaption>
    ${img(afterImage, 'after')}</figure>
</div>`;
}

function swatch(value) {
  return /^rgb\(/.test(value) ? `<i class="sw" style="background:${value}"></i>` : '';
}

function cssTable(findings, stateLabel) {
  const paths = [...new Set(findings.map((f) => f.path))];
  const sample = findings[0];
  const rows = cssRows(sample.props)
    .map(
      (r) => `<tr${r.follower ? ' class="follower"' : ''}>
  <td><code>${stateLabel ? `:${stateLabel} ` : ''}${escape(r.prop)}</code>${r.longhands ? `<small> (${r.longhands} longhands)</small>` : ''}${r.follower ? '<small> follows <code>color</code></small>' : ''}</td>
  <td>${swatch(r.before)}<code>${escape(hex(r.before))}</code></td>
  <td>${swatch(r.after)}<code>${escape(hex(r.after))}</code></td></tr>`,
    )
    .join('');
  return { paths, rows };
}

function cssDisclosure(groups, rules) {
  const first = groups[0];
  const allPaths = [...new Set(groups.flatMap((g) => g.paths))];
  const body = `<table><thead><tr><th>Property</th><th>Before</th><th>After</th></tr></thead><tbody>${groups.map((g) => g.rows).join('')}</tbody></table>`;
  return `<details class="css">
  <summary>Show the CSS</summary>
  <div class="css-body">
    <p class="selector"><code>${escape(first.selector)}</code> · ${allPaths.length} element${allPaths.length === 1 ? '' : 's'} · changed rule${rules.length === 1 ? '' : 's'} ${rules.map((r) => `<code>${escape(r.key)}</code>`).join(', ')} in <code>${escape(rules[0].sheet)}</code></p>
    ${body}
    <details class="paths"><summary>Element paths</summary><ol>${allPaths.map((p) => `<li><code>${escape(p)}</code></li>`).join('')}</ol></details>
  </div>
</details>`;
}

function locator(image, rects, count) {
  return `<figure class="where">${frame(image, rects, LOCATOR, { label: `Where on the page: ${count} highlighted`, tone: 'after' })}
  <figcaption>Where: ${count} on the page</figcaption></figure>`;
}

// Report-level framing only. The product-state comparability flag is a suspected StyleProof
// bug that the reader cannot act on, so it never enters the report; its raw evidence goes to
// DEVELOPER-NOTES.md beside this preview instead.
const runs = [];

function validationBanner() {
  return `<p class="banner" role="note"><strong>Design preview, not shipped.</strong> Built from real fixture captures. It does not certify these changes.</p>`;
}

function runDetails() {
  const rows = runs.flatMap(({ name, report }) => [
    ...(report.reach ? report.reach.gaps : []).map(
      (g) => `<tr><td>${escape(name)}</td><td>reach <code>${escape(g.join)}</code> (${escape(g.kind)})</td><td><code>${escape(g.status)}</code></td><td>${escape(g.reason)}</td></tr>`,
    ),
  ]);
  return `<details class="run-details"><summary>Technical run details</summary>
  <div class="css-body"><table><thead><tr><th>Run</th><th>Check</th><th>Status</th><th>Recorded reason</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
</details>`;
}

const sections = [];

// S1: card title colour
{
  const report = readReport('s1-colour');
  runs.push({ name: 's1-colour', report });
  const findings = report.surfaces[0].findings;
  const before = elements(readMap('main'), 'card-title', 'h2');
  const after = elements(readMap('s1-colour'), 'card-title', 'h2');
  const changed = new Set(findings.map((f) => f.path));
  const b = before.filter((e) => changed.has(e.path)).map((e) => e.rect);
  const a = after.filter((e) => changed.has(e.path)).map((e) => e.rect);
  const names = after.filter((e) => changed.has(e.path)).map((e) => e.text);
  const t = cssTable(findings);
  sections.push({
    id: 'card-title',
    title: 'Card titles',
    line: `The titles on all ${names.length} product cards (${names.join(', ')}) change from dark indigo to dark red.`,
    visuals: pair({ beforeImage: shot('main'), afterImage: shot('s1-colour'), beforeRects: b.slice(0, 1), afterRects: a.slice(0, 1), what: 'the first card title' }),
    where: locator(shot('s1-colour'), a, `${a.length} titles`),
    css: cssDisclosure([{ ...t, selector: 'h2.card-title' }], report.reach.rules),
  });
}

// S2: card padding
{
  const report = readReport('s2-spacing');
  runs.push({ name: 's2-spacing', report });
  const findings = report.surfaces[0].findings;
  const changed = new Set(findings.map((f) => f.path));
  const before = elements(readMap('main'), 'card', 'article').filter((e) => changed.has(e.path));
  const after = elements(readMap('s2-spacing'), 'card', 'article').filter((e) => changed.has(e.path));
  const grow = after[0].rect[3] - before[0].rect[3];
  const t = cssTable(findings);
  sections.push({
    id: 'card',
    title: 'Product cards',
    line: `All ${after.length} product cards get more space inside, so their content moves in from the edge and each card grows ${grow}px taller.`,
    visuals: pair({ beforeImage: shot('main'), afterImage: shot('s2-spacing'), beforeRects: [before[0].rect], afterRects: [after[0].rect], what: 'the first product card' }),
    where: locator(shot('s2-spacing'), after.map((e) => e.rect), `${after.length} cards`),
    css: cssDisclosure([{ ...t, selector: 'article.card' }], report.reach.rules),
  });
}

// S3: button hover + focus
{
  const report = readReport('s3-hover-focus');
  runs.push({ name: 's3-hover-focus', report });
  const findings = report.surfaces[0].findings;
  const changed = new Set(findings.map((f) => f.path));
  const after = elements(readMap('s3-hover-focus'), 'btn', 'button').filter((e) => changed.has(e.path));
  const states = [...new Set(findings.map((f) => f.state))];
  const visuals = states
    .map((state) =>
      pair({
        beforeImage: shot('main', state),
        afterImage: shot('s3-hover-focus', state),
        beforeRects: [after[0].rect],
        afterRects: [after[0].rect],
        state,
        what: `the first Add to basket button while ${state === 'hover' ? 'hovered' : 'focused'}`,
      }),
    )
    .join('');
  const groups = states.map((state) => ({ ...cssTable(findings.filter((f) => f.state === state), state), selector: 'button.btn' }));
  sections.push({
    id: 'btn',
    title: 'Add to basket buttons',
    line: `On all ${after.length} cards, hovering turns the button red instead of blue and the keyboard focus ring turns green instead of amber. The resting button is unchanged.`,
    visuals,
    where: locator(shot('s3-hover-focus'), after.map((e) => e.rect), `${after.length} buttons`),
    css: cssDisclosure(groups, report.reach.rules),
  });
}

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>StyleProof report preview</title>
<style>
:root {
  color-scheme: light dark;
  --bg: #f6f7f9; --panel: #fff; --ink: #14171c; --muted: #5b6370; --line: #dde1e7;
  --before: #8a5a00; --before-bg: #fff3d6; --after: #0b6b3a; --after-bg: #dcf5e6;
  --ring: #e0119d; --dim: rgb(255 255 255 / .55);
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #0f1216; --panel: #171b21; --ink: #e8ebef; --muted: #9aa3ae; --line: #2a3038;
    --before-bg: #3a2b0a; --before: #f3c46b; --after-bg: #0e3320; --after: #74dba3; --dim: rgb(255 255 255 / .5); }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink);
  font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 1120px; margin: 0 auto; padding: 24px 16px 64px; }
header.top h1 { font-size: 1.25rem; margin: 0 0 4px; }
header.top p { margin: 0; color: var(--muted); }
nav.toc { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0 8px; padding: 0; list-style: none; }
nav.toc a { display: inline-block; padding: 4px 12px; border: 1px solid var(--line); border-radius: 999px;
  color: inherit; text-decoration: none; background: var(--panel); font-size: .9rem; }
section.change { background: var(--panel); border: 1px solid var(--line); border-radius: 12px;
  padding: 20px; margin-top: 20px; }
.head { display: grid; grid-template-columns: 1fr minmax(160px, 240px); gap: 16px; align-items: start; }
.head h2 { margin: 0 0 4px; font-size: 1.15rem; }
.head p.line { margin: 0; font-size: 1.05rem; }
.where { margin: 0; }
.where figcaption { font-size: .8rem; color: var(--muted); margin-top: 4px; }
.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 16px; }
figure { margin: 0; }
.pair figcaption { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; }
.side { font-weight: 700; font-size: .8rem; letter-spacing: .06em; text-transform: uppercase;
  padding: 2px 10px; border-radius: 6px; }
.side.before { background: var(--before-bg); color: var(--before); }
.side.after { background: var(--after-bg); color: var(--after); }
.state { font-size: .85rem; color: var(--muted); }
.shot { display: block; width: 100%; height: auto; border-radius: 8px; border: 2px solid var(--line); background: #fff; }
.shot.before { border-color: color-mix(in srgb, var(--before) 45%, transparent); }
.shot.after { border-color: color-mix(in srgb, var(--after) 45%, transparent); }
svg .dim { fill: var(--dim); }
svg .ring { fill: none; stroke: var(--ring); stroke-width: 3; vector-effect: non-scaling-stroke; }
.where svg.shot { border-width: 1px; }
details.css { margin-top: 16px; border-top: 1px solid var(--line); padding-top: 12px; }
details.css > summary { cursor: pointer; font-weight: 600; color: var(--muted); width: fit-content; }
details.css > summary:hover { color: var(--ink); }
.css-body { margin-top: 12px; overflow-x: auto; }
.selector { margin: 0 0 8px; color: var(--muted); font-size: .9rem; overflow-wrap: anywhere; }
table { border-collapse: collapse; width: 100%; margin-bottom: 12px; font-size: .9rem; }
th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--line); vertical-align: middle; }
th { color: var(--muted); font-weight: 600; }
tr.follower td { color: var(--muted); font-size: .85rem; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .9em; }
small { color: var(--muted); }
.sw { display: inline-block; width: .9em; height: .9em; border-radius: 3px; margin-right: 6px;
  vertical-align: -1px; border: 1px solid rgb(0 0 0 / .15); }
.paths summary { cursor: pointer; color: var(--muted); font-size: .85rem; }
.paths ol { margin: 6px 0 0; padding-left: 20px; font-size: .8rem; overflow-wrap: anywhere; }
.banner { margin: 0 0 16px; padding: 10px 14px; border-radius: 8px; font-size: .9rem;
  background: var(--before-bg); color: var(--ink); border: 1px solid color-mix(in srgb, var(--before) 35%, transparent); }
details.run-details { margin-top: 32px; }
details.run-details > summary { cursor: pointer; color: var(--muted); font-weight: 600; width: fit-content; }
footer { margin-top: 32px; color: var(--muted); font-size: .85rem; }
@media (max-width: 720px) {
  .head { grid-template-columns: 1fr; }
  .where { max-width: 320px; }
  .pair { grid-template-columns: 1fr; gap: 12px; }
  section.change { padding: 16px; }
}
</style>
</head>
<body>
<main>
<header class="top">
  ${validationBanner()}
  <h1>StyleProof report</h1>
  <p>${sections.length} changes to review on <strong>index</strong> at 1280px wide.</p>
  <nav class="toc" aria-label="Changes">${sections.map((s) => `<a href="#${s.id}">${escape(s.title)}</a>`).join('')}</nav>
</header>
${sections
  .map(
    (s) => `<section class="change" id="${s.id}">
  <div class="head"><div><h2>${escape(s.title)}</h2><p class="line">${escape(s.line)}</p></div>${s.where}</div>
  ${s.visuals}
  ${s.css}
</section>`,
  )
  .join('\n')}
${runDetails()}
<footer>Throwaway design preview. Each section is one real fixture pull request (S1 colour, S2 spacing, S3 hover and focus) compared with the fixture app's main branch; screenshots, element boxes and CSS values come from those captures and their report.json.</footer>
</main>
</body>
</html>
`;
fs.writeFileSync(path.join(here, 'index.html'), html);

// Developer evidence, kept out of the report.
const notes = [
  '# Developer notes (not part of the report)',
  '',
  'Raw `comparability` entries from each fixture report.json. Every run records the',
  'product-state flag below; it is a suspected StyleProof bug under diagnosis in a separate',
  'thread, so the preview report does not show it.',
  '',
  ...runs.map(({ name, report }) => `- \`${name}\`: \`${JSON.stringify(report.comparability)}\``),
  '',
];
fs.writeFileSync(path.join(here, 'DEVELOPER-NOTES.md'), notes.join('\n'));
fs.writeFileSync(path.join(here, 'shots', 'clean', 'sources.json'), JSON.stringify(cropSources, null, 2) + '\n');
console.log(`wrote ${path.join(here, 'index.html')} with ${sections.length} sections`);
