// Verifies the report preview: layout at 1280/390 in light and dark, theme switch, CSS
// disclosure, light/dark text contrast (WCAG 2.x), and clean-crop pixel identity.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire('/Users/chief/Mini/Projects/StyleProof/package.json');
const { PNG } = require('pngjs');
const { chromium } = require('playwright');

const dir = process.argv[2];
const maps = process.argv[3];
const out = process.argv[4];
fs.mkdirSync(out, { recursive: true });
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++; return n; };
const region = (png, x, y, w, h) => { const o = new PNG({ width: w, height: h }); PNG.bitblt(png, o, x, y, w, h, 0, 0); return o.data; };
const sources = JSON.parse(fs.readFileSync(path.join(dir, 'shots/clean/sources.json')));
const originalOf = Object.fromEntries(sources.fullPages.map((s) => [s.shot, path.join(maps, '..', s.original)]));
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) failures++; };

console.log('== 1. Clean crops and full pages vs the ORIGINAL captures');
for (const s of sources.fullPages) check(sha(path.join(dir, s.shot)) === sha(originalOf[s.shot]), `${s.shot} is byte-identical to ${s.original}`);
for (const c of sources.crops) {
  const orig = PNG.sync.read(fs.readFileSync(originalOf[c.source]));
  const crop = PNG.sync.read(fs.readFileSync(path.join(dir, c.crop)));
  const n = diff(crop.data, region(orig, c.x, c.y, c.w, c.h));
  check(n === 0, `${c.crop}: ${n} of ${c.w * c.h} pixels differ from the original capture region`);
}
const md = fs.readFileSync(path.join(dir, 'github-comment.md'), 'utf8');
const mdImgs = [...md.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]);
const cropFiles = new Set(sources.crops.map((c) => c.crop));
const tableImgs = [...md.matchAll(/^\| <img src="([^"]+)".*<img src="([^"]+)"/gm)].flatMap((m) => [m[1], m[2]]);
check(tableImgs.length === 8 && tableImgs.every((f) => cropFiles.has(f)), `github-comment.md: all ${tableImgs.length} before/after images are clean crops`);
check(mdImgs.filter((f) => !cropFiles.has(f)).every((f) => f.startsWith('shots/overview/')), 'github-comment.md: the only other images are overview maps');

console.log('== 2. No run-diagnostic block or boilerplate in any report file');
const FORBIDDEN = [
  /Technical run details/i, /run-details/i, /source binding/i, /\bunverified\b/i, /not[- ]built/i,
  /does not yet join/i, /\bunmeasured\b/i, /evidence digests?/i, /gate mode/i, /product-state/i,
  /\bidentity\b/i, /\bunproven\b/i, /diagnostic/i, /Change Reach incomplete/i, /under investigation/i,
];
for (const f of ['index.html', 'github-comment.md', 'github-comment.html']) {
  const text = fs.readFileSync(path.join(dir, f), 'utf8');
  const hits = FORBIDDEN.filter((re) => re.test(text)).map(String);
  check(hits.length === 0, `${f}: none of ${FORBIDDEN.length} forbidden phrases present${hits.length ? ' FOUND: ' + hits.join(', ') : ''}`);
}
const build = fs.readFileSync(path.join(dir, 'build.mjs'), 'utf8');
check(!/function runDetails|\$\{runDetails\(\)\}|class="more run-details"/.test(build), 'build.mjs: no run-details renderer or call left');
check(/assertClean\('index\.html'/.test(build) && /assertClean\('github-comment\.md'/.test(build), 'build.mjs: refuses to write a report containing the forbidden phrases');
const notes = fs.readFileSync(path.join(dir, 'DEVELOPER-NOTES.md'), 'utf8');
check(/sourceBinding/.test(notes) && /reach gap/.test(notes) && /comparability/.test(notes), 'DEVELOPER-NOTES.md (outside the report) keeps the raw run evidence');

// WCAG contrast of every visible text run against its effective background.
const contrastScan = () => {
  const parse = (c) => {
    let m = /^rgba?\(([\d.]+),? ([\d.]+),? ([\d.]+)(?:,? \/? ?([\d.]+))?\)$/.exec(c);
    if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
    m = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)$/.exec(c);
    if (m) return [m[1] * 255, m[2] * 255, m[3] * 255, m[4] === undefined ? 1 : +m[4]];
    return null;
  };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const background = (el) => {
    const stack = [];
    for (let e = el; e; e = e.parentElement) {
      const bg = parse(getComputedStyle(e).backgroundColor);
      if (bg && bg[3] > 0) { stack.push(bg); if (bg[3] >= 1) break; }
    }
    let col = [255, 255, 255, 1];
    for (const c of stack.reverse()) col = over(c, col);
    return col;
  };
  const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const results = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!n.textContent.trim() || seen.has(el) || !el.checkVisibility() || el.closest('svg')) continue;
    seen.add(el);
    const cs = getComputedStyle(el);
    const bg = background(el);
    const fg = over(parse(cs.color), bg);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700);
    results.push({ text: n.textContent.trim().slice(0, 40), ratio: Math.round(ratio * 100) / 100, need: large ? 3 : 4.5 });
  }
  return results;
};

