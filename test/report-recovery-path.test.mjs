import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { generateStyleMapReport } from '../dist/report.js';
import { renderReportHtml } from '../dist/report/html.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { makeMap, rmTmp, solidPng, tmpDirs, writeCapture } from './helpers.mjs';

// #1564: every capped notice names one recovery path, the compare rerun on the original captures.
const PLACEHOLDER = 'styleproof compare <beforeDir> <afterDir> --json <file>';
const named = (dirs) =>
  `\`styleproof compare ${dirs.beforeDir} ${dirs.afterDir} --json <file>\` on the original captures`;
const BASE = 'https://github.com/BenSheridanEdwards/StyleProof/blob/' + 'c'.repeat(40) + '/pr-7/';

/** `surfaces` pages, each with one changed element carrying `properties` changed longhands (plus colour). */
function fixture(t, { properties = 2, surfaces = 6 } = {}) {
  const dirs = tmpDirs();
  t.after(() => rmTmp(dirs.root));
  for (let surface = 0; surface < surfaces; surface++) {
    for (const [dir, shift] of [
      [dirs.beforeDir, 0],
      [dirs.afterDir, 30],
    ]) {
      const style = Object.fromEntries(
        Array.from({ length: properties }, (_, i) => [
          `padding-${['top', 'left', 'right', 'bottom'][i % 4]}`,
          `${surface + shift + i}px`,
        ]),
      );
      style.color = `rgb(${surface * 20 + shift}, 0, 0)`;
      const elements = {
        [`body > div.card-${surface}`]: { tag: 'div', cls: `card-${surface}`, rect: [10, 20, 300, 60], style },
      };
      writeCapture(dir, `page-${surface}@1280`, makeMap({ elements }), solidPng(1280, 400, [shift * 5, 200, 200]));
    }
  }
  return dirs;
}

function run(dirs, name, options = {}) {
  const outDir = path.join(dirs.root, name);
  const result = generateStyleMapReport({ beforeDir: dirs.beforeDir, afterDir: dirs.afterDir, outDir, ...options });
  const read = (file) => fs.readFileSync(path.join(outDir, file), 'utf8');
  return { result, md: read('report.md'), html: read('report.html'), json: read('report.json') };
}

const recoveryLines = (text) => text.split('\n').filter((line) => line.includes('styleproof compare'));

test('legacy layout: crops capped by --max-crop-files name the compare rerun with the compared directories', (t) => {
  const dirs = fixture(t);
  const { md } = run(dirs, 'legacy', { layout: 'legacy', maxCropFiles: 1 });
  const [line] = md.split('\n').filter((l) => /crop\(s\) omitted by crop size or report budget limits/.test(l));
  assert.ok(line, md);
  assert.ok(line.includes(`for full findings, rerun ${named(dirs)}`), line);
});

test('visual-first layout: the missing-crops line names the compare rerun with the compared directories', (t) => {
  const dirs = fixture(t);
  const { md } = run(dirs, 'visual', { maxCropFiles: 1 });
  const [line] = md.split('\n').filter((l) => l.startsWith('✂️ **'));
  assert.ok(line, md);
  assert.match(line, /missing crops/);
  assert.ok(line.endsWith(` For full findings, rerun ${named(dirs)}.`), line);
});

