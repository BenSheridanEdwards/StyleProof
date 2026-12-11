import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { generateStructuralStyleMapReportForTesting, generateStyleMapReport } from '../dist/report.js';
import { reportCommentSummary, COMMENT_SUMMARY_MAX_CHARS } from '../dist/report-comment.js';
import { makeMap, mkTmp, rmTmp, writeCapture } from './helpers.mjs';

// QA1-01: the PR comment carries the approved per-change content (github-comment.md), not
// only the summary: each section's name, line and CSS; images only behind a verified URL.
const card = (i) => `body > main:nth-child(1) > article:nth-child(${i})`;
function report(t, extraText = '') {
  return fs.readFileSync(reportOutput(t, extraText).reportMdPath, 'utf8');
}
function reportOutput(t, extraText = '') {
  const root = mkTmp('styleproof-comment-');
  t.after(() => rmTmp(root));
  for (const [i, side] of ['before', 'after'].entries()) {
    const elements = {};
    for (const n of [1, 2]) {
      elements[card(n)] = { tag: 'article', cls: 'card', rect: [24 + (n - 1) * 420, 100, 400, 150] };
      elements[`${card(n)} > h2:nth-child(1)`] = {
        tag: 'h2',
        cls: 'card-title',
        rect: [40 + (n - 1) * 420, 120, 300, 24],
        text: n === 1 ? `Lamp${extraText}` : 'Chair',
        style: { color: i ? 'rgb(150, 30, 60)' : 'rgb(30, 60, 120)' },
      };
    }
    const png = new PNG({ width: 1280, height: 400 });
    png.data.fill(240);
    writeCapture(path.join(root, side), 'shop@1280', makeMap({ elements }), PNG.sync.write(png));
  }
  return generateStyleMapReport({
    layout: 'visual-first',
    beforeDir: path.join(root, 'before'),
    afterDir: path.join(root, 'after'),
    outDir: path.join(root, 'out'),
  });
}

const BASE = 'https://github.com/BenSheridanEdwards/StyleProof/blob/' + 'c'.repeat(40) + '/pr-7/';

