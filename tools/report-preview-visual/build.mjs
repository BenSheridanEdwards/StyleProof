#!/usr/bin/env node
// THROWAWAY design preview for the StyleProof report (scratch branch only, never merged).
// Builds, from REAL fixture captures (the fixture app's main branch vs s1-colour /
// s2-spacing / s3-hover-focus) and the report.json main's `styleproof report` wrote for each:
//
//   index.html           the full browser report (Auto / Light / Dark)
//   github-comment.md    the same report as GitHub-flavoured Markdown for a PR comment
//   github-comment.html  that Markdown's source beside a LOCAL SIMULATION of GitHub's rendering
//
// Every element box, colour and CSS value is read from those files. Before/after images are
// unmodified crops of the original captures; annotations exist only on the overview maps.
//
//   PNGJS_FROM=<styleproof-checkout>/package.json node build.mjs <fixture-tools-dir>
//
// <fixture-tools-dir> holds maps/<branch>/index@1280{,.hover,.focus}.png + .json.gz
// and reports/main/<branch>/report.json.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { PNG } = createRequire(process.env.PNGJS_FROM || import.meta.url)('pngjs');

const here = path.dirname(fileURLToPath(import.meta.url));
const source = process.argv[2];
if (!source) throw new Error('usage: build.mjs <fixture-tools-dir>');

const readMap = (branch) =>
  JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(source, 'maps', branch, 'index@1280.json.gz'))));
const readReport = (branch) =>
  JSON.parse(fs.readFileSync(path.join(source, 'reports', 'main', branch, 'report.json'), 'utf8'));

for (const dir of ['shots', 'shots/clean', 'shots/overview']) fs.mkdirSync(path.join(here, dir), { recursive: true });

/** Copy one original full-page capture, byte for byte. */
function shot(branch, state) {
  const file = `index@1280${state ? `.${state}` : ''}.png`;
  const out = `shots/${branch}-${state || 'rest'}.png`;
  fs.copyFileSync(path.join(source, 'maps', branch, file), path.join(here, out));
  shotSources.push({ shot: out, original: path.join('maps', branch, file) });
  return out;
}
const shotSources = [];

const hex = (value) => {
  const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value);
  return match ? '#' + match.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, '0')).join('') : value;
};
const escape = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------------------------------------------------------------- CSS evidence

// Collapse longhands into the shorthand when every longhand moved identically (the same
// folding report.md does); keep currentColor followers as secondary rows.
const SHORTHANDS = {
  'border-color': /^border-(top|right|bottom|left|block-start|block-end|inline-start|inline-end)-color$/,
  padding: /^padding-(top|right|bottom|left|block-start|block-end|inline-start|inline-end)$/,
};
const FOLLOWERS = new Set([
  'caret-color', 'outline-color', 'column-rule-color', 'row-rule-color', 'text-decoration-color',
  'text-emphasis-color', '-webkit-text-fill-color', '-webkit-text-stroke-color',
]);
function cssRows(props, state) {
  const rows = [];
  const used = new Set();
  for (const [name, pattern] of Object.entries(SHORTHANDS)) {
    const group = props.filter((p) => pattern.test(p.prop));
    if (group.length && group.every((p) => p.before === group[0].before && p.after === group[0].after)) {
      rows.push({ prop: name, before: group[0].before, after: group[0].after, note: `${group.length} longhands` });
      group.forEach((p) => used.add(p.prop));
    }
  }
  // A follower is only a follower when `color` moved the same way in this finding.
  const color = props.find((p) => p.prop === 'color');
  const follows = (p) => color && FOLLOWERS.has(p.prop) && p.before === color.before && p.after === color.after;
  const primary = props.filter((p) => !used.has(p.prop) && !follows(p)).map((p) => ({ ...p }));
  const followers = props.filter(follows).map((p) => ({ ...p, note: 'follows color', follower: true }));
  return [...primary, ...rows, ...followers].map((r) => ({ ...r, prop: state ? `:${state} ${r.prop}` : r.prop }));
}

const elements = (map, cls, tag) =>
  Object.entries(map.elements).filter(([, e]) => e.cls === cls && e.tag === tag).map(([p, e]) => ({ path: p, ...e }));

// ---------------------------------------------------------------- images

// The crop window: the first product card plus a 12px margin, identical on both sides so
// size and position changes read directly.
const CROP = { x: 12, y: 151, w: 424, h: 179 };
const LOCATOR = { x: 0, y: 0, w: 1280, h: 340 };
const RING_PAD = 8;
const RING = [224, 17, 157];

/** A plain crop of an original capture: copied pixel rows, nothing drawn. */
function cleanCrop(fullShot) {
  const full = PNG.sync.read(fs.readFileSync(path.join(here, fullShot)));
  const crop = new PNG({ width: CROP.w, height: CROP.h });
  PNG.bitblt(full, crop, CROP.x, CROP.y, CROP.w, CROP.h, 0, 0);
  const out = `shots/clean/${path.basename(fullShot, '.png')}-crop-${CROP.x}-${CROP.y}-${CROP.w}x${CROP.h}.png`;
  fs.writeFileSync(path.join(here, out), PNG.sync.write(crop));
  if (!cropSources.some((c) => c.crop === out)) cropSources.push({ crop: out, source: fullShot, ...CROP });
  return out;
}
const cropSources = [];