test('report.md byte budget: the capped notices name the compare rerun with the compared directories', (t) => {
  const dirs = fixture(t, { surfaces: 60 });
  const { md } = run(dirs, 'capped', { maxReportBytes: 8_000, maxCropFiles: 1_000, maxCropBytes: 100_000_000 });
  assert.ok(Buffer.byteLength(md) <= 8_000);
  const lines = recoveryLines(md);
  assert.equal(lines.length, 2, md);
  assert.ok(lines[0].includes(`display budget (GitHub does not render markdown past ~512 KB)`), lines[0]);
  assert.ok(lines[0].includes(`For their full property tables, rerun ${named(dirs)};`), lines[0]);
  assert.match(lines[1], /^_…and \d+ more section\(s\) not listed here — for full data, rerun `/);
  assert.ok(lines[1].includes(`${named(dirs)}._`), lines[1]);
});

test('report.json findings cap: the notice names the compare rerun with the compared directories', (t) => {
  const dirs = fixture(t, { properties: 40 });
  const { md, json } = run(dirs, 'json-cap', { maxJsonBytes: 6_000 });
  assert.ok(JSON.parse(json).findingsBudget.omitted > 0);
  const [line] = md.split('\n').filter((l) => /omitted from report\.json at its byte budget/.test(l));
  assert.ok(line, md);
  assert.ok(line.includes(`every change is counted; for every finding, rerun ${named(dirs)}`), line);
});

test('report.html images omitted: the banner names the compare rerun, with the directories when given', async (t) => {
  const dirs = tmpDirs();
  t.after(() => rmTmp(dirs.root));
  fs.mkdirSync(path.join(dirs.root, 'crops'));
  fs.writeFileSync(path.join(dirs.root, 'crops/a.png'), Buffer.alloc(300_000, 1));
  fs.writeFileSync(path.join(dirs.root, 'crops/b.png'), Buffer.alloc(300_000, 2));
  const plain = '![New surface](crops/a.png)\n\n![Changed region](crops/b.png)';
  // A Markdown image block on its own is the visual layout; a list item keeps the plain layout.
  for (const markdown of [plain, `- note\n\n${plain}`]) {
    const unnamed = renderReportHtml(markdown, { outDir: dirs.root, maxBytes: 500_000 });
    assert.match(
      unnamed,
      /1 image(?:s)? omitted; for full findings, rerun <code>styleproof compare &lt;beforeDir&gt; &lt;afterDir&gt; --json &lt;file&gt;<\/code> on the original captures\./,
    );
    const recovery = { beforeDir: dirs.beforeDir, afterDir: dirs.afterDir };
    const html = renderReportHtml(markdown, { outDir: dirs.root, maxBytes: 500_000, recovery });
    assert.ok(
      html.includes(
        `<code>styleproof compare ${dirs.beforeDir} ${dirs.afterDir} --json &lt;file&gt;</code> on the original captures.`,
      ),
      html.slice(0, 2000),
    );
  }
});

test('report.html cut by htmlMaxBytes in a generated report names the compared directories', (t) => {
  const dirs = fixture(t);
  const full = run(dirs, 'full');
  const { html } = run(dirs, 'html-cap', { htmlMaxBytes: Buffer.byteLength(full.html) - 2_000 });
  assert.match(html, /images? omitted; for full findings, rerun <code>/);
  assert.ok(html.includes(`<code>styleproof compare ${dirs.beforeDir} ${dirs.afterDir} --json &lt;file&gt;</code>`));
});

test('the PR comment cut at its budget closes with its count and the compare rerun, with and without images', (t) => {
  const dirs = fixture(t);
  const { md } = run(dirs, 'comment');
  for (const options of [{}, { imageBase: BASE }]) {
    const full = reportCommentSummary(md, options);
    assert.doesNotMatch(full, /styleproof compare/, 'an uncut comment carries no recovery line');
    const maxChars = Math.floor(full.length / 2);
    const comment = reportCommentSummary(md, { ...options, maxChars });
    assert.ok(comment.length <= maxChars, `${comment.length} > ${maxChars}`);
    assert.match(comment, /^## 🗺️ StyleProof report/);
    assert.match(
      comment,
      /This comment reached GitHub's size limit\. \d+ more changes? (?:is|are) listed in the full report: open it from the link at the end of this comment\. For every finding, rerun `styleproof compare <beforeDir> <afterDir> --json <file>` on the original captures\._$/,
    );
  }
});

test('the comment keeps the report.md omission count, rebuilt with placeholders', (t) => {
  const dirs = fixture(t, { surfaces: 60 });
  const { md } = run(dirs, 'capped', { maxReportBytes: 8_000, maxCropFiles: 1_000, maxCropBytes: 100_000_000 });
  assert.ok(md.includes(named(dirs)), 'report.md names the directories');
  const more = md.split('\n').find((l) => l.startsWith('_…and '));
  assert.ok(more, md);
  const count = /^_…and (\d+) more section\(s\)/.exec(more)[1];
  const comment = reportCommentSummary(md);
  assert.ok(
    comment.endsWith(
      `\n\n_…and ${count} more section(s) not listed here — for full data, rerun \`${PLACEHOLDER}\` on the original captures._`,
    ),
    comment.slice(-400),
  );
  assert.ok(!comment.includes(dirs.root), 'the comment carries only the count from that line');
});