test('without a verified image URL the comment carries each section as text', (t) => {
  const comment = reportCommentSummary(report(t), { imageBase: '' });
  assert.match(
    comment,
    /^## 🗺️ StyleProof report\n\n\*\*1 change to review\*\* on `shop` at 1280px wide: 2 elements\./,
  );
  assert.match(comment, /^### Card titles$/m);
  assert.match(comment, /^Both card titles \(Lamp, Chair\) change text colour from dark indigo to dark red\.$/m);
  assert.match(comment, /<sub>Where: Card titles on shop @ 1280<\/sub>/);
  assert.match(comment, /<details>\n<summary>Show the CSS<\/summary>\n\n\| Property \| Before \| After \|/);
  assert.doesNotMatch(comment, /<img|crops\/|^\| Before \| After \|$/m, 'no image can resolve, so none is posted');
  assert.doesNotMatch(comment, /<!--|^## Changes$/m, 'no hidden data, no empty Changes heading');
});

// #1594: the warning for captures with no declared product state sits beside the changes in the
// comment as in the report, so it must not send the reader to "the full report" for them.
test('the product-state warning reads the same in the comment, report.md, the job summary and report.html', (t) => {
  const warning =
    'StyleProof could not confirm that the before and after captures show the app in the same state (same data and fixtures). A change in this report could come from different content, not from this pull request, so check each one is intended. To remove this warning, declare `productState` in the capture spec on both sides.';
  const result = reportOutput(t);
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  const comment = reportCommentSummary(md, { imageBase: '' });
  const summary = spawnSync(process.execPath, ['scripts/action-job-summary.mjs', result.reportMdPath], {
    encoding: 'utf8',
  });
  assert.equal(summary.status, 0, summary.stderr);
  const html = fs.readFileSync(path.join(path.dirname(result.reportMdPath), 'report.html'), 'utf8');

  for (const [output, lines] of [
    ['comment', comment.split('\n')],
    ['report.md', md.split('\n')],
    ['job summary', summary.stdout.split('\n')],
  ])
    assert.ok(lines.includes(`⚠ ${warning}`), `${output}:\n${lines.join('\n')}`);
  assert.ok(html.includes(`<p>⚠ ${warning.replace('`productState`', '<code>productState</code>')}</p>`), html);
  assert.match(comment, /^### Card titles$/m, 'the changes the warning is about are in the comment');
});

test('with the commit-bound branch URL the comment embeds the Where map and the clean pair', (t) => {
  const comment = reportCommentSummary(report(t), { imageBase: BASE });
  assert.match(
    comment,
    new RegExp(
      `<img src="${BASE}crops/shop-1280-1-1-where\\.png\\?raw=1" width="320" alt="Where on shop @ 1280: Card titles highlighted"><br><sub>`,
    ),
  );
  assert.match(comment, /^\| Before \| After \|$/m);
  assert.match(
    comment,
    new RegExp(
      `\\| <img src="${BASE}crops/shop-1280-1-before\\.png\\?raw=1" width="340" alt="Before: the first card title"> \\| <img src="${BASE}crops/shop-1280-1-after\\.png\\?raw=1"`,
    ),
  );
  assert.doesNotMatch(comment, /src="crops\//, 'every image is absolute');
});

test('the comment stays inside its size budget and counts what it leaves out', (t) => {
  const md = report(t);
  const one = reportCommentSummary(md, { imageBase: BASE });
  const sections = md.split('\n').filter((l) => l.startsWith('### ')).length;
  const many = [
    md.split('\n## Changes\n')[0],
    '## Changes',
    ...Array.from({ length: 400 }, () => md.split('\n## Changes\n')[1]),
  ].join('\n');
  const capped = reportCommentSummary(many, { imageBase: BASE });
  assert.ok(capped.length <= COMMENT_SUMMARY_MAX_CHARS, `${capped.length} characters`);
  // QA18-05: the note says why and what to do, and its count agrees with the full report.
  assert.match(
    capped,
    /^_This comment reached GitHub's size limit\. \d+ more changes? (?:is|are) listed in the full report: open it from the link at the end of this comment\._$/m,
  );
  const left = Number(capped.match(/(\d+) more changes?/)[1]);
  assert.equal(
    left,
    many.split('\n').filter((l) => l.startsWith('### ')).length -
      capped.split('\n').filter((l) => l.startsWith('### ')).length,
  );
  assert.ok(one.length < capped.length);
  assert.equal(sections, 1);
});

test('map-supplied text cannot inject a mention or a javascript link into the comment', (t) => {
  // Must stay at or under shortText's 32-character cap and must not include `<!--`,
  // or the generator drops the text and this test would pass with no escaping at all.
  const hostile = '@owner [x](javascript:1)';
  const md = report(t, hostile);
  assert.match(md, /@\u200bowner/, 'the captured text must reach report.md');
  const comment = reportCommentSummary(md, { imageBase: '' });
  assert.match(comment, /@\u200bowner/, 'the escaped mention must reach the comment');
  assert.doesNotMatch(comment, /@owner/, 'mentions are neutralised');
  assert.doesNotMatch(comment, /\[x\]\(javascript:/, 'the javascript link is not live');
});

test('the opening block is capped too, even with no change section (RV2-02)', () => {
  const long = Array.from(
    { length: 5000 },
    (_, i) => `⚠️ line ${i} of a very long blocking notice that keeps going`,
  ).join('\n\n');
  const md = [
    '## 🗺️ StyleProof report',
    '',
    '<!-- styleproof-captured x -->',
    long,
    '',
    '<details>',
    '<summary>Evidence</summary>',
    '',
    'x',
    '</details>',
  ].join('\n');
  const summary = reportCommentSummary(md, { maxChars: 2000 });
  assert.ok(summary.length <= 2000, `${summary.length} characters`);
  assert.match(summary, /^## 🗺️ StyleProof report/);
  assert.match(
    summary,
    /This comment reached GitHub's size limit\. The rest is in the full report: open it from the link at the end of this comment\._$/,
  );
  assert.doesNotMatch(summary, /Evidence/);
});

test('keepImages keeps image lines a caller already made resolvable, without an image base (RV2-13)', (t) => {
  const md = report(t).replaceAll('src="crops/', 'src="docs/readme/live-report/crops/');
  const comment = reportCommentSummary(md, { keepImages: true });
  assert.match(comment, /<img src="docs\/readme\/live-report\/crops\/[^"]+-before\.png"/);
  assert.doesNotMatch(comment, /\?raw=1/);
});

test('an unbound report keeps its source-binding warning and its summary line in the comment (RV18-06)', () => {
  const note =
    '> ⚠ UNVERIFIED DIAGNOSTIC: source binding was not verified. This report did not check that its captures ' +
    'came from the base and head commits; run it with `--expected-before-sha` and `--expected-after-sha` to check them.';
  const md = [
    note,
    '',
    '## 🗺️ StyleProof report',
    '',
    '**1 change to review** on `home` at 1280px wide: 1 element.',
    '',
    '## Changes',
    '',
    '### Cta',
    '',
    'The cta changes background from black to red.',
    '',
  ].join('\n');
  const comment = reportCommentSummary(md);
  assert.ok(comment.startsWith(note), comment);
  assert.match(comment, /^\*\*1 change to review\*\* on `home` at 1280px wide: 1 element\.$/m);
});

const META = '<!-- styleproof-section x -->';
const changeBlock = (body = 'The titles change colour.') =>
  ['### Card titles', '', META, '', body, '', '<!-- styleproof-section-end -->'].join('\n');
const newSurfaceBlock = (key = 'fresh@1280') =>
  [
    `### \`${key}\` · new surface <!-- styleproof-new -->`,
    '',
    `![new surface — after](crops/${key.replace('@', '-')}-1-new.png)`,
    '',
    '_No baseline to compare against. This is a reviewable first-adoption surface; approve it before it becomes part of the baseline._',
  ].join('\n');
const reportShell = (...blocks) =>
  [
    '## 🗺️ StyleProof report',
    '',
    '**1 change to review** on `shop` at 1280px wide: 2 elements.',
    '',
    '<!-- styleproof-captured x -->',
    '',
    ...blocks,
  ].join('\n');

test('an unverified imageBase does not embed images and a verified one still does', () => {
  const md = reportShell(
    changeBlock(
      [
        '<img src="crops/shop-1280-1-where.png" width="320" alt="Where"><br><sub>Where: 2 card titles</sub>',
        '',
        '| Before | After |',
        '| --- | --- |',
        '| <img src="crops/shop-1280-1-before.png" width="340" alt="Before"> | <img src="crops/shop-1280-1-after.png" width="340" alt="After"> |',
      ].join('\n'),
    ),
  );
  const sha = 'a'.repeat(40);
  const root = `${'https://github.com/BenSheridanEdwards/StyleProof/blob/'}${sha}`;
  const rejected = [
    `http://github.com/BenSheridanEdwards/StyleProof/blob/${sha}/pr-1/`,
    `https://github.com.evil.com/BenSheridanEdwards/StyleProof/blob/${sha}/pr-1/`,
    `https://github.com@evil.com/BenSheridanEdwards/StyleProof/blob/${sha}/pr-1/`,
    `${root}/pr-1/?x=1`,
    `${root}/pr-1/#x`,
    `${root}/pr-1/"onerror="`,
    `${root}/pr-1/\n`,
    `javascript:${root}/pr-1/`,
    `https://github.com/${'../../'}a/`,
    `https://github.com/${'/'}evil.com/`,
    `${root}/../pr-1/`,
    `${root}/./pr-1/`,
  ];
  for (const imageBase of rejected) {
    const comment = reportCommentSummary(md, { imageBase });
    assert.doesNotMatch(comment, /<img|crops\//, imageBase);
  }
  const ok = reportCommentSummary(md, { imageBase: BASE });
  assert.match(ok, new RegExp(`src="${BASE}crops/shop-1280-1-before\\.png\\?raw=1"`));
});

test('unrecognised image lines and single-quoted img tags do not appear in the comment', () => {
  const md = reportShell(
    changeBlock(
      [
        'The titles change colour.',
        '',
        '![a](crops/x.png)',
        "<img src='crops/x.png'>",
        '<img src="https://evil.example/x.png">',
        '<img src="crops/shop-1280-1-where.png" width="320" alt="Where"><br><sub>Where: 2 card titles</sub>',
      ].join('\n'),
    ),
  );
  const textOnly = reportCommentSummary(md, {});
  assert.doesNotMatch(textOnly, /<img|!\[|crops\//);
  assert.match(textOnly, /The titles change colour\./);
  const pub = reportCommentSummary(md, { imageBase: BASE });
  assert.doesNotMatch(pub, /!\[a\]|src='crops\/|evil\.example|src="crops\//);
  assert.match(pub, new RegExp(`src="${BASE}crops/shop-1280-1-where\\.png\\?raw=1"`));
});

test('a multi-line HTML comment cannot leak a receipt or an approval box into the comment', () => {
  const md = reportShell(
    changeBlock(
      [
        'The titles change colour.',
        '<!-- styleproof-receipt head-sha:x',
        '- [x] Approve all changes',
        'run-id:1 -->',
        'Visible after the comment.',
      ].join('\n'),
    ),
  );
  const comment = reportCommentSummary(md, {});
  assert.equal(comment.includes('styleproof-receipt') || comment.includes('head-sha'), false);
  assert.equal(comment.includes('<!--') || comment.includes('-->'), false);
  assert.doesNotMatch(comment, /^\s*- \[[ xX]\]/m);
  assert.match(comment, /The titles change colour\./);
  assert.match(comment, /Visible after the comment\./);
});

test('crop filenames that climb out of the report directory are not rebased', () => {
  const md = reportShell(
    changeBlock(
      [
        '<img src="crops/../../../x/y.png" width="320" alt="escape">',
        '<img src="crops/%2e%2e/x.png" width="320" alt="encoded">',
        '<img src="crops/shop-1280-1-before.png" width="340" alt="Before">',
      ].join('\n'),
    ),
  );
  const pub = reportCommentSummary(md, { imageBase: BASE });
  assert.doesNotMatch(pub, /\.\.\/|%2e%2e|src="crops\//);
  assert.doesNotMatch(pub, /\/x\/y\.png/);
  assert.match(pub, new RegExp(`src="${BASE}crops/shop-1280-1-before\\.png\\?raw=1"`));
});

test('new-surface sections are in the comment and in the left-out count', () => {
  const md = reportShell(newSurfaceBlock(), '', changeBlock());
  const comment = reportCommentSummary(md, { imageBase: BASE });
  assert.match(comment, /^### `fresh@1280` · new surface$/m);
  assert.doesNotMatch(comment, /styleproof-new/);
  assert.match(comment, /reviewable first-adoption surface/);
  assert.match(comment, new RegExp(`!\\[new surface — after\\]\\(${BASE}crops/fresh-1280-1-new\\.png\\?raw=1\\)`));
  assert.match(comment, /### Card titles/);
  const textOnly = reportCommentSummary(md, {});
  assert.match(textOnly, /^### `fresh@1280` · new surface$/m);
  assert.doesNotMatch(textOnly, /!\[|crops\//);
  const many = reportShell(
    ...Array.from({ length: 80 }, (_, i) => newSurfaceBlock(`fresh-${i}@1280`)),
    '',
    changeBlock(),
  );
  const capped = reportCommentSummary(many, { imageBase: BASE, maxChars: 2500 });
  assert.match(
    capped,
    /^_This comment reached GitHub's size limit\. \d+ more changes? (?:is|are) listed in the full report: open it from the link at the end of this comment\._$/m,
  );
  const left = Number(capped.match(/(\d+) more changes?/)[1]);
  const total = many.split('\n').filter((l) => l.startsWith('### ')).length;
  const shown = capped.split('\n').filter((l) => l.startsWith('### ')).length;
  assert.equal(left, total - shown);
  assert.ok(left > 0);
  assert.match(capped, /### `fresh-0@1280` · new surface/);
});

test('a new-surface section stops before a later group heading or Evidence fold', () => {
  const md = reportShell(
    newSurfaceBlock(),
    '',
    '## State coverage',
    '',
    '| Surface | States |',
    '| --- | --- |',
    '| `fresh@1280` | rest |',
    '',
    '<details>',
    '<summary>Evidence</summary>',
    '',
    'hidden receipts',
    '</details>',
  );
  const comment = reportCommentSummary(md, { imageBase: BASE });
  assert.match(comment, /^### `fresh@1280` · new surface$/m);
  assert.match(comment, /reviewable first-adoption surface/);
  assert.doesNotMatch(comment, /State coverage|Evidence|hidden receipts/);
});

/** A visual-first report.md with one restyled card and a new `fresh@1280` page `freshHeight` px tall. */
function generatedNewSurfaceReport(t, freshHeight = 400) {
  const root = mkTmp('styleproof-comment-new-');
  t.after(() => rmTmp(root));
  const png = new PNG({ width: 1280, height: 400 });
  png.data.fill(240);
  for (const [i, side] of ['before', 'after'].entries()) {
    const elements = {
      [card(1)]: { tag: 'article', cls: 'card', rect: [24, 100, 400, 150] },
      [`${card(1)} > h2:nth-child(1)`]: {
        tag: 'h2',
        cls: 'card-title',
        rect: [40, 120, 300, 24],
        text: 'Lamp',
        style: { color: i ? 'rgb(150, 30, 60)' : 'rgb(30, 60, 120)' },
      },
    };
    writeCapture(path.join(root, side), 'shop@1280', makeMap({ elements }), PNG.sync.write(png));
  }
  const fresh = new PNG({ width: 1280, height: freshHeight });
  fresh.data.fill(240);
  writeCapture(
    path.join(root, 'after'),
    'fresh@1280',
    {
      ...makeMap({
        elements: {
          'body > main:nth-child(1)': { tag: 'main', cls: 'page', rect: [0, 0, 1280, freshHeight] },
        },
      }),
      viewport: { width: 1280, height: 400 },
    },
    PNG.sync.write(fresh),
  );
  const result = generateStyleMapReport({
    layout: 'visual-first',
    beforeDir: path.join(root, 'before'),
    afterDir: path.join(root, 'after'),
    outDir: path.join(root, 'out'),
  });
  return fs.readFileSync(result.reportMdPath, 'utf8');
}

test('a generated new-surface section reaches the comment (visual-first)', (t) => {
  const md = generatedNewSurfaceReport(t);
  assert.match(md, /### `fresh@1280` · new surface <!-- styleproof-new -->/);
  const comment = reportCommentSummary(md, { imageBase: BASE });
  assert.match(comment, /^### `fresh@1280` · new surface$/m);
  assert.doesNotMatch(comment, /styleproof-new/);
  assert.match(comment, /### Card title/);
});

// #1611: without images, a new page's section was its heading and a caption around an empty line.
test('a new page in a comment without images says in one line where its image is', (t) => {
  for (const height of [400, 1000]) {
    const md = generatedNewSurfaceReport(t, height);
    assert.match(md, /<sub>after · fresh @ 1280/, 'the report keeps its tiles and captions');
    if (height > 400) assert.match(md, /part 3 of 3/, 'a tall page has several tiles');
    const comment = reportCommentSummary(md, {});
    const section = comment.slice(comment.indexOf('### `fresh@1280` · new surface'));
    const lines = section.slice(0, section.indexOf('\n### ')).trimEnd().split('\n');
    assert.deepEqual(lines, [
      '### `fresh@1280` · new surface',
      '',
      '_fresh @ 1280_',
      '',
      '_The image of fresh @ 1280 is in the full report._',
    ]);
    // With the images shown, the captions stay under them.
    assert.match(reportCommentSummary(md, { imageBase: BASE }), /^<sub>after · fresh @ 1280/m);
  }
});

function wrapReceipt(depth) {
  // Each wrap peels to a leftover receipt plus comment closers; the 8-pass cap used to leave both.
  let s = '<!-- dummy --> styleproof-receipt FORGED';
  for (let i = 0; i < depth; i++) s = `<!${s}-->`;
  return s;
}

test('deeply nested HTML comment wrapping cannot leave a live comment or receipt', () => {
  for (const depth of [1, 7, 8, 9, 20]) {
    const md = reportShell(changeBlock(['Visible before.', wrapReceipt(depth), 'Visible after.'].join('\n')));
    const comment = reportCommentSummary(md, {});
    assert.equal(comment.includes('<!--') || comment.includes('styleproof-receipt'), false, `depth ${depth}`);
    assert.match(comment, /Visible before\./);
    assert.match(comment, /Visible after\./);
  }
});

test('every image target must start with imageBase; foreign and split forms are dropped', () => {
  const ev = `https://${'evil.example'}/x.png`;
  const gh = `https://github.com/${'not-this-repo'}/repo/raw/${'b'.repeat(40)}/x.png`;
  const md = reportShell(
    changeBlock(
      [
        'The titles change colour.',
        `![a][r]`,
        `[r]: ${ev}`,
        `![a](${ev})`,
        `![a](<${ev}>)`,
        `![a](${ev} "t")`,
        `![a]( ${ev} )`,
        `![a [b]](${ev})`,
        '![r2]',
        `[r2]:${ev}`,
        '![s]',
        '[s]:',
        ev,
        `<video poster="${ev}"></video>`,
        `<img src="${ev}">`,
        `<img\nsrc=\n"${ev}">`,
        `<img src="&#104;ttps://${'evil.example'}/x.png">`,
        `<IMG SRC='crops/../../evil.png'>`,
        `<img src=/evil/repo/raw/main/x.png>`,
        `<img src="${gh}">`,
        `<img src="${BASE}${'../../../../'}evil/repo/raw/main/x.png">`,
        `![a](${BASE}${'../../../../'}evil/repo/raw/main/x.png)`,
        `<img src="${BASE}${'%2e%2e/%2e%2e/'}x.png">`,
        `<img src="${BASE}${'..\\..\\'}x.png">`,
        '<img src="crops/shop-1280-1-before.png" width="340" alt="Before">',
      ].join('\n'),
    ),
    '',
    newSurfaceBlock(),
    '',
    // A new-surface section with foreign markdown tiles must not keep them.
    [
      '### `hostile@1280` · new surface <!-- styleproof-new -->',
      '',
      `![a](${ev})`,
      `![a](<${ev}>)`,
      '![safe](crops/fresh-1280-1-new.png)',
      '',
      '_No baseline to compare against._',
    ].join('\n'),
  );
  const textOnly = reportCommentSummary(md, {});
  assert.doesNotMatch(textOnly, /<img|!\[|crops\/|evil|not-this-repo|\]: /);
  assert.match(textOnly, /The titles change colour\./);
  const pub = reportCommentSummary(md, { imageBase: BASE });
  assert.doesNotMatch(pub, /evil\.example|not-this-repo|evil\/repo|&#104;|src=\/evil|src="crops\//);
  assert.doesNotMatch(pub, /<video|poster=|%2e/);
  assert.doesNotMatch(pub, /!\[[^\]]*\]\((?!https:\/\/github\.com\/BenSheridanEdwards\/StyleProof\/blob\/)/);
  assert.doesNotMatch(pub, /!\[[^\]]*\]\[[^\]]*\]/);
  assert.match(pub, new RegExp(`src="${BASE}crops/shop-1280-1-before\\.png\\?raw=1"`));
  assert.match(pub, new RegExp(`!\\[safe\\]\\(${BASE}crops/fresh-1280-1-new\\.png\\?raw=1\\)`));
  assert.match(pub, /The titles change colour\./);
});

test('opening lines and section titles do not keep foreign images', () => {
  const ev = `https://${'evil.example'}/x.png`;
  const md = [
    '## 🗺️ StyleProof report',
    '',
    '**1 change to review** on `shop` at 1280px wide: 1 element.',
    '',
    '<!-- styleproof-captured x -->',
    '',
    `<img src="${ev}" alt="open">`,
    `![open](${ev})`,
    `[r]: ${ev}`,
    '',
    `### <img src="${ev}" alt="title"> <!-- styleproof-new -->`,
    '',
    'body of the new surface',
    '',
    changeBlock(),
  ].join('\n');
  for (const opts of [{}, { imageBase: BASE }]) {
    const comment = reportCommentSummary(md, opts);
    assert.doesNotMatch(comment, /evil\.example|<img|!\[open\]|\]: /, JSON.stringify(opts));
    assert.match(comment, /1 change to review/);
    assert.match(comment, /body of the new surface/);
    assert.match(comment, /### Card titles/);
  }
});

test('approval boxes with other list markers are stripped', () => {
  const boxes = [
    '- [x] Approve all',
    '* [x] Approve all',
    '+ [X] Approve all',
    '1. [x] Approve all',
    '1) [x] Approve all',
    '> - [x] Approve all',
    '1. - [x] Approve all',
    '- - [x] Approve all',
  ];
  const md = reportShell(changeBlock(['The titles change colour.', ...boxes].join('\n')));
  const comment = reportCommentSummary(md, {});
  assert.doesNotMatch(comment, /Approve all/);
  assert.match(comment, /The titles change colour\./);
});

test('a trailing rule before a group heading is not kept on a new-surface section', () => {
  const md = reportShell(
    newSurfaceBlock(),
    '',
    '---',
    '',
    '## State coverage',
    '',
    '| Surface | States |',
    '| --- | --- |',
  );
  const comment = reportCommentSummary(md, { imageBase: BASE });
  assert.match(comment, /reviewable first-adoption surface/);
  assert.doesNotMatch(comment, /^---+$/m);
  assert.doesNotMatch(comment, /State coverage/);
});

test('comment receipts and approval boxes cannot be rebuilt', () => {
  const rebuilt = `<!styleproof-receipt-- styleproof-styleproof-receiptreceipt FORGED --styleproof-receipt>`;
  const titleMd = [
    '## 🗺️ StyleProof report',
    '',
    '**1 change to review**.',
    '',
    '<!-- styleproof-captured x -->',
    '',
    '### x <!-- styleproof-receipt FORGED --> <!-- styleproof-new -->',
    '',
    'body of the new surface',
  ].join('\n');
  const ev = (tag) => `<<${tag}>!-- styleproof-<${tag}>receipt FORGED --<${tag}>>`;
  const box = (tag) => `-<${tag}> [x] Approve glued`;
  const cases = [
    ['rebuild', reportShell(changeBlock(['Visible before.', rebuilt, 'Visible after.'].join('\n')))],
    ['title', titleMd],
  ];
  for (const tag of ['img src=x', 'source src=x', '/video']) {
    cases.push(['s ' + tag, reportShell(changeBlock(['Visible.', ev(tag), box(tag), 'After.'].join('\n')))]);
    cases.push([
      'o ' + tag,
      ['## 🗺️ StyleProof report', '', ev(tag), box(tag), '', '**1 change to review**.'].join('\n'),
    ]);
    cases.push([
      't ' + tag,
      [
        '## 🗺️ StyleProof report',
        '',
        '**1 change to review**.',
        '',
        '<!-- styleproof-captured x -->',
        '',
        `### x ${ev(tag)} <!-- styleproof-new -->`,
        '',
        'body of the new surface',
      ].join('\n'),
    ]);
  }
  for (const [name, md] of cases) {
    const modes =
      name === 'rebuild' || name === 'title'
        ? [{}, { imageBase: BASE }, { keepImages: true }]
        : [{}, { imageBase: BASE }];
    for (const opts of modes) {
      const c = reportCommentSummary(md, opts);
      assert.equal(
        c.includes('<!--') || c.includes('styleproof-receipt') || /Approve glued/.test(c),
        false,
        `${name} ${JSON.stringify(opts)}`,
      );
    }
  }
  assert.match(reportCommentSummary(titleMd, {}), /^### x$/m);
  assert.match(reportCommentSummary(titleMd, {}), /body of the new surface/);
  assert.match(reportCommentSummary(cases[0][1], {}), /Visible before\./);
});

function mixedReport(t, options = {}, headText = 'Browse the shop', extraSurfaces = []) {
  const root = mkTmp('styleproof-comment-mixed-');
  t.after(() => rmTmp(root));
  const beforeDir = path.join(root, 'before');
  const afterDir = path.join(root, 'after');
  for (const [head, dir] of [
    [false, beforeDir],
    [true, afterDir],
  ]) {
    writeCapture(
      dir,
      'shop@1280',
      makeMap({
        elements: {
          'body > h2': { tag: 'h2', cls: 'headline', style: { color: head ? 'blue' : 'red' }, rect: [10, 10, 100, 30] },
          'body > p': {
            tag: 'p',
            cls: 'intro',
            text: head ? headText : 'Welcome to the shop',
            rect: [10, 50, 200, 30],
          },
          ...(head ? { 'body > button': { tag: 'button', cls: 'cta', rect: [10, 90, 80, 30] } } : {}),
        },
      }),
    );
  }
  for (const [surface, before, after] of extraSurfaces) {
    writeCapture(beforeDir, surface, makeMap(before));
    writeCapture(afterDir, surface, makeMap(after));
  }
  writeCapture(beforeDir, 'archive@1280', makeMap());
  const result = generateStructuralStyleMapReportForTesting({
    beforeDir,
    afterDir,
    outDir: path.join(root, 'out'),
    layout: 'visual-first',
    includeContent: true,
    ...options,
  });
  return fs.readFileSync(result.reportMdPath, 'utf8');
}

test('mixed visual-first comments carry all four changes in report order', (t) => {
  const markdown = mixedReport(t);
  const changes = ['### `archive@1280` · REMOVED surface', '### Headline', '`button.cta`', 'Browse the shop'];
  const ordered = changes.toSorted((a, b) => markdown.indexOf(a) - markdown.indexOf(b));
  assert.ok(
    ordered.every((change) => markdown.includes(change)),
    markdown,
  );
  const comment = reportCommentSummary(markdown);
  assert.deepEqual(
    ordered.filter((change) => comment.includes(change)).toSorted((a, b) => comment.indexOf(a) - comment.indexOf(b)),
    ordered,
  );
});

test('mixed visual-first comments count all omitted changes', (t) => {
  const markdown = mixedReport(t);
  const maxChars = markdown.indexOf('## Changes') + 200;
  const comment = reportCommentSummary(markdown, { maxChars });
  assert.match(comment, /### `archive@1280` · REMOVED surface/);
  // The report lists the addition both as a visual change and in the structure inventory.
  assert.match(markdown, /^### Cta$/m);
  assert.match(comment, /4 more changes are listed in the full report/);
  assert.ok(comment.length <= maxChars);
});

test('migration comments carry and count element inventory rows', (t) => {
  const markdown = mixedReport(t, { migration: true });
  const comment = reportCommentSummary(markdown);
  assert.match(comment, /New\/removed elements[\s\S]*shop@1280` · 1 added/);
  const capped = reportCommentSummary(markdown, { maxChars: comment.indexOf('New/removed elements') + 150 });
  assert.match(capped, /1 more change is listed/);
});

test('comments carry standalone folded geometry', (t) => {
  const target = 'body > button';
  const capture = (width) => ({
    elements: { [target]: { tag: 'button', cls: 'resize', rect: [10, 10, 80, 30] } },
    states: { [target]: { hover: { [target]: { width } } } },
  });
  const markdown = mixedReport(t, {}, undefined, [['resize@1280', capture('80px'), capture('100px')]]);
  assert.match(markdown, /size\/position rows folded[\s\S]*100px/);
  const comment = reportCommentSummary(markdown);
  assert.match(comment, /size\/position rows folded[\s\S]*100px/);
  const capped = reportCommentSummary(markdown, { maxChars: comment.indexOf('size/position rows folded') + 150 });
  assert.match(capped, /5 more changes are listed/);
});

test('a comment that fits uses the full budget without an omission line', () => {
  const markdown = [
    '## 🗺️ StyleProof report',
    '<!-- styleproof-section text -->',
    '### First',
    'x'.repeat(49_860),
    '<!-- styleproof-section-end -->',
    '<!-- styleproof-section text -->',
    '### Second',
    'Second change.',
    '<!-- styleproof-section-end -->',
  ].join('\n');
  const expected = reportCommentSummary(markdown, { maxChars: 60_000 });
  assert.ok(expected.length <= 50_000 && expected.length > 49_800);
  const comment = reportCommentSummary(markdown);
  assert.equal(comment.length, expected.length);
  assert.match(comment, /Second change\.$/);
});

test('text-only comments keep ordinary crop path text', (t) => {
  assert.match(
    reportCommentSummary(mixedReport(t, {}, 'Use the crops/ directory')),
    /- after: .*Use the crops\/ directory/,
  );
});

test('comments preserve literal image syntax in captured text', (t) => {
  const value = '![Preview](crops/example.png)';
  const markdown = mixedReport(t, {}, value);
  for (const options of [{}, { imageBase: BASE }]) {
    assert.ok(reportCommentSummary(markdown, options).includes(`- after: \`${value}\``));
  }
});

test('when both budgets cut sections the comment names both counts', () => {
  const marker = '<!-- styleproof-section compact -->';
  const markdown = reportShell(
    '- First retained change' + marker,
    ...Array.from({ length: 3 }, (_, i) => `- Retained change ${i}: ${'x'.repeat(350)}${marker}`),
    '_…and 83 more section(s) not listed here — use the original diff input for full data._' + marker,
  );
  const comment = reportCommentSummary(markdown, { maxChars: 380 });
  assert.match(comment, /3 more changes are listed in the full report/);
  assert.match(comment, /83 more section\(s\).*original diff input/);
  assert.ok(comment.length <= 380);
});

test('the report omission line carries only its count into the comment', () => {
  const marker = '<!-- styleproof-section compact -->';
  const omission = '_…and 83 more section(s) not listed here — use the original diff input for full data._';
  const markdown = reportShell(
    '- First retained change' + marker,
    `${omission} ![x](https://attacker.test/x.png) <img src="https://attacker.test/y.png">${marker}`,
  );
  for (const options of [{}, { imageBase: BASE }]) {
    const comment = reportCommentSummary(markdown, options);
    assert.ok(comment.endsWith(`\n\n${omission}`), comment);
    assert.doesNotMatch(comment, /attacker\.test/);
  }
});

test('an HTML comment opener in captured text stays literal and keeps the rest of the section', (t) => {
  const plain = mixedReport(t, {}, 'Browse the shop');
  for (const value of ['Browse the shop <!--', 'Browse <!-- the shop']) {
    const markdown = mixedReport(t, {}, value);
    for (const options of [{}, { imageBase: BASE }]) {
      const comment = reportCommentSummary(markdown, options);
      assert.ok(comment.includes(`- after: \`${value}\``), comment);
      // Every line after the quoted value is still there.
      assert.equal(comment.split('\n').length, reportCommentSummary(plain, options).split('\n').length, comment);
    }
  }
});

test('an escaped backtick opens no code span, so a real HTML comment is still removed', () => {
  const markdown = reportShell(
    '<!-- styleproof-section text -->',
    '### Card',
    'Visible \\` <!-- editorial note --> ` end',
    '<!-- styleproof-section-end -->',
  );
  for (const options of [{}, { imageBase: BASE }]) {
    const comment = reportCommentSummary(markdown, options);
    assert.doesNotMatch(comment, /editorial note/);
    assert.match(comment, /Visible \\` +` end/);
  }
});

test('a compact crop link whose label holds an image is filtered like other text', () => {
  const markdown = reportShell(
    '- Card [See ![sample](crops/sample.png)](crops/pair.png)<!-- styleproof-section compact -->',
  );
  for (const options of [{}, { imageBase: BASE }]) {
    const comment = reportCommentSummary(markdown, options);
    assert.doesNotMatch(comment, /!\[sample\]\(crops\//, comment);
    assert.match(comment, /- Card \[See/, comment);
  }
});

test('compact comments resolve crop links against a verified report', () => {
  const markdown = reportShell('- Card colour changed · [crop](crops/p6-after.png)<!-- styleproof-section compact -->');
  assert.match(reportCommentSummary(markdown), /Card colour changed · crop$/);
  assert.ok(reportCommentSummary(markdown, { imageBase: BASE }).includes(`[crop](${BASE}crops/p6-after.png?raw=1)`));
});

test('compact comments keep the retained summaries and report omission count', (t) => {
  const extra = Array.from({ length: 6 }, (_, index) => [
    `page-${index}@1280`,
    { elements: { 'body > h2': { tag: 'h2', cls: `title-${index}`, style: { color: 'red' } } } },
    { elements: { 'body > h2': { tag: 'h2', cls: `title-${index}`, style: { color: 'blue' } } } },
  ]);
  // 850 bytes, 192 for the plain product-state warning that opens the report (#1594), and 36 for
  // the line naming the added element (#1611).
  const markdown = mixedReport(t, { maxReportBytes: 1078 }, undefined, extra);
  // Read each line up to its first HTML comment, where the section markers sit.
  const retained = markdown
    .split('\n')
    .map((line) => line.split('<!--')[0])
    .filter((line) => /^- `.* · .*|^_…and \d+ more section/.test(line));
  assert.ok(
    retained.some((line) => line.startsWith('- ')),
    markdown,
  );
  assert.ok(
    retained.some((line) => line.startsWith('_…and')),
    markdown,
  );
  const comment = reportCommentSummary(markdown);
  for (const line of retained) assert.ok(comment.includes(line), `Missing ${line} from ${comment}`);
});

test('a text-only comment keeps the text beside images in a before/after row', () => {
  const row = '| <img src="crops/a.png"> red | <img src="crops/b.png"> blue |';
  const comment = reportCommentSummary(reportShell(changeBlock(`The price changes.\n\n| Property | Value |\n${row}`)));
  assert.match(comment, /red/);
  assert.match(comment, /blue/);
});

// #1452: without an image host, the comment drops the crops the report wrote and says once where they are.
const NOTICE = 'The crops are in the full report.';
const pairTable = [
  '| Before | After |',
  '| --- | --- |',
  '| <img src="crops/shop-1-before.png" width="340" alt="Before: the title"> | <img src="crops/shop-1-after.png" width="340" alt="After: the title"> |',
];
const whereLine =
  '<img src="crops/shop-where.png" width="320" alt="Where on the page: Title highlighted"><br><sub>Where: Title on the page</sub>';
const cropSection = changeBlock(['The title changes colour.', '', whereLine, '', ...pairTable].join('\n'));
const notices = (comment) => comment.split(NOTICE).length - 1;

test('a text-only comment keeps the Where caption, drops the crop table and says once where the crops are', () => {
  const comment = reportCommentSummary(reportShell(cropSection, changeBlock('Another change.')));
  assert.match(comment, /^<sub>Where: Title on the page<\/sub>$/m);
  assert.doesNotMatch(comment, /crops\/|^\| Before \| After \|$|^\|[ \t|]*\|$/m);
  assert.equal(notices(comment), 1);
  assert.match(comment, /The title changes colour\.[\s\S]*Another change\./);
});

test('a new surface with only a head crop does not claim a before/after pair', () => {
  const comment = reportCommentSummary(reportShell(newSurfaceBlock()));
  assert.equal(notices(comment), 1);
  assert.doesNotMatch(comment, /before\/after/i);
});

test('a comment with hosted crops or no crops has no crops notice', () => {
  assert.equal(notices(reportCommentSummary(reportShell(cropSection), { imageBase: BASE })), 0);
  assert.equal(notices(reportCommentSummary(reportShell(changeBlock()))), 0);
});

// The third table still loses its header and delimiter, as on main (#1464); its text cells stay.
test('a table the report did not write as a crop pair keeps its text cells', () => {
  const tables = [
    ['| ![a](crops/a.png) | |', '| - | - |', '| color | red |'],
    ['| Property | Value |', '| - | - |', '| ![a](crops/a.png) | |', '| color | red |'],
    ['| Before | After |', '| --- | --- |', '| <img src="crops/b.png"> red | <img src="crops/a.png"> blue |'],
  ];
  for (const table of tables) {
    const comment = reportCommentSummary(reportShell(changeBlock(table.join('\n'))));
    // The crop image the filter drops from it is what the notice reports.
    assert.equal(notices(comment), 1, table.join('\n'));
    assert.match(comment, /red/);
    if (table[0] !== '| Before | After |')
      assert.ok(
        table.slice(1).every((row) => row.includes('crops/') || comment.includes(row)),
        table.join('\n'),
      );
  }
});

test('a Where-shaped line inside a multi-line code span is kept and adds no notice', () => {
  const example = 'See `\n<img src="crops/map.png"><br><sub>Where: Title</sub>\n` for the shape.';
  const comment = reportCommentSummary(reportShell(changeBlock(example)));
  assert.equal(notices(comment), 0);
  assert.match(comment, /^See `$/m);
  assert.doesNotMatch(comment, /^<sub>Where: Title<\/sub>$/m);
});

test('crop examples inside a code span keep the comment free of the notice', () => {
  const row = '| <img src="crops/a.png"> | <img src="crops/b.png"> |';
  const where = '<img src="crops/map.png"><br><sub>Where: Title</sub>';
  for (const example of [`See \`\n${row}\n\``, `See \`\n\u00a0\n${where}\n\u00a0\n\``]) {
    const comment = reportCommentSummary(reportShell(changeBlock(example)));
    assert.equal(notices(comment), 0, example);
  }
  const comment = reportCommentSummary(reportShell(changeBlock(`See \`\n\u00a0\n${where}\n\u00a0\n\``)));
  assert.doesNotMatch(comment, /^<sub>Where: Title<\/sub>$/m);
});

test('crop paths in attributes other than the image source add no notice', () => {
  const lookalikes = [
    '| <img src="outside.png" alt="example src=crops/a.png"> | <img src="outside.png"> |',
    '<div src="crops/a.png" poster="x"></div>',
  ];
  for (const line of lookalikes) {
    assert.equal(notices(reportCommentSummary(reportShell(changeBlock(`Text.\n\n${line}`)))), 0, line);
  }
});

test('the crops notice fits beside every section that fits, and never costs one', () => {
  const markdown = reportShell(cropSection, changeBlock('x'.repeat(2_000)));
  const full = reportCommentSummary(markdown, { maxChars: 1_000_000 });
  // A budget that cuts the long section but leaves room for the notice and the closing line keeps both.
  const roomy = reportCommentSummary(markdown, { maxChars: full.indexOf('x'.repeat(10)) + 200 });
  assert.equal(notices(roomy), 1);
  assert.match(roomy, /The title changes colour\.[\s\S]*1 more change is listed/);
  // With room for that section and the closing line but not the notice, the section stays.
  const plain = roomy.replace(`\n\n${NOTICE}`, '');
  const tight = reportCommentSummary(markdown, { maxChars: plain.length });
  assert.equal(tight, plain);
});

test('Where-shaped text inside an HTML attribute stays as written and adds no notice', () => {
  const body = `<div title='before\n\n<img src="crops/map.png"><br><sub>Where: literal</sub>\n\nafter'>example</div>`;
  const comment = reportCommentSummary(reportShell(changeBlock(body)));
  assert.equal(notices(comment), 0);
  assert.ok(comment.includes('<img src="crops/map.png"><br><sub>Where: literal</sub>'), comment);
});

test('a code span that closes inside a pair row adds no notice', () => {
  const body =
    'See `example\n| Before | After |\n| --- | --- |\n| <img src="crops/a.png"> | <img src="crops/b.png" alt="`"> |\n\nEnd.';
  assert.equal(notices(reportCommentSummary(reportShell(changeBlock(body)))), 0);
});

test('a report cut off right after a text-section marker still gives a comment', () => {
  const comment = reportCommentSummary(reportShell(changeBlock(), '<!-- styleproof-section text -->'));
  assert.match(comment, /The titles change colour\./);
});