/**
 * The overview map as a PNG (GitHub cannot draw SVG overlays in a comment): the top of the
 * after capture at half size, faded outside the changed elements, with a ring round each.
 * This is the ONLY annotated image, and it is never used as a before/after picture.
 */
function overviewPng(fullShot, rects, id) {
  const full = PNG.sync.read(fs.readFileSync(path.join(here, fullShot)));
  const w = LOCATOR.w / 2;
  const h = LOCATOR.h / 2;
  const out = new PNG({ width: w, height: h });
  const boxes = rects.map(([x, y, bw, bh]) => [(x - RING_PAD) / 2, (y - RING_PAD) / 2, (bw + 2 * RING_PAD) / 2, (bh + 2 * RING_PAD) / 2]);
  const inside = (x, y, t = 0) => boxes.some(([bx, by, bw, bh]) => x >= bx - t && x < bx + bw + t && y >= by - t && y < by + bh + t);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) sum += full.data[((2 * y + dy) * full.width + 2 * x + dx) * 4 + c];
        out.data[o + c] = Math.round(sum / 4);
      }
      out.data[o + 3] = 255;
      const ring = inside(x, y, 0) && !inside(x, y, -3);
      if (ring) for (let c = 0; c < 3; c++) out.data[o + c] = RING[c];
      else if (!inside(x, y)) for (let c = 0; c < 3; c++) out.data[o + c] = Math.round(out.data[o + c] * 0.45 + 255 * 0.55);
    }
  }
  const file = `shots/overview/${id}.png`;
  fs.writeFileSync(path.join(here, file), PNG.sync.write(out));
  return file;
}

// ---------------------------------------------------------------- the report data

const runs = [];
const sections = [];
const stateName = (state) => (state === 'hover' ? 'hovered' : 'focused');