test('nameRecoveryDirs: false (temporary restores) names placeholders, not the directories', (t) => {
  const dirs = fixture(t);
  const { md, html } = run(dirs, 'cached', { maxCropFiles: 1, nameRecoveryDirs: false });
  const [line] = md.split('\n').filter((l) => l.startsWith('✂️ **'));
  assert.ok(line.endsWith(` For full findings, rerun \`${PLACEHOLDER}\` on the original captures.`), line);
  assert.ok(!md.includes(dirs.root) && !html.includes(dirs.root));
});

test('a directory with shell metacharacters is named as one quoted word', (t) => {
  const dirs = fixture(t);
  const spaced = { ...dirs, beforeDir: path.join(dirs.root, "base maps's") };
  fs.renameSync(dirs.beforeDir, spaced.beforeDir);
  const { md } = run(spaced, 'quoted', { maxCropFiles: 1 });
  assert.ok(
    md.includes(`rerun \`styleproof compare '${dirs.root}/base maps'\\''s' ${dirs.afterDir} --json <file>\``),
    md,
  );
});

test('an uncapped report and comment carry no recovery line', (t) => {
  const dirs = fixture(t);
  const { md, html, json } = run(dirs, 'uncapped');
  for (const text of [md, html, json, reportCommentSummary(md), reportCommentSummary(md, { imageBase: BASE })]) {
    assert.doesNotMatch(text, /styleproof compare|original captures|original diff input/);
  }
});

test("the Action's report.html size step names the baseline and fresh directories it compared", (t) => {
  const dirs = fixture(t);
  const outDir = path.join(dirs.root, 'action', 'styleproof-report');
  const { md, html, json } = run(dirs, path.join('action', 'styleproof-report'));
  // The step reads the Action's own inputs, the directories its report step compared.
  const yml = fs.readFileSync(new URL('../action.yml', import.meta.url), 'utf8');
  const step = yml.slice(yml.indexOf('- name: Bound the artifact report size'));
  const env = step.slice(step.indexOf('env:'), step.indexOf('run: |'));
  assert.match(env, /STYLEPROOF_BASELINE_DIR: \$\{\{ inputs\.baseline-dir \}\}/);
  assert.match(env, /STYLEPROOF_FRESH_DIR: \$\{\{ inputs\.fresh-dir \}\}/);
  const script = /node --input-type=module <<'NODE'\n([\s\S]*?)\n\s*NODE\n/.exec(step)[1];
  const result = spawnSync(process.execPath, ['--input-type=module'], {
    cwd: path.dirname(outDir),
    input: script,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_ACTION_PATH: fileURLToPath(new URL('..', import.meta.url)),
      REPORT_STORAGE: 'artifact',
      // Room for the text, not for every image.
      REPORT_MAX_BYTES: String(Buffer.byteLength(md) + Buffer.byteLength(json) + Buffer.byteLength(html) - 1),
      STYLEPROOF_BASELINE_DIR: '.styleproof/base maps',
      STYLEPROOF_FRESH_DIR: '.styleproof/maps',
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const shipped = fs.readFileSync(path.join(outDir, 'report.html'), 'utf8');
  assert.match(shipped, /images? omitted; for full findings, rerun <code>/);
  assert.ok(
    shipped.includes(`<code>styleproof compare '.styleproof/base maps' .styleproof/maps --json &lt;file&gt;</code>`),
    shipped.slice(0, 3000),
  );
});