const browser = await chromium.launch();
for (const page of ['index.html', 'github-comment.html']) {
  for (const theme of ['light', 'dark']) {
    for (const [device, width] of [['desktop', 1280], ['phone', 390]]) {
      const label = `${page} ${theme} ${device}`;
      console.log(`== ${label}`);
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2, colorScheme: theme });
      const p = await ctx.newPage();
      await p.goto(`file://${path.join(dir, page)}?theme=${theme}`);
      await p.waitForLoadState('load');
      const m = await p.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        bg: getComputedStyle(document.body).backgroundColor,
        scrollWidth: document.documentElement.scrollWidth,
        pairs: [...document.querySelectorAll('.pair:not(.full)')].map((x) => { const [a, b] = x.querySelectorAll('figure'); return a.getBoundingClientRect().top === b.getBoundingClientRect().top ? 'side' : 'stacked'; }),
        rawCssInFirstView: [...document.querySelectorAll('section.change')].some((s) => { const c = s.cloneNode(true); c.querySelectorAll('details').forEach((d) => d.remove()); return /rgb\(|#[0-9a-f]{6}|\.card-title|padding:/.test(c.textContent); }),
        forbidden: /product-state|identity|unproven|diagnostic|technical run details|source binding|unverified|not[- ]built|does not yet join|unmeasured/i.test(document.body.innerText + [...document.querySelectorAll('summary')].map((x) => x.textContent).join(' ')),
        pairOverlays: document.querySelectorAll('.pair svg, .pair canvas, .markdown-body table svg').length,
        markdownTables: document.querySelectorAll('.markdown-body table').length,
      }));
      check(m.theme === theme, `${label}: theme applied (${m.bg})`);
      check(m.scrollWidth <= width, `${label}: page width ${m.scrollWidth}px at a ${width}px viewport (no sideways page scroll)`);
      check(!m.forbidden, `${label}: rendered page has no run-diagnostic block or wording`);
      check(m.pairOverlays === 0, `${label}: no overlay elements in any before/after image`);
      if (page === 'index.html') {
        const want = device === 'desktop' ? 'side' : 'stacked';
        check(m.pairs.length === 4 && m.pairs.every((x) => x === want), `${label}: 4 before/after pairs ${want === 'side' ? 'side by side' : 'stacked'}`);
        check(!m.rawCssInFirstView, `${label}: no raw selectors or values in the first view`);
      } else check(m.markdownTables > 0, `${label}: ${m.markdownTables} Markdown tables rendered`);
      await p.screenshot({ path: `${out}/${page.replace('.html', '')}-${theme}-${device}.png`, fullPage: true });

      // CSS disclosure: opens with the real values, closes again.
      const sel = page === 'index.html' ? '#add-to-basket-buttons details.css' : '.markdown-body details >> nth=2';
      const d = p.locator(sel).first();
      await d.locator(':scope > summary').click();
      const opened = await d.evaluate((el) => ({ open: el.open, text: el.innerText, visible: el.querySelector('table').checkVisibility() }));
      check(opened.open && opened.visible && /#1e46aa/.test(opened.text) && /#c82828/.test(opened.text) && /#faa000/.test(opened.text) && /#00a050/.test(opened.text),
        `${label}: "Show the CSS" opens and shows :hover #1e46aa→#c82828, :focus #faa000→#00a050`);
      await d.scrollIntoViewIfNeeded();
      if (device === 'desktop' || page === 'index.html') await d.screenshot({ path: `${out}/${page.replace('.html', '')}-${theme}-${device}-css-open.png` });
      await d.locator(':scope > summary').click();
      check(await d.evaluate((el) => !el.open && !el.querySelector('table').checkVisibility()), `${label}: "Show the CSS" closes again`);

      // Contrast with every disclosure open.
      await p.evaluate(() => document.querySelectorAll('details').forEach((x) => (x.open = true)));
      const scan = await p.evaluate(contrastScan);
      const bad = scan.filter((r) => r.ratio < r.need);
      const min = scan.reduce((a, r) => (r.ratio < a.ratio ? r : a), scan[0]);
      check(bad.length === 0, `${label}: contrast of ${scan.length} text runs (all disclosures open); lowest ${min.ratio}:1 ("${min.text}")${bad.length ? ' FAILING: ' + JSON.stringify(bad.slice(0, 5)) : ''}`);

      // Rendered pixels of each before/after image equal the original capture region.
      if (device === 'desktop') {
        const imgs = p.locator(page === 'index.html' ? '.pair:not(.full) img' : '.markdown-body td img');
        let worst = 0; const count = await imgs.count();
        for (let i = 0; i < count; i++) {
          const img = imgs.nth(i);
          const src = await img.getAttribute('src');
          const size = await img.evaluate((el) => { Object.assign(el.style, { position: 'fixed', left: '0', top: '0', zIndex: '99999', width: el.naturalWidth + 'px', height: el.naturalHeight + 'px', maxWidth: 'none', border: '0', borderRadius: '0', margin: '0', padding: '0' }); return { width: el.naturalWidth, height: el.naturalHeight }; });
          await p.evaluate(() => scrollTo(0, 0));
          const shotPng = PNG.sync.read(await p.screenshot({ clip: { x: 0, y: 0, ...size }, scale: 'css' }));
          await img.evaluate((el) => el.removeAttribute('style'));
          const c = sources.crops.find((x) => x.crop === src);
          const orig = PNG.sync.read(fs.readFileSync(originalOf[c.source]));
          worst = Math.max(worst, diff(shotPng.data, region(orig, c.x, c.y, c.w, c.h)));
        }
        check(count === 8 && worst === 0, `${label}: ${count} before/after images rendered on screen; most differing pixels vs original capture region = ${worst}`);
      }
      await ctx.close();
    }
  }
}

// Theme switch buttons.
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  const p = await ctx.newPage();
  await p.goto(`file://${path.join(dir, 'index.html')}`);
  const bgOf = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const auto = await bgOf();
  await p.click('[data-set-theme="dark"]'); const dark = await bgOf();
  await p.click('[data-set-theme="light"]'); const light = await bgOf();
  check(auto === light && dark !== light, `theme switch: Auto (system light) ${auto}, Dark ${dark}, Light ${light}`);
  await ctx.close();
}
await browser.close();
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