// S1: card title colour
{
  const report = readReport('s1-colour');
  runs.push({ name: 's1-colour', report });
  const findings = report.surfaces[0].findings;
  const changed = new Set(findings.map((f) => f.path));
  const after = elements(readMap('s1-colour'), 'card-title', 'h2').filter((e) => changed.has(e.path));
  sections.push({
    id: 'card-titles',
    title: 'Card titles',
    line: `The titles on all ${after.length} product cards (${after.map((e) => e.text).join(', ')}) change from dark indigo to dark red.`,
    pairs: [{ before: shot('main'), after: shot('s1-colour'), what: 'the first card title' }],
    where: { shot: shot('s1-colour'), rects: after.map((e) => e.rect), label: `${after.length} titles` },
    css: { selector: 'h2.card-title', paths: [...changed], rules: report.reach.rules, rows: cssRows(findings[0].props) },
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
  sections.push({
    id: 'product-cards',
    title: 'Product cards',
    line: `All ${after.length} product cards get more space inside, so their content moves in from the edge and each card grows ${after[0].rect[3] - before[0].rect[3]}px taller.`,
    pairs: [{ before: shot('main'), after: shot('s2-spacing'), what: 'the first product card' }],
    where: { shot: shot('s2-spacing'), rects: after.map((e) => e.rect), label: `${after.length} cards` },
    css: { selector: 'article.card', paths: [...changed], rules: report.reach.rules, rows: cssRows(findings[0].props) },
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
  sections.push({
    id: 'add-to-basket-buttons',
    title: 'Add to basket buttons',
    line: `On all ${after.length} cards, hovering turns the button red instead of blue and the keyboard focus ring turns green instead of amber. The resting button is unchanged.`,
    pairs: states.map((state) => ({
      state,
      before: shot('main', state),
      after: shot('s3-hover-focus', state),
      what: `the first Add to basket button while ${stateName(state)}`,
    })),
    where: { shot: shot('s3-hover-focus'), rects: after.map((e) => e.rect), label: `${after.length} buttons` },
    css: {
      selector: 'button.btn',
      paths: [...changed],
      rules: report.reach.rules,
      rows: states.flatMap((state) => cssRows(findings.find((f) => f.state === state).props, state)),
    },
  });
}

for (const s of sections) {
  s.pairs = s.pairs.map((p) => ({ ...p, beforeCrop: cleanCrop(p.before), afterCrop: cleanCrop(p.after) }));
  s.where.overview = overviewPng(s.where.shot, s.where.rects, s.id);
}
const elementCount = sections.reduce((n, s) => n + s.css.paths.length, 0);
const ruleCount = sections.reduce((n, s) => n + s.css.rules.length, 0);
const captureStates = readMap('main').stateLayers;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const summaryLine = `${plural(sections.length, 'change')} to review on index at 1280px wide: ${plural(elementCount, 'element')}, ${plural(ruleCount, 'changed CSS rule')}.`;
const BANNER_TITLE = 'Design preview, not shipped.';
const BANNER_TEXT = 'Built from real fixture captures. It does not certify these changes.';

// ---------------------------------------------------------------- shared theme plumbing

const THEME_SCRIPT = `<script>
(() => {
  const root = document.documentElement;
  const fromUrl = new URLSearchParams(location.search).get('theme');
  let saved = null;
  try { saved = localStorage.getItem('styleproof-preview-theme'); } catch {}
  const apply = (theme) => {
    if (theme === 'light' || theme === 'dark') root.dataset.theme = theme; else delete root.dataset.theme;
    document.querySelectorAll('[data-set-theme]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.setTheme === (theme || 'auto'))));
  };
  apply(fromUrl || saved || 'auto');
  addEventListener('DOMContentLoaded', () => {
    apply(root.dataset.theme || 'auto');
    document.querySelectorAll('[data-set-theme]').forEach((b) => b.addEventListener('click', () => {
      apply(b.dataset.setTheme);
      try { localStorage.setItem('styleproof-preview-theme', b.dataset.setTheme); } catch {}
    }));
  });
})();
</script>`;
const THEME_SWITCH = `<div class="theme" role="group" aria-label="Colour theme">${['auto', 'light', 'dark']
  .map((t) => `<button type="button" data-set-theme="${t}" aria-pressed="false">${t[0].toUpperCase() + t.slice(1)}</button>`)
  .join('')}</div>`;
const THEME_CSS = `
.theme { display: inline-flex; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--panel); }
.theme button { font: inherit; font-size: .85rem; padding: 4px 12px; border: 0; background: transparent; color: var(--muted); cursor: pointer; }
.theme button + button { border-left: 1px solid var(--line); }
.theme button[aria-pressed="true"] { background: var(--ink); color: var(--panel); }
.theme button:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }`;

// Token sets. Light is the default; dark applies by system preference unless light is forced,
// or whenever dark is forced.
const tokens = (light, dark) => `
:root { color-scheme: light; ${light} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { color-scheme: dark; ${dark} } }
:root[data-theme="dark"] { color-scheme: dark; ${dark} }`;

// ---------------------------------------------------------------- browser report

function frame(image, rects, label) {
  const holes = rects
    .map((r) => `<rect x="${r[0] - RING_PAD}" y="${r[1] - RING_PAD}" width="${r[2] + 2 * RING_PAD}" height="${r[3] + 2 * RING_PAD}" rx="6" fill="#000"/>`)
    .join('');
  const rings = rects
    .map((r) => `<rect class="ring" x="${r[0] - RING_PAD}" y="${r[1] - RING_PAD}" width="${r[2] + 2 * RING_PAD}" height="${r[3] + 2 * RING_PAD}" rx="6"/>`)
    .join('');
  const id = `mask-${label.replace(/\W+/g, '-')}`;
  return `<svg viewBox="${LOCATOR.x} ${LOCATOR.y} ${LOCATOR.w} ${LOCATOR.h}" role="img" aria-label="${escape(label)}" class="map">
  <defs><mask id="${id}"><rect width="1280" height="800" fill="#fff"/>${holes}</mask></defs>
  <image href="${image}" width="1280" height="800"/>
  <rect class="dim" width="1280" height="800" mask="url(#${id})"/>${rings}
</svg>`;
}

const swatch = (value) => (/^rgb\(/.test(value) ? `<i class="sw" style="background:${value}"></i>` : '');

function browserSection(s) {
  const pairs = s.pairs
    .map((p) => {
      const tag = p.state ? `<span class="state">while ${stateName(p.state)}</span>` : '';
      const img = (file, side) =>
        `<img class="shot ${side}" src="${file}" width="${CROP.w}" height="${CROP.h}" alt="${side === 'before' ? 'Before' : 'After'}: ${escape(p.what)}">`;
      return `<div class="pair">
  <figure><figcaption><span class="side before">Before</span>${tag}</figcaption>${img(p.beforeCrop, 'before')}</figure>
  <figure><figcaption><span class="side after">After</span>${tag}</figcaption>${img(p.afterCrop, 'after')}</figure>
</div>`;
    })
    .join('');
  const fullPages = s.pairs
    .map((p) => {
      const tag = p.state ? ` while ${stateName(p.state)}` : '';
      return `<div class="pair full">
  <figure><figcaption><span class="side before">Before</span><span class="state">whole page${tag}</span></figcaption><img class="shot before" loading="lazy" src="${p.before}" width="1280" height="800" alt="Before: the whole index page${tag}"></figure>
  <figure><figcaption><span class="side after">After</span><span class="state">whole page${tag}</span></figcaption><img class="shot after" loading="lazy" src="${p.after}" width="1280" height="800" alt="After: the whole index page${tag}"></figure>
</div>`;
    })
    .join('');
  const rows = s.css.rows
    .map(
      (r) => `<tr${r.follower ? ' class="follower"' : ''}><td><code>${escape(r.prop)}</code>${r.note ? ` <small>${r.note === 'follows color' ? 'follows <code>color</code>' : `(${r.note})`}</small>` : ''}</td>
  <td>${swatch(r.before)}<code>${escape(hex(r.before))}</code></td><td>${swatch(r.after)}<code>${escape(hex(r.after))}</code></td></tr>`,
    )
    .join('');
  const rules = s.css.rules.map((r) => `<code>${escape(r.key)}</code>`).join(', ');
  return `<section class="change" id="${s.id}">
  <div class="head">
    <div><h2>${escape(s.title)}</h2><p class="line">${escape(s.line)}</p></div>
    <figure class="where">${frame(s.where.shot, s.where.rects, `Where on the page: ${s.where.label} highlighted`)}<figcaption>Where: ${s.where.label} on the page</figcaption></figure>
  </div>
  ${pairs}
  <details class="more css"><summary>Show the CSS</summary><div class="more-body">
    <p class="selector"><code>${escape(s.css.selector)}</code> · ${plural(s.css.paths.length, 'element')} · changed rule${s.css.rules.length === 1 ? '' : 's'} ${rules} in <code>${escape(s.css.rules[0].sheet)}</code></p>
    <table><thead><tr><th>Property</th><th>Before</th><th>After</th></tr></thead><tbody>${rows}</tbody></table>
    <details class="paths"><summary>Element paths</summary><ol>${s.css.paths.map((p) => `<li><code>${escape(p)}</code></li>`).join('')}</ol></details>
  </div></details>
  <details class="more pages"><summary>Show the whole page</summary><div class="more-body">${fullPages}</div></details>
</section>`;
}

function coverageSection() {
  const rules = sections.flatMap((s) => s.css.rules.map((r) => ({ ...r, section: s })));
  return `<section class="coverage" aria-labelledby="coverage-title">
  <h2 id="coverage-title">What was captured</h2>
  <ul>
    <li>The <strong>index</strong> page at 1280px wide, at rest and in ${captureStates.length} forced states: ${captureStates.map((s) => `<code>:${escape(s)}</code>`).join(', ')}.</li>
    <li>${plural(rules.length, 'changed CSS rule')} in <code>${escape(rules[0].sheet)}</code>, each matched by elements on the captured page: ${rules.map((r) => `<a href="#${r.section.id}"><code>${escape(r.key)}</code></a>`).join(', ')}.</li>
  </ul>
</section>`;
}

function runDetails() {
  const rows = runs.flatMap(({ name, report }) => [
    `<tr><td>${escape(name)}</td><td>gate mode</td><td><code>${escape(report.gateMode)}</code></td><td></td></tr>`,
    `<tr><td>${escape(name)}</td><td>source binding</td><td><code>${escape(report.sourceBinding.status)}</code></td><td>compatibility <code>${escape(report.sourceBinding.compatibility)}</code>; observed before <code>${escape(report.sourceBinding.before.observed.slice(0, 12))}</code>, after <code>${escape(report.sourceBinding.after.observed.slice(0, 12))}</code></td></tr>`,
    `<tr><td>${escape(name)}</td><td>evidence digests</td><td><code>${escape(report.evidenceBinding.before.algorithm)}</code></td><td>before <code>${escape(report.evidenceBinding.before.digest.slice(0, 16))}…</code>, after <code>${escape(report.evidenceBinding.after.digest.slice(0, 16))}…</code></td></tr>`,
    ...report.reach.gaps.map(
      (g) => `<tr><td>${escape(name)}</td><td>reach <code>${escape(g.join)}</code> (${escape(g.kind)})</td><td><code>${escape(g.status)}</code></td><td>${escape(g.reason)}</td></tr>`,
    ),
  ]);
  return `<details class="more run-details"><summary>Technical run details</summary><div class="more-body">
  <table><thead><tr><th>Run</th><th>Check</th><th>Status</th><th>Recorded detail</th></tr></thead><tbody>${rows.join('')}</tbody></table>
</div></details>`;
}

const browserHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>StyleProof report preview</title>
${THEME_SCRIPT}
<style>
${tokens(
  '--bg: #f6f7f9; --panel: #fff; --ink: #14171c; --muted: #535b67; --line: #d5dae1; --link: #0b57c2; --focus: #0b57c2; --before: #7a4f00; --before-bg: #fff3d6; --after: #0a6436; --after-bg: #dcf5e6; --ring: #e0119d; --dim: rgb(255 255 255 / .55);',
  '--bg: #0f1216; --panel: #171b21; --ink: #e8ebef; --muted: #9aa3ae; --line: #2a3038; --link: #8ab4ff; --focus: #8ab4ff; --before-bg: #3a2b0a; --before: #f3c46b; --after-bg: #0e3320; --after: #74dba3; --ring: #e0119d; --dim: rgb(255 255 255 / .5);',
)}
${THEME_CSS}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
a { color: var(--link); }
main { max-width: 1120px; margin: 0 auto; padding: 24px 16px 64px; }
.topbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
header.top h1 { font-size: 1.25rem; margin: 0; }
header.top p.summary { margin: 4px 0 0; color: var(--muted); }
nav.toc { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0 8px; }
nav.toc a { display: inline-block; padding: 4px 12px; border: 1px solid var(--line); border-radius: 999px; color: inherit; text-decoration: none; background: var(--panel); font-size: .9rem; }
section.change, section.coverage { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 20px; margin-top: 20px; }
.head { display: grid; grid-template-columns: 1fr minmax(160px, 240px); gap: 16px; align-items: start; }
.head h2, .coverage h2 { margin: 0 0 4px; font-size: 1.15rem; }
.head p.line { margin: 0; font-size: 1.05rem; }
.coverage ul { margin: 8px 0 0; padding-left: 20px; }
.coverage li + li { margin-top: 4px; }
figure { margin: 0; }
.where figcaption { font-size: .8rem; color: var(--muted); margin-top: 4px; }
.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 16px; }
.pair figcaption { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; }
.side { font-weight: 700; font-size: .8rem; letter-spacing: .06em; text-transform: uppercase; padding: 2px 10px; border-radius: 6px; }
.side.before { background: var(--before-bg); color: var(--before); }
.side.after { background: var(--after-bg); color: var(--after); }
.state { font-size: .85rem; color: var(--muted); }
.shot, .map { display: block; width: 100%; height: auto; border-radius: 8px; border: 2px solid var(--line); background: #fff; }
.shot.before { border-color: color-mix(in srgb, var(--before) 45%, transparent); }
.shot.after { border-color: color-mix(in srgb, var(--after) 45%, transparent); }
.map { border-width: 1px; }
.map .dim { fill: var(--dim); }
.map .ring { fill: none; stroke: var(--ring); stroke-width: 3; vector-effect: non-scaling-stroke; }
details.more { margin-top: 16px; border-top: 1px solid var(--line); padding-top: 12px; }
details.more + details.more { margin-top: 0; border-top: 0; }
details.more > summary { cursor: pointer; font-weight: 600; color: var(--muted); width: fit-content; }
details.more > summary:hover { color: var(--ink); }
summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 4px; }
.more-body { margin-top: 12px; overflow-x: auto; }
.selector { margin: 0 0 8px; color: var(--muted); font-size: .9rem; overflow-wrap: anywhere; }
table { border-collapse: collapse; width: 100%; margin-bottom: 12px; font-size: .9rem; }
th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--line); vertical-align: middle; }
th { color: var(--muted); font-weight: 600; }
tr.follower td { color: var(--muted); font-size: .85rem; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .9em; }
small { color: var(--muted); }
.sw { display: inline-block; width: .9em; height: .9em; border-radius: 3px; margin-right: 6px; vertical-align: -1px; border: 1px solid rgb(127 127 127 / .5); }
.paths summary { cursor: pointer; color: var(--muted); font-size: .85rem; }
.paths ol { margin: 6px 0 0; padding-left: 20px; font-size: .8rem; overflow-wrap: anywhere; }
.banner { margin: 0 0 16px; padding: 10px 14px; border-radius: 8px; font-size: .9rem; background: var(--before-bg); color: var(--ink); border: 1px solid color-mix(in srgb, var(--before) 35%, transparent); }
details.run-details { margin-top: 32px; border-top: 0; }
.run-details td { font-size: .85rem; overflow-wrap: anywhere; }
footer { margin-top: 32px; color: var(--muted); font-size: .85rem; }
@media (max-width: 720px) {
  .head { grid-template-columns: 1fr; }
  .where { max-width: 320px; }
  .pair { grid-template-columns: 1fr; gap: 12px; }
  section.change, section.coverage { padding: 16px; }
}
</style>
</head>
<body>
<main>
<header class="top">
  <p class="banner" role="note"><strong>${BANNER_TITLE}</strong> ${BANNER_TEXT}</p>
  <div class="topbar"><h1>StyleProof report</h1>${THEME_SWITCH}</div>
  <p class="summary">${escape(summaryLine)}</p>
  <nav class="toc" aria-label="Changes">${sections.map((s) => `<a href="#${s.id}">${escape(s.title)}</a>`).join('')}</nav>
</header>
${sections.map(browserSection).join('\n')}
${coverageSection()}
${runDetails()}
<footer>Throwaway design preview. Each change section is one real fixture pull request (S1 colour, S2 spacing, S3 hover and focus) compared with the fixture app's main branch; screenshots, element boxes and CSS values come from those captures and their report.json. The same report as a GitHub PR comment: <a href="github-comment.html">github-comment.html</a>.</footer>
</main>
</body>
</html>
`;
fs.writeFileSync(path.join(here, 'index.html'), browserHtml);

// ---------------------------------------------------------------- GitHub comment Markdown

// The comment must survive GitHub's sanitiser: Markdown plus a few allowed tags (details,
// summary, img with src/alt/width/height, sub). No style or class attributes, no SVG.
const GH_IMG_WIDTH = 340;
const mdCode = (text) => '`' + String(text).replace(/`/g, '') + '`';
const mdCell = (text) => String(text).replace(/\|/g, '\\|');

function markdownSection(s) {
  const lines = [`### ${s.title}`, '', s.line, ''];
  // One line: a line holding only an <img> would start a raw HTML block on GitHub.
  lines.push(`<img src="${s.where.overview}" width="320" alt="Where on the page: ${s.where.label} highlighted"><br><sub>Where: ${s.where.label} on the page</sub>`, '');
  for (const p of s.pairs) {
    if (p.state) lines.push(`**While ${stateName(p.state)}**`, '');
    lines.push('| Before | After |', '| --- | --- |');
    lines.push(
      `| <img src="${p.beforeCrop}" width="${GH_IMG_WIDTH}" alt="Before: ${p.what}"> | <img src="${p.afterCrop}" width="${GH_IMG_WIDTH}" alt="After: ${p.what}"> |`,
      '',
    );
  }
  lines.push('<details>', '<summary>Show the CSS</summary>', '');
  lines.push(
    `${mdCode(s.css.selector)} · ${plural(s.css.paths.length, 'element')} · changed rule${s.css.rules.length === 1 ? '' : 's'} ${s.css.rules.map((r) => mdCode(r.key)).join(', ')} in ${mdCode(s.css.rules[0].sheet)}`,
    '',
  );
  lines.push('| Property | Before | After |', '| --- | --- | --- |');
  for (const r of s.css.rows) {
    const note = r.note ? (r.note === 'follows color' ? ' (follows `color`)' : ` (${r.note})`) : '';
    lines.push(`| ${mdCell(mdCode(r.prop) + note)} | ${mdCode(hex(r.before))} | ${mdCode(hex(r.after))} |`);
  }
  lines.push('', '</details>', '');
  return lines.join('\n');
}

// Footer: the certify-mode guidance the Action writes when report.json says gateMode
// "certify" and surfaces changed (copied from action.yml), only if every run agrees.
const gateModes = [...new Set(runs.map((r) => r.report.gateMode))];
const CERTIFY_CHANGED =
  '_Certify mode: the report shows changed or new surfaces, so the certify gate fails this job. Review them; to accept, rebuild the map with `styleproof-map` and rerun the report._';
const markdown = [
  '## 🗺️ StyleProof report',
  '',
  '> [!NOTE]',
  `> **${BANNER_TITLE}** ${BANNER_TEXT}`,
  '',
  `**${plural(sections.length, 'change')} to review** on ${mdCode('index')} at 1280px wide: ${plural(elementCount, 'element')}, ${plural(ruleCount, 'changed CSS rule')}.`,
  '',
  ...sections.map(markdownSection),
  '---',
  '',
  '[**Open the full visual report →**](index.html)',
  '',
  ...(gateModes.length === 1 && gateModes[0] === 'certify' ? [CERTIFY_CHANGED, ''] : []),
].join('\n');
fs.writeFileSync(path.join(here, 'github-comment.md'), markdown);

// Check the Markdown against GitHub's documented limits before simulating it.
const GH_COMMENT_LIMIT = 65536;
const ALLOWED_TAGS = new Set(['details', 'summary', 'img', 'sub', 'br']);
const ALLOWED_IMG_ATTRS = new Set(['src', 'alt', 'width', 'height']);
const markdownChecks = { characters: markdown.length, limit: GH_COMMENT_LIMIT, tags: {}, problems: [] };
if (markdown.length > GH_COMMENT_LIMIT) markdownChecks.problems.push(`over ${GH_COMMENT_LIMIT} characters`);
for (const [, closing, tag, attrs] of markdown.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
  markdownChecks.tags[tag] = (markdownChecks.tags[tag] || 0) + (closing ? 0 : 1);
  if (!ALLOWED_TAGS.has(tag)) markdownChecks.problems.push(`tag <${tag}> is not in the allowed set`);
  for (const [, name] of attrs.matchAll(/([\w-]+)=/g)) {
    if (tag !== 'img' || !ALLOWED_IMG_ATTRS.has(name)) markdownChecks.problems.push(`attribute ${name} on <${tag}>`);
  }
}
if (/style=|class=|<svg|<script|<style/i.test(markdown)) markdownChecks.problems.push('style, class, svg, script or style element present');
if (markdownChecks.problems.length) throw new Error('github-comment.md breaks GitHub limits: ' + markdownChecks.problems.join('; '));

// ---------------------------------------------------------------- local GitHub simulation

// A deliberately small renderer for the constructs github-comment.md uses. It is NOT
// GitHub's renderer; it imitates: single newlines as line breaks in comments, alerts,
// tables that scroll sideways when too wide, colour swatches after HEX code spans, and the
// sanitiser stripping every attribute except img src/alt/width/height.
function sanitiseTag(tag) {
  const match = /^<(\/?)(\w+)([^>]*)>$/.exec(tag);
  if (!match || !ALLOWED_TAGS.has(match[2])) return escape(tag);
  if (match[1]) return `</${match[2]}>`;
  const attrs = [...match[3].matchAll(/([\w-]+)="([^"]*)"/g)]
    .filter(([, name]) => match[2] === 'img' && ALLOWED_IMG_ATTRS.has(name))
    .map(([, name, value]) => ` ${name}="${escape(value)}"`)
    .join('');
  return `<${match[2]}${attrs}>`;
}
function inline(text) {
  let out = '';
  let last = 0;
  const pattern = /(`[^`]+`)|(<\/?(?:img|sub|br)\b[^>]*>)|(\*\*.+?\*\*)|(_[^_]+_)|(\[[^\]]+\]\([^)]+\))|(\\\|)/g;
  for (const m of text.matchAll(pattern)) {
    out += escape(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) {
      const code = m[1].slice(1, -1);
      const colour = /^#[0-9a-fA-F]{6}$/.test(code) ? `<span class="gh-swatch" style="background:${code}"></span>` : '';
      out += `<code>${escape(code)}${colour}</code>`;
    } else if (m[2]) out += sanitiseTag(m[2]);
    else if (m[3]) out += `<strong>${inline(m[3].slice(2, -2))}</strong>`;
    else if (m[4]) out += `<em>${inline(m[4].slice(1, -1))}</em>`;
    else if (m[5]) {
      const [, label, href] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(m[5]);
      out += `<a href="${escape(href)}">${inline(label)}</a>`;
    } else if (m[6]) out += '|';
  }
  return out + escape(text.slice(last));
}
const splitRow = (line) =>
  line.replace(/^\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim());
function renderMarkdown(md) {
  const lines = md.split('\n');
  const html = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) html.push(`<p>${paragraph.map(inline).join('<br>\n')}</p>`);
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { flush(); continue; }
    if (/^<!--.*-->$/.test(line)) continue;
    let m;
    if ((m = /^(#{1,6}) (.*)$/.exec(line))) { flush(); html.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); continue; }
    if (/^---$/.test(line)) { flush(); html.push('<hr>'); continue; }
    if (/^<details>$/.test(line)) { flush(); html.push('<details>'); continue; }
    if (/^<\/details>$/.test(line)) { flush(); html.push('</details>'); continue; }
    if ((m = /^<summary>(.*)<\/summary>$/.exec(line))) { flush(); html.push(`<summary>${inline(m[1])}</summary>`); continue; }
    if (/^> /.test(line)) {
      flush();
      const quote = [];
      while (i < lines.length && /^> ?/.test(lines[i])) quote.push(lines[i++].replace(/^> ?/, ''));
      i--;
      const alert = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]$/.exec(quote[0]);
      if (alert) {
        const kind = alert[1].toLowerCase();
        html.push(`<div class="gh-alert gh-alert-${kind}"><p class="gh-alert-title">${alert[1][0] + kind.slice(1)}</p><p>${quote.slice(1).map(inline).join('<br>\n')}</p></div>`);
      } else html.push(`<blockquote><p>${quote.map(inline).join('<br>\n')}</p></blockquote>`);
      continue;
    }
    if (/^\|/.test(line)) {
      flush();
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      i--;
      const [head, , ...body] = rows;
      html.push(
        `<table><thead><tr>${splitRow(head).map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body
          .map((r) => `<tr>${splitRow(r).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`,
      );
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return html.join('\n');
}

const LIMITS = [
  'Rendered on this machine by a small renderer written for this preview, with styles that approximate GitHub. It is not GitHub’s renderer: fonts, spacing and the exact sanitiser will differ. Nothing was posted to GitHub.',
  'Image and link paths are relative to this folder. A real comment needs absolute URLs to committed or uploaded files.',
  'GitHub strips CSS, so before and after cannot stack on a phone: they stay side by side in a two-column table. This simulation shrinks the images to fit a narrow screen; GitHub’s own phone layout was not checked and may scroll the table sideways instead.',
  'GitHub draws a colour swatch after a HEX code in backticks in issue and pull request comments. Here that swatch is imitated.',
  'The Action’s hidden receipt markers (head commit, run id) are left out: these three fixture runs have no single pull request head or Action run.',
];

const githubHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PR comment preview</title>
${THEME_SCRIPT}
<style>
${tokens(
  '--bg: #f6f8fa; --panel: #ffffff; --ink: #1f2328; --muted: #59636e; --line: #d1d9e0; --subtle: #f6f8fa; --code-bg: rgb(129 139 152 / .12); --link: #0969da; --focus: #0969da; --note: #0969da; --sim-bg: #fff8c5; --sim-line: #d4a72c;',
  '--bg: #010409; --panel: #0d1117; --ink: #f0f6fc; --muted: #9198a1; --line: #3d444d; --subtle: #151b23; --code-bg: rgb(101 108 118 / .2); --link: #4493f8; --focus: #4493f8; --note: #4493f8; --sim-bg: #2b2111; --sim-line: #9e6a03;',
)}
${THEME_CSS}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif; }
a { color: var(--link); }
main { max-width: 1280px; margin: 0 auto; padding: 24px 16px 64px; }
.topbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
h1.page { font-size: 1.25rem; margin: 0; }
.sim { margin: 12px 0 20px; padding: 12px 16px; border: 1px solid var(--sim-line); background: var(--sim-bg); border-radius: 6px; }
.sim strong { display: block; margin-bottom: 4px; }
.sim ul { margin: 0; padding-left: 20px; }
.panes { display: grid; grid-template-columns: minmax(0, 760px) minmax(0, 1fr); gap: 20px; align-items: start; }
.pane-title { font-size: .8rem; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin: 0 0 6px; }
.comment { border: 1px solid var(--line); border-radius: 6px; background: var(--panel); }
.comment-head { padding: 8px 16px; border-bottom: 1px solid var(--line); background: var(--subtle); border-radius: 6px 6px 0 0; color: var(--muted); }
.markdown-body { padding: 16px; overflow-wrap: break-word; }
.markdown-body > :first-child { margin-top: 0; }
.markdown-body h2 { font-size: 1.5em; font-weight: 600; margin: 24px 0 16px; padding-bottom: .3em; border-bottom: 1px solid var(--line); }
.markdown-body h3 { font-size: 1.25em; font-weight: 600; margin: 24px 0 16px; }
.markdown-body p, .markdown-body table, .markdown-body details, .markdown-body .gh-alert { margin: 0 0 16px; }
.markdown-body table { display: block; width: max-content; max-width: 100%; overflow: auto; border-spacing: 0; border-collapse: collapse; }
.markdown-body th, .markdown-body td { padding: 6px 13px; border: 1px solid var(--line); }
.markdown-body th { font-weight: 600; }
.markdown-body tr:nth-child(2n) { background: var(--subtle); }
.markdown-body img { max-width: 100%; box-sizing: content-box; vertical-align: middle; }
.markdown-body code { padding: .2em .4em; font-size: 85%; background: var(--code-bg); border-radius: 6px; font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace; }
.gh-swatch { display: inline-block; width: 8px; height: 8px; margin-left: 4px; border-radius: 50%; border: 1px solid var(--line); }
.markdown-body hr { height: .25em; margin: 24px 0; padding: 0; border: 0; background: var(--line); }
.markdown-body summary { cursor: pointer; }
.markdown-body details[open] > summary { margin-bottom: 16px; }
.markdown-body sub { font-size: 75%; }
.gh-alert { padding: 8px 16px; border-left: .25em solid var(--note); }
.gh-alert p { margin: 0; }
.gh-alert-title { color: var(--note); font-weight: 500; margin-bottom: 4px !important; }
summary:focus-visible, a:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
pre.source { margin: 0; padding: 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); max-height: 80vh; overflow: auto;
  white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
.checks { color: var(--muted); font-size: 12px; margin: 8px 0 0; }
@media (max-width: 900px) { .panes { grid-template-columns: minmax(0, 1fr); } }
</style>
</head>
<body>
<main>
<div class="topbar"><h1 class="page">How the report would look as a GitHub PR comment</h1>${THEME_SWITCH}</div>
<div class="sim" role="note"><strong>Local simulation, not GitHub.</strong><ul>${LIMITS.map((l) => `<li>${escape(l)}</li>`).join('')}</ul></div>
<div class="panes">
  <section aria-labelledby="rendered-title">
    <p class="pane-title" id="rendered-title">Rendered (simulated)</p>
    <div class="comment"><div class="comment-head">Bot comment on the pull request (simulated)</div>
      <div class="markdown-body">${renderMarkdown(markdown)}</div></div>
  </section>
  <section aria-labelledby="source-title">
    <p class="pane-title" id="source-title">Markdown source: <a href="github-comment.md">github-comment.md</a></p>
    <pre class="source"><code>${escape(markdown)}</code></pre>
    <p class="checks">${markdownChecks.characters.toLocaleString('en-GB')} of ${GH_COMMENT_LIMIT.toLocaleString('en-GB')} characters. HTML used: ${Object.entries(markdownChecks.tags).map(([t, n]) => `&lt;${t}&gt; ×${n}`).join(', ')}. No style, class, SVG or script.</p>
  </section>
</div>
</main>
</body>
</html>
`;
fs.writeFileSync(path.join(here, 'github-comment.html'), githubHtml);

// ---------------------------------------------------------------- developer files

const notes = [
  '# Developer notes (not part of the report)',
  '',
  'Raw `comparability` entries from each fixture report.json. Every run records the',
  'product-state flag below; it is a suspected StyleProof bug under diagnosis in a separate',
  'thread, so neither the browser report nor the PR comment shows it.',
  '',
  ...runs.map(({ name, report }) => `- \`${name}\`: \`${JSON.stringify(report.comparability)}\``),
  '',
];
fs.writeFileSync(path.join(here, 'DEVELOPER-NOTES.md'), notes.join('\n'));
fs.writeFileSync(
  path.join(here, 'shots', 'clean', 'sources.json'),
  JSON.stringify({ crops: cropSources, fullPages: [...new Map(shotSources.map((s) => [s.shot, s])).values()] }, null, 2) + '\n',
);
console.log(`wrote index.html (${sections.length} sections), github-comment.md (${markdown.length} chars), github-comment.html`);
