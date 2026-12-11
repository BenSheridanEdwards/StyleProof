import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { ruleReachKey } from '../dist/reach-ledger.js';
import { reachSummaryLine } from '../dist/report/reach.js';
import { generateStyleMapReport as generateStyleMapReportWithoutLayoutDefault } from '../dist/report.js';
import { withLegacyReportLayout } from './with-legacy-report-layout.mjs';
import { stampCertifyingFixture } from './certifying-fixture.mjs';
import { fixtureCommitSha, makeMap, rmTmp, solidPng, tmpDirs, writeCapture } from './helpers.mjs';

const generateStyleMapReport = withLegacyReportLayout(generateStyleMapReportWithoutLayoutDefault);

const rule = (key, hash, extra = {}) => ({ key, hash, sheet: 0, ...extra });
const map = (...rules) => ({
  ...makeMap({ elements: { body: { tag: 'body', style: { color: 'rgb(0, 0, 0)' } } } }),
  reach: { version: 2, scope: 'compared', sheets: ['/app.css'], rules },
});
const withoutReach = (capture) => {
  const plain = { ...capture };
  delete plain.reach;
  return plain;
};

function fixture(t, base = [map()], head = [map()]) {
  const dirs = tmpDirs();
  t.after(() => rmTmp(dirs.root));
  for (const [dir, captures] of [
    [dirs.beforeDir, base],
    [dirs.afterDir, head],
  ]) {
    fs.mkdirSync(dir, { recursive: true });
    for (const [index, capture] of captures.entries()) {
      writeCapture(dir, `surface-${index}@1280`, capture, null);
    }
  }
  return dirs;
}

function report(dirs, options = {}) {
  const result = generateStyleMapReport({ ...dirs, ...options });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  const jsonText = fs.readFileSync(result.reportJsonPath, 'utf8');
  const html = fs.readFileSync(path.join(path.dirname(result.reportMdPath), 'report.html'), 'utf8');
  return { result, md, jsonText, json: JSON.parse(jsonText), html };
}

const strip =
  "**Reach incomplete** — 2 changed CSS rule(s) never matched. Fix: add a surface or state that matches each rule under **Changed but never matched**. Not checked: changed stylesheets no capture served (for example a lazy route's or code-split chunk's CSS).";

const intro =
  '_Changed CSS rules no captured state matched, so the diff above cannot show them. Add a surface or state that matches each one. Source is the served stylesheet; the ledger does not record source maps yet. Reach findings do not change the verdict._';
const table = ['| Rule | Change | Gated by | Source | Why |', '| --- | --- | --- | --- | --- |'];
const darkRule = '@media (prefers-color-scheme: dark) > .panel';

test('large reach detail leaves the global chrome block its display budget first', (t) => {
  const rules = Array.from({ length: 300 }, (_, i) => rule(`.unopened-${i}`, 'base'));
  const elements = {
    'html > body > nav': { tag: 'nav', cls: '', style: { color: 'black' } },
    'html > body > nav > a': { tag: 'a', cls: 'link', style: { color: 'black' } },
  };
  const base = { ...map(...rules), elements };
  const head = {
    ...map(...rules.map((entry) => ({ ...entry, hash: 'head' }))),
    elements: {
      ...elements,
      'html > body > nav > a:nth-child(2)': { tag: 'a', cls: 'link', style: { color: 'black' } },
    },
  };
  const dirs = fixture(t, [base, base], [head, head]);
  for (const dir of [dirs.beforeDir, dirs.afterDir])
    for (const index of [0, 1]) fs.writeFileSync(path.join(dir, `surface-${index}@1280.png`), solidPng(1280, 400));
  const wide = report(dirs, { includeContent: true });
  assert.match(wide.md, /## 1 element added or removed on every page/);
  assert.ok(
    wide.md.indexOf('## 1 element added or removed on every page') < wide.md.indexOf('## Changed but never matched'),
  );
  const bounded = report(dirs, { maxMarkdownBytes: 5000, includeContent: true });
  assert.match(bounded.md, /## 1 element added or removed on every page/);
  assert.equal(bounded.json.reach.rules.length, 300);
});

test('unrendered changed CSS rules are listed with their condition and source without changing the verdict', (t) => {
  const side = (hash) => map(rule('.panel--fault', hash), rule(darkRule, hash), rule('.ok', hash, { used: true }));
  const base = side('h1');
  const head = side('h2');
  const reached = report(fixture(t, [base], [head]));
  const plain = report(fixture(t, [withoutReach(base)], [withoutReach(head)]));
  const section = [
    '## Changed but never matched',
    '',
    intro,
    '',
    ...table,
    '| `.panel--fault` | changed | — | `/app.css` | its selector never matched |',
    '| `@media (prefers-color-scheme: dark) > .panel` | changed | `@media (prefers-color-scheme: dark)` | `/app.css` | never matched while @\u200bmedia (prefers-color-scheme: dark) applied |',
  ].join('\n');
  assert.ok(reached.md.includes(strip), 'the headline area identifies both unrendered changes');
  assert.ok(reached.md.includes(section), 'each rule gets its own reviewable table row');
  assert.doesNotMatch(reached.md, /\| `\.ok` \|/);
  assert.deepEqual(reached.json.reach.counts, { reached: 1, 'never-rendered': 2, unmeasured: 0, 'blind-channel': 0 });
  assert.equal(reached.json.reach.complete, false);
  assert.equal(reached.json.reach.ledger, 'complete');
  assert.equal(reached.json.reach.level, 'warn');
  assert.equal(reached.json.reach.blocking, 0);
  assert.equal(reached.json.reach.rules.length, 3, 'JSON retains reached rules too');
  assert.deepEqual(reached.result.reach, reached.json.reach, 'public API and artifact share the assessment');
  assert.deepEqual(reached.result.comparison, plain.result.comparison);
  assert.deepEqual(reached.result.reportConsistency, plain.result.reportConsistency);
  assert.ok(plain.md.startsWith(reached.md.split('\n\n**Reach incomplete**')[0]), 'headline stays unchanged');
  assert.match(reached.html, /<h2[^>]*>Changed but never matched<\/h2>/);
  assert.match(reached.html, /<td><code>\.panel--fault<\/code><\/td>/);
});

test('gate holds never-rendered changes without claiming a clean computed-style result', (t) => {
  const side = (hash) => map(rule('.panel--fault', hash), rule(darkRule, hash));
  const output = report(fixture(t, [side('h1')], [side('h2')]), { changeReach: 'gate' });
  assert.match(output.md, /✗ \*\*Reach gate\*\* — 2 changed CSS rule\(s\) or reach evidence gap\(s\)/);
  assert.doesNotMatch(output.md, /✓ No reviewable/);
  assert.match(output.md, /these findings hold the verdict: certify mode fails; review-gate mode needs approval/);
  assert.ok(output.md.includes("The findings above are held by `changeReach: 'gate'`; the unchecked items are not."));
  assert.equal(output.json.reach.level, 'gate');
  assert.equal(output.json.reach.blocking, 2);
  assert.deepEqual(output.result.reach, output.json.reach);
});

test('outside-only changes stay unmeasured in reports and block only the opt-in gate', (t) => {
  const side = (hash) => map(rule('.ignored', hash, { outside: true }));
  for (const [base, head, change] of [
    [map(), side('h2'), 'added'],
    [side('h1'), side('h2'), 'changed'],
    [side('h1'), map(), 'removed'],
  ]) {
    const dirs = fixture(t, [base], [head]);
    for (const changeReach of ['warn', 'gate']) {
      const output = report(dirs, { changeReach });
      assert.deepEqual(output.json.reach.counts, {
        reached: 0,
        'never-rendered': 0,
        unmeasured: 1,
        'blind-channel': 0,
      });
      assert.equal(output.json.reach.complete, false);
      assert.equal(output.json.reach.blocking, changeReach === 'gate' ? 1 : 0);
      assert.deepEqual(output.result.reach, output.json.reach);
      assert.match(output.md, /1 changed CSS rule\(s\) unmeasured/);
      assert.match(output.md, /\*\*Changed but unmeasured\*\*/);
      assert.ok(
        output.md.includes(
          `| \`.ignored\` | ${change} | — | \`/app.css\` | matched only elements StyleProof does not compare`,
        ),
      );
      assert.match(output.html, /<td><code>\.ignored<\/code><\/td>/);
      assert.doesNotMatch(output.md, /every changed served CSS rule|Reach complete/);
      if (changeReach === 'gate') {
        assert.match(output.md, /✗ \*\*Reach gate\*\*/);
        assert.doesNotMatch(output.md, /✓ No reviewable/);
      } else {
        assert.match(output.md, /✓ No reviewable/);
        assert.doesNotMatch(output.md, /Held by|Reach gate/);
      }
    }
  }
});

test('unscoped ledgers retain side-specific gaps and cannot certify legacy matches', (t) => {
  const legacy = map(rule('.ignored', 'h1', { used: true }));
  delete legacy.reach.scope;
  const scoped = map(rule('.ignored', 'h2', { outside: true }));
  for (const [base, head, sides] of [
    [legacy, scoped, ['base']],
    [scoped, legacy, ['head']],
    [legacy, legacy, ['base', 'head']],
  ]) {
    const output = report(fixture(t, [base], [head]), { changeReach: 'gate' });
    assert.equal(output.json.reach.ledger, 'missing');
    assert.equal(output.json.reach.rules, undefined);
    assert.equal(output.json.reach.blocking, sides.length);
    assert.deepEqual(
      output.json.reach.gaps.filter((gap) => gap.kind === 'ledger').map((gap) => gap.side),
      sides,
    );
    for (const side of sides) assert.ok(output.md.includes(`missing ${side} ledger`));
    assert.ok(output.md.includes('recapture with `captureReach`'));
    assert.doesNotMatch(output.md, /every changed served CSS rule|Reach complete|✓ No reviewable/);
  }
});

test('gate holds missing ledgers even when neither side records reach evidence', (t) => {
  const plain = withoutReach(map());
  const output = report(fixture(t, [plain], [plain]), { changeReach: 'gate' });
  assert.equal(output.json.reach?.blocking, 2);
  assert.equal(output.json.reach.level, 'gate');
  assert.equal(output.json.reach.ledger, 'missing');
  assert.deepEqual(
    output.json.reach.gaps.filter((gap) => gap.kind === 'ledger').map((gap) => gap.side),
    ['base', 'head'],
  );
  assert.match(output.md, /missing base ledger/);
  assert.match(output.md, /missing head ledger/);
  assert.ok(output.md.includes('recapture with `captureReach`'));
  assert.doesNotMatch(output.md, /✓ No reviewable/);
});

test('gate keeps unbuilt joins advisory when all changed served rules matched captured elements', (t) => {
  const side = (hash) => map(rule('.ok', hash, { used: true }));
  const output = report(fixture(t, [side('h1')], [side('h2')]), { changeReach: 'gate' });
  assert.equal(output.json.reach.blocking, 0);
  assert.equal(output.json.reach.level, 'gate');
  assert.match(output.md, /✓ No reviewable/);
  assert.match(output.md, /\*\*Reach incomplete\*\*/);
  assert.doesNotMatch(output.md, /Reach gate|Held by|Reach complete/);
  assert.ok(output.json.reach.gaps.some((gap) => gap.join === 'J2' && gap.kind === 'execution'));
  assert.ok(output.json.reach.gaps.filter((gap) => gap.join === 'J1').every((gap) => gap.kind === 'not-built'));
});

test('gate holds blind-channel changes and incomplete ledger evidence', (t) => {
  const side = (hash) => map(rule('@keyframes pulse', hash), rule('.badge', 'b', { used: true, refs: ['pulse'] }));
  const head = side('k2');
  head.reach.unreadable = 2;
  const output = report(fixture(t, [side('k1')], [head]), { changeReach: 'gate' });
  assert.equal(output.json.reach.blocking, 2);
  assert.equal(output.json.reach.counts, undefined);
  assert.equal(output.json.reach.rules.filter((r) => r.status === 'blind-channel').length, 1);
  assert.equal(output.json.reach.gaps.filter((gap) => gap.kind === 'ledger').length, 1);
  assert.match(output.md, /changed in a channel computed styles cannot hold/);
  assert.match(output.md, /2 unreadable stylesheet\(s\) on head/);
  assert.doesNotMatch(output.md, /✓ No reviewable/);
});

test('directory reach assessment agrees with the report and does not depend on capture or rule order', async (t) => {
  const { assessReachDirs, assessReachMaps, publishedReach } = await import('../dist/report/reach.js');
  const base = [map(rule('.zeta', 'h1'), rule('.alpha', 'h1')), withoutReach(map())];
  const head = [map(rule('.zeta', 'h2'), rule('.alpha', 'h2')), map()];
  const dirs = fixture(t, base, head);
  const output = report(dirs, { changeReach: 'gate' });
  assert.deepEqual(publishedReach(assessReachDirs(dirs.beforeDir, dirs.afterDir, 'gate')), output.json.reach);
  const reversed = (maps) =>
    [...maps]
      .reverse()
      .map((capture) =>
        capture.reach
          ? { ...capture, reach: { ...capture.reach, rules: [...capture.reach.rules].reverse() } }
          : capture,
      );
  assert.deepEqual(
    publishedReach(
      assessReachMaps(
        reversed(base),
        reversed(head),
        'gate',
        undefined,
        base.map((capture, index) => ({ base: capture, head: head[index] })),
      ),
    ),
    output.json.reach,
  );
  assert.equal(output.json.reach.blocking, 1, 'the missing base ledger holds even when changed rules cannot be listed');
});

test('fully reached CSS still discloses missing script evidence and unbuilt joins', (t) => {
  const output = report(fixture(t, [map(rule('.ok', 'h1', { used: true }))], [map(rule('.ok', 'h2', { used: true }))]));
  assert.doesNotMatch(output.md, /## Changed but never matched|Reach evidence gaps|Reach complete|\d+%/);
  assert.match(
    output.md,
    /\*\*Reach incomplete\*\* — 1 changed CSS rule\(s\) in served stylesheets matched a captured element\./,
  );
  assert.equal(output.json.reach.complete, false);
  assert.deepEqual(output.json.reach.counts, { reached: 1, 'never-rendered': 0, unmeasured: 0, 'blind-channel': 0 });
  assert.deepEqual(
    output.json.reach.gaps.filter((gap) => gap.kind === 'not-built').map((gap) => gap.join),
    ['J1'],
  );
  assert.ok(output.json.reach.gaps.filter((gap) => gap.join === 'J2').every((gap) => gap.kind === 'execution'));
  assert.match(output.md, /Script change reach \(J2\)/);
  assert.match(output.md, /missing base scriptReach/);
});

test('an empty changed-rule list cannot claim reach is complete', (t) => {
  const output = report(fixture(t));
  assert.match(output.md, /no changed CSS rule in any served stylesheet/);
  assert.doesNotMatch(output.md, /Reach complete|## Changed but never matched/);
  assert.equal(output.json.reach.complete, false);
  assert.deepEqual(output.json.reach.rules, []);
});

test('captures without any reach ledger preserve all report bytes and omit the public reach field', (t) => {
  const clean = makeMap({ elements: { body: { tag: 'body', style: { color: 'rgb(0, 0, 0)' } } } });
  const original = report(fixture(t, [clean], [clean]));
  const removed = report(fixture(t, [withoutReach(map())], [withoutReach(map())]));
  assert.equal(removed.md, original.md);
  assert.equal(removed.jsonText, original.jsonText);
  assert.equal(removed.html, original.html);
  assert.equal(Object.hasOwn(removed.json, 'reach'), false);
  assert.equal(Object.hasOwn(removed.result, 'reach'), false);
  assert.doesNotMatch(removed.md, /Reach/);
});

test('missing and pre-version-2 ledgers name the affected side and the recapture remedy', (t) => {
  const old = map(rule('.fault', 'h1'));
  delete old.reach.version;
  const output = report(fixture(t, [withoutReach(map()), old], [map(rule('.fault', 'h2')), map()]));
  assert.ok(
    output.md.includes(
      '- base: missing base ledger on 2 capture(s); changed rules cannot be listed — recapture with `captureReach`',
    ),
  );
  assert.match(output.md, /\*\*Reach incomplete\*\* — base: missing base ledger on 2 capture\(s\)/);
  assert.match(output.md, /Reach evidence gaps/);
  assert.equal(output.json.reach.ledger, 'missing');
  assert.equal(output.json.reach.rules, undefined);
  assert.equal(output.json.reach.complete, false);
  assert.deepEqual(output.json.reach.gaps[0], {
    join: 'J1',
    status: 'unknown',
    side: 'base',
    kind: 'ledger',
    reason: 'missing base ledger on 2 capture(s); changed rules cannot be listed',
    remedy: 'recapture with `captureReach`',
  });
});

test('missing captures produce an explicit reach gap and an empty head still refuses a report', async (t) => {
  const { assessReach, publishedReach } = await import('../dist/report/reach.js');
  const { createMapLoader } = await import('../dist/report/shared.js');
  for (const side of ['base', 'head']) {
    const dirs = fixture(t, side === 'base' ? [] : [map()], side === 'head' ? [] : [map()]);
    const reach = assessReach({ ...dirs, load: createMapLoader() });
    assert.equal(reach.ledger, 'missing');
    assert.equal(reach.complete, false);
    assert.deepEqual(reach.gaps[0], {
      join: 'J1',
      status: 'unknown',
      side,
      kind: 'ledger',
      reason: `no ${side} captures; changed rules cannot be listed`,
      remedy: 'capture both sides with `captureReach`',
    });
    if (side === 'head') {
      assert.throws(() => report(dirs), /head map missing: the head capture produced zero surfaces/);
      assert.equal(fs.existsSync(path.join(dirs.outDir, 'report.md')), false);
    } else {
      const output = report(dirs);
      assert.ok(
        output.md.includes(
          '- base: no base captures; changed rules cannot be listed — capture both sides with `captureReach`',
        ),
      );
      assert.deepEqual(output.json.reach, publishedReach(reach));
    }
  }
});

test('an unreadable stylesheet ledger keeps known rules and names the unknown head evidence', (t) => {
  const head = map(rule('.fault', 'h2'));
  head.reach.unreadable = 2;
  const output = report(fixture(t, [map(rule('.fault', 'h1'))], [head]));
  assert.match(output.md, /head: 2 unreadable stylesheet\(s\) on head; changed rules there cannot be listed/);
  assert.match(output.md, /make the stylesheets readable \(same-origin or CORS\) and recapture/);
  assert.ok(output.md.includes('| `.fault` | changed |'));
  assert.equal(output.json.reach.ledger, 'partial');
  assert.equal(output.json.reach.unreadableSheets, 2);
  assert.equal(output.json.reach.complete, false);
  assert.equal(output.json.reach.gaps[0].side, 'head');
});

test('rendered references to changed animation bodies appear in the blind-channel table', (t) => {
  const side = (hash) => map(rule('@keyframes pulse', hash), rule('.badge', 'b', { used: true, refs: ['pulse'] }));
  const output = report(fixture(t, [side('k1')], [side('k2')]));
  assert.ok(
    output.md.includes(
      '**Changed in a channel computed styles cannot hold** (`@keyframes`, `@font-face`, `@property`)',
    ),
  );
  assert.ok(
    output.md.includes(
      '| `@keyframes pulse` | changed | — | `/app.css` | referenced by .badge, which matched a captured element |',
    ),
  );
  assert.match(output.md, /\*\*Reach incomplete\*\* — 1 changed in a channel computed styles cannot hold/);
  assert.doesNotMatch(output.md, /Fix: \./);
  assert.ok(output.md.includes('review the changes under **Changed in a channel computed styles cannot hold**'));
  assert.deepEqual(output.json.reach.counts, { reached: 0, 'never-rendered': 0, unmeasured: 0, 'blind-channel': 1 });
  assert.equal(output.json.reach.complete, false);
});

test('added and removed unrendered rules identify the kind of change', (t) => {
  const output = report(fixture(t, [map(rule('.gone', 'h1'))], [map(rule('.new', 'h2'))]));
  assert.ok(output.md.includes('| `.gone` | removed |'));
  assert.ok(output.md.includes('| `.new` | added |'));
  assert.deepEqual(
    output.json.reach.rules.map(({ key, change }) => [key, change]),
    [
      ['.gone', 'removed'],
      ['.new', 'added'],
    ],
  );
});

test('hostile rule keys, conditions, sheets and reasons stay inside their table cells', (t) => {
  const consumer = '.a[data-x="|<!--`"]';
  const condition = '@media (theme: "|<!--`")';
  const key = `${condition} > ${consumer}`;
  const side = (hash, value) => {
    const capture = map(
      rule(':root', hash, { used: true, vars: { '--warn': value } }),
      rule(key, hash, { uses: ['--warn'] }),
    );
    capture.reach.sheets = ['/x|y.css\n<!--[link](https://evil.example)'];
    return capture;
  };
  const output = report(fixture(t, [side('h1', 'green')], [side('h2', 'amber')]));
  const rows = output.md.split('\n').filter((line) => line.startsWith('| ') && line.includes('/x'));
  assert.equal(rows.length, 2);
  for (const row of rows)
    assert.equal((row.match(/(?<!\\)\|/g) ?? []).length, 6, 'five cells plus the outer delimiters');
  assert.doesNotMatch(output.md, /<!--/);
  assert.ok(output.md.includes('\\|'), 'pipes are escaped');
  assert.ok(output.md.includes('\\`'), 'the consumer in the reason cannot open a code span');
  assert.doesNotMatch(output.html, /href="https:\/\/evil\.example|<!--\[/);
  assert.equal(
    output.json.reach.rules.find((r) => r.key === key).sheet,
    '/x|y.css\n<!--[link](https://evil.example)',
    'JSON preserves evidence verbatim',
  );
});

test('capture write order and rule order do not change Markdown, HTML or JSON bytes', (t) => {
  const dirs = fixture(t, [], []);
  const captures = [
    ['zeta@1280', [rule('.zeta', '1'), rule('.same', '1', { used: true })]],
    ['alpha@1280', [rule('.alpha', '1'), rule('.same', '1', { used: true })]],
  ];
  const write = (entries) => {
    for (const [key, rules] of entries) {
      writeCapture(dirs.beforeDir, key, map(...rules), null);
      writeCapture(dirs.afterDir, key, map(...rules.map((r) => ({ ...r, hash: '2' }))), null);
    }
  };
  write(captures);
  const first = report(dirs);
  fs.rmSync(dirs.beforeDir, { recursive: true });
  fs.rmSync(dirs.afterDir, { recursive: true });
  write([...captures].reverse().map(([key, rules]) => [key, [...rules].reverse()]));
  const reversed = report(dirs);
  assert.equal(reversed.md, first.md);
  assert.equal(reversed.jsonText, first.jsonText);
  assert.equal(reversed.html, first.html);
  assert.ok(first.json.reach, 'determinism includes reach evidence');
});

test('a bounded report summarizes unrendered rules without losing the full JSON evidence', (t) => {
  const rules = Array.from({ length: 100 }, (_, index) => rule(`.fault-${index}`, 'h1'));
  const output = report(fixture(t, [map(...rules)], [map(...rules.map((r) => ({ ...r, hash: 'h2' })))]), {
    maxReportBytes: 5000,
  });
  assert.ok(
    output.md.includes(
      '- Changed but never matched: 100 rule(s), 0 unmeasured, 0 blind-channel, 0 evidence gap(s); changed stylesheets no capture served are not checked; full list in report.json under `reach`; J2: 0 reached, 0 never-rendered, 0 unmeasured, 0 unknown, 2 run-level gap(s) (warn-only)',
    ),
  );
  assert.match(output.md, /summarized to keep this report renderable/);
  assert.ok(Buffer.byteLength(output.md, 'utf8') <= 5000);
  assert.equal(output.json.reach.rules.length, 100);
  assert.equal(output.json.reach.counts['never-rendered'], 100);
});

test('a bounded report retains the unmeasured count and full JSON evidence', (t) => {
  const side = (hash) =>
    map(...Array.from({ length: 100 }, (_, index) => rule(`.ignored-${index}`, hash, { outside: true })));
  const output = report(fixture(t, [side('h1')], [side('h2')]), { maxReportBytes: 5000 });
  assert.match(output.md, /0 rule\(s\), 100 unmeasured, 0 blind-channel, 0 evidence gap\(s\)/);
  assert.ok(Buffer.byteLength(output.md, 'utf8') <= 5000);
  assert.equal(output.json.reach.counts.unmeasured, 100);
  assert.equal(output.json.reach.rules.length, 100);
  assert.ok(output.json.reach.rules.every((rule) => rule.status === 'unmeasured'));
  assert.doesNotMatch(output.md, /every changed served CSS rule|Reach complete/);
});

test('a byte budget too small to show reach status refuses to write a misleading report', (t) => {
  for (const maxReportBytes of [400, 500]) {
    const dirs = fixture(t, [map(rule('.fault', 'h1'))], [map(rule('.fault', 'h2'))]);
    assert.throws(
      () => report(dirs, { maxReportBytes }),
      /report byte budget cannot show reach status; increase maxReportBytes/,
    );
    for (const extension of ['md', 'html', 'json']) {
      assert.equal(fs.existsSync(path.join(dirs.outDir, `report.${extension}`)), false);
    }
  }
});

test('a restyle beside an unrendered rule cannot also say Nothing else', (t) => {
  const head = map(rule('.fault', 'h2'));
  head.elements.body.style.color = 'rgb(255, 0, 0)';
  const output = report(fixture(t, [map(rule('.fault', 'h1'))], [head]));
  assert.ok(output.md.includes('## Changed but never matched'));
  assert.doesNotMatch(output.md, /Nothing else/);
});

test('the reach strip names completeness without percentages and rejects any evidence gap', async () => {
  const { reachStripLines } = await import('../dist/report/reach.js');
  const reach = {
    complete: true,
    ledger: 'complete',
    counts: { reached: 0, 'never-rendered': 0, unmeasured: 0, 'blind-channel': 0 },
    rules: [],
    unreadableSheets: 0,
    gaps: [],
  };
  const complete = reachStripLines(reach).join('\n');
  assert.match(complete, /\*\*Reach complete\*\*/);
  assert.doesNotMatch(complete, /%/);
  const incomplete = reachStripLines({
    ...reach,
    complete: false,
    gaps: [
      {
        join: 'J2',
        status: 'unmeasured',
        kind: 'not-built',
        reason:
          'script execution is not joined to changed lines yet; navigation-window coverage includes transient loading code',
        remedy: 'none yet: a later Change Reach phase (#934) adds it',
      },
    ],
  }).join('\n');
  assert.match(incomplete, /\*\*Reach incomplete\*\*/);
  assert.doesNotMatch(incomplete, /Reach complete|%/);
  for (const conflicting of [
    {
      ...reach,
      gaps: [{ join: 'J2', status: 'unmeasured', kind: 'not-built', reason: 'unmeasured', remedy: 'recapture' }],
    },
    {
      ...reach,
      counts: { reached: 0, 'never-rendered': 1, unmeasured: 0, 'blind-channel': 0 },
      rules: [{ key: '.fault', change: 'changed', status: 'never-rendered', why: 'its selector never matched' }],
    },
    {
      ...reach,
      counts: { reached: 0, 'never-rendered': 0, unmeasured: 1, 'blind-channel': 0 },
      rules: [
        { key: '.ignored', change: 'changed', status: 'unmeasured', why: 'matched only outside compared elements' },
      ],
    },
    { ...reach, ledger: 'missing' },
  ]) {
    assert.match(
      reachStripLines(conflicting).join('\n'),
      /\*\*Reach incomplete\*\*/,
      'a stale complete flag cannot override missing evidence',
    );
  }
});

test('reach gate headline and CLI lines name matched rules and the current section', (t) => {
  const side = (hash) => map(rule('.panel--fault', hash));
  const dirs = fixture(t, [side('h1')], [side('h2')]);
  const output = report(dirs, { changeReach: 'gate' });
  assert.ok(
    output.md.includes(
      '✗ **Reach gate** — 1 changed CSS rule(s) or reach evidence gap(s) were never matched in a captured state (see **Changed but never matched**). Not a clean no-change: certify mode fails; review-gate mode needs approval.',
    ),
  );
  stampCertifyingFixture(dirs.beforeDir, fixtureCommitSha('base'));
  stampCertifyingFixture(dirs.afterDir, fixtureCommitSha('head'));
  fs.writeFileSync(path.join(dirs.root, 'styleproof.config.json'), JSON.stringify({ changeReach: 'gate' }));
  for (const [cli, expected] of [
    [
      'diff',
      "✗ Change Reach gate: 1 never matched, 0 blind-channel, 0 unmeasured, 0 evidence gap(s) — certify fails; review-gate needs approval (changeReach: 'gate')",
    ],
    [
      'report',
      "✗ reach gate — 1 changed CSS rule(s) or reach evidence gap(s) never matched (changeReach: 'gate') — report written for review",
    ],
  ]) {
    const result = spawnSync(
      process.execPath,
      [
        path.resolve(`bin/styleproof-${cli}.mjs`),
        dirs.beforeDir,
        dirs.afterDir,
        ...(cli === 'report' ? ['--out', path.join(dirs.root, 'cli-report')] : []),
      ],
      { encoding: 'utf8', cwd: dirs.root },
    );
    assert.ok((result.stdout + result.stderr).includes(expected), result.stdout + result.stderr);
  }
});

test('issue #1240: a changed stylesheet no capture served is named, not claimed matched, under gate and warn', (t) => {
  for (const changeReach of ['gate', 'warn']) {
    const output = report(
      fixture(t, [map(rule('.ok', 'h1', { used: true }))], [map(rule('.ok', 'h1', { used: true }))]),
      { changeReach },
    );
    assert.deepEqual(output.json.reach.rules, []);
    assert.equal(output.json.reach.blocking, 0);
    assert.doesNotMatch(output.md, /every changed served CSS rule/);
    assert.match(output.md, /no changed CSS rule in any served stylesheet/);
    assert.match(
      output.md.split('\n').find((line) => line.startsWith('**Reach incomplete**')),
      /Not checked: changed stylesheets no capture served/,
    );
    if (changeReach === 'gate') assert.ok(output.md.includes("not held by `changeReach: 'gate'`"));
    const gaps = output.json.reach.gaps.filter((g) => g.kind === 'not-built' && g.join === 'J1');
    assert.equal(gaps.length, 1);
    assert.match(gaps[0].reason, /lazy route/);
  }
});

test('reach findings separate unchecked items from held findings and ledger gaps', (t) => {
  for (const changeReach of ['gate', 'warn']) {
    for (const ledgerGap of [false, true]) {
      const before = map(rule('.fault', 'h1'));
      const after = map(rule('.fault', 'h2'));
      const output = report(fixture(t, [before], [after, ...(ledgerGap ? [withoutReach(map())] : [])]), {
        changeReach,
      });
      const strip = output.md.split('\n').find((line) => line.startsWith('**Reach incomplete**'));
      const label = changeReach === 'gate' ? "**Not checked** (not held by `changeReach: 'gate'`)" : '**Not checked**';
      assert.ok(output.md.includes('\n\n' + label + '\n\n'));
      assert.match(
        output.md,
        /- changed stylesheets no capture served: .* — add a surface that loads each changed stylesheet/,
      );
      if (changeReach === 'gate') {
        assert.ok(output.json.reach.blocking > 0);
        assert.ok(strip.endsWith("The findings above are held by `changeReach: 'gate'`; the unchecked items are not."));
        assert.doesNotMatch(strip, / Held by/);
        assert.ok(reachSummaryLine(output.json.reach).includes("are not checked (not held by `changeReach: 'gate'`)"));
      }
    }
  }
});
for (const changeReach of ['gate', 'warn']) {
  test(`reader unknown remains a ledger gap under ${changeReach}`, (t) => {
    const reason = 'nested rule or unsupported declaration';
    const head = map();
    head.reach = { version: 2, scope: 'compared', sheets: [], rules: [], unknown: reason };
    const output = report(fixture(t, [map()], [head]), { changeReach });
    const reach = output.json.reach;
    assert.ok(reach.gaps.some((gap) => gap.kind === 'ledger' && gap.side === 'head' && gap.reason.includes(reason)));
    if (changeReach === 'gate') {
      assert.ok(reach.blocking >= 1);
      assert.ok(
        output.md.includes("The findings above are held by `changeReach: 'gate'`; the unchecked items are not."),
      );
    } else assert.equal(reach.blocking, 0);
  });
}

test('an unstable-ledger difference quoting authored CSS renders literally in report.md and report.html (#1565)', (t) => {
  // A selector holding Markdown and HTML: emphasis, a code span, a tag and a link.
  const selector = '[data-x="*a* _b_ `c` <b>bold</b> [l](u)"]';
  const reason = `not reproducible across self-check reads: rule added: ${selector}`;
  const unstable = () => ({
    ...map(),
    reach: { version: 2, scope: 'compared', sheets: [], rules: [], unknown: reason },
  });
  // The visual-first report.md names an unstable gap only where it holds the run (gate).
  for (const [layout, changeReach] of [
    ['legacy', 'warn'],
    ['legacy', 'gate'],
    ['visual-first', 'gate'],
  ]) {
    const label = `${layout} ${changeReach}`;
    const output = report(fixture(t, [map()], [unstable()]), { layout, changeReach });
    // report.json keeps the original text.
    assert.ok(
      output.json.reach.gaps.some((gap) => gap.kind === 'ledger' && gap.reason.endsWith(`: ${reason}`)),
      label,
    );
    // report.md writes every special character escaped, so none of it is formatting or HTML.
    assert.ok(
      output.md.includes('rule added: \\[data-x="\\*a\\* \\_b\\_ \\`c\\` &lt;b&gt;bold&lt;/b&gt; \\[l\\](u)"\\]'),
      label,
    );
    assert.ok(!output.md.includes('<b>bold</b>'), label);
    // report.html shows the selector as text: no emphasis, code, tag or link made from it.
    const literal = selector
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
    assert.ok(output.html.includes(literal), `${label}: ${literal}`);
    for (const rendered of ['<b>bold</b>', '<em>a</em>', '<em>b</em>', '<code>c</code>', 'href="u"'])
      assert.ok(!output.html.includes(rendered), `${label}: ${rendered}`);
  }
});

test('script-only captures name unavailable map SHAs rather than inventing a source diff', async () => {
  const { assessReachMaps } = await import('../dist/report/reach.js');
  const capture = {
    ...withoutReach(map()),
    scriptReach: { version: 1, window: 'navigation', status: 'measured', scripts: [] },
  };
  const reach = assessReachMaps([capture], [capture], 'warn');
  assert.equal(reach?.blocking, 0);
  assert.equal(reach?.complete, false);
  assert.match(reach?.gaps.find((gap) => gap.join === 'J2')?.reason ?? '', /base map SHA unavailable/);
  assert.equal(assessReachMaps([withoutReach(map())], [withoutReach(map())], 'warn'), undefined);
});

test('served-CSS record on one side only → report.json reach has no counts, keeps ledger, complete:false, named gap', (t) => {
  for (const side of ['base', 'head'])
    for (const changeReach of ['warn', 'gate']) {
      const capture = map(rule('.fault', 'h1'));
      const output = report(
        fixture(
          t,
          [side === 'base' ? withoutReach(capture) : capture],
          [side === 'head' ? withoutReach(capture) : capture],
        ),
        { changeReach },
      );
      assert.equal(Object.hasOwn(output.json.reach, 'counts'), false);
      assert.equal(Object.hasOwn(output.json.reach, 'rules'), false);
      assert.equal(Object.hasOwn(output.result.reach, 'counts'), false);
      assert.equal(output.json.reach.ledger, 'missing');
      assert.equal(output.json.reach.complete, false);
      assert.deepEqual(
        output.json.reach.gaps.filter((g) => g.kind === 'ledger'),
        [
          {
            join: 'J1',
            status: 'unknown',
            side,
            kind: 'ledger',
            reason: `missing ${side} ledger on 1 capture(s); changed rules cannot be listed`,
            remedy: 'recapture with `captureReach`',
          },
        ],
      );
      if (changeReach === 'gate') assert.equal(output.json.reach.blocking, 1);
      assert.doesNotMatch(JSON.stringify(output.json.reach), /"counts"/);
    }
});

test('unreadable stylesheet publishes listed rules without counts', (t) => {
  const head = map(rule('.fault', 'h2'));
  head.reach.unreadable = 2;
  const { json } = report(fixture(t, [map(rule('.fault', 'h1'))], [head]));
  assert.equal(json.reach.counts, undefined);
  assert.ok(json.reach.rules.length > 0);
  assert.equal(json.reach.ledger, 'partial');
  assert.equal(json.reach.unreadableSheets, 2);
});

test('complete records retain zero-filled counts and empty rules', (t) => {
  const { json } = report(fixture(t));
  assert.deepEqual(json.reach.counts, { reached: 0, 'never-rendered': 0, unmeasured: 0, 'blind-channel': 0 });
  assert.deepEqual(json.reach.rules, []);
});

test('diff receipt retains counts on a missing record', (t) => {
  const dirs = fixture(t, [withoutReach(map())], [map(rule('.fault', 'h1'))]);
  for (const [dir, sha] of [
    [dirs.beforeDir, 'base-sha'],
    [dirs.afterDir, 'head-sha'],
  ])
    stampCertifyingFixture(dir, fixtureCommitSha(sha));
  fs.writeFileSync(path.join(dirs.root, 'styleproof.config.json'), JSON.stringify({ changeReach: 'gate' }));
  const jsonPath = path.join(dirs.root, 'diff.json');
  const run = spawnSync(
    process.execPath,
    [
      path.resolve('bin/styleproof-diff.mjs'),
      dirs.beforeDir,
      dirs.afterDir,
      '--expected-before-sha',
      fixtureCommitSha('base-sha'),
      '--expected-after-sha',
      fixtureCommitSha('head-sha'),
      '--json',
      jsonPath,
    ],
    { cwd: dirs.root, encoding: 'utf8' },
  );
  assert.equal(run.status, 1, run.stdout + run.stderr);
  const receipt = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.deepEqual(receipt.reach.counts, { reached: 0, 'never-rendered': 0, unmeasured: 0, 'blind-channel': 0 });
  assert.equal(receipt.reach.ledger, 'missing');
  assert.equal(receipt.reach.blocking, 1);
});

test('missing record summary avoids zero rule counts', (t) => {
  const { md } = report(fixture(t, [withoutReach(map())], [map()]), { maxReportBytes: 3000 });
  const line = md;
  assert.match(line, /not every changed rule could be listed, 1 evidence gap\(s\)/);
  assert.doesNotMatch(line, /0 rule\(s\)/);
});

test('reached font-face changes recommend pixels', (t) => {
  const side = (hash) =>
    map(rule('@font-face', hash, { refs: ['Brand'] }), rule('.badge', 'b', { used: true, refs: ['Brand'] }));
  const output = report(fixture(t, [side('f1')], [side('f2')]));
  assert.match(output.md, /--pixels/);
});

test('report publishes acknowledgement reasons and stale remedies', (t) => {
  const dirs = fixture(t, [map()], [map(rule('.held', 'head'))]);
  const ledger = path.join(dirs.root, 'reach.json');
  const initial = report(dirs).json.reach;
  const held = initial.rules.find((row) => row.status !== 'reached');
  const key = ruleReachKey(held);
  const stale = `old.css·${'a'.repeat(64)}`;
  fs.writeFileSync(ledger, JSON.stringify({ [key]: 'Reviewed <reason>', [stale]: 'Old reason' }));
  const previous = process.env.STYLEPROOF_REACH;
  process.env.STYLEPROOF_REACH = ledger;
  t.after(() => {
    if (previous === undefined) delete process.env.STYLEPROOF_REACH;
    else process.env.STYLEPROOF_REACH = previous;
  });
  const output = report(dirs, { changeReach: 'gate' });
  assert.equal(output.json.reach.acknowledged[key], 'Reviewed <reason>');
  assert.deepEqual(output.json.reach.staleAcknowledgements, [stale]);
  assert.ok(output.md.includes(key));
  assert.ok(output.md.includes('Old reason'));
  assert.match(output.md, /prune.*styleproof\.reach\.json/i);
  assert.match(output.md, /hash of the current changed range/);
  assert.ok(output.json.reach.blocking > 0);
});

test('visual-first Reach gate retains stale-only and mixed acknowledgements', (t) => {
  const dirs = fixture(t, [map()], [map(rule('.held', 'head'))]);
  const key = ruleReachKey(report(dirs).json.reach.rules[0]);
  const stale = `old.css·${'a'.repeat(64)}`;
  const ledger = path.join(dirs.root, 'reach.json');
  fs.writeFileSync(ledger, JSON.stringify({ [key]: 'Reviewed reason', [stale]: 'Old reason' }));
  const previous = process.env.STYLEPROOF_REACH;
  process.env.STYLEPROOF_REACH = ledger;
  t.after(() => {
    if (previous === undefined) delete process.env.STYLEPROOF_REACH;
    else process.env.STYLEPROOF_REACH = previous;
  });
  const mixed = report(dirs, { layout: 'visual-first', changeReach: 'gate' });
  assert.ok(mixed.md.includes(key));
  assert.match(mixed.md, /## Acknowledged reach items/);
  assert.ok(mixed.md.includes(stale));
  const { md, json } = report(fixture(t), { layout: 'visual-first', changeReach: 'gate' });
  assert.ok(json.reach.blocking > 0);
  assert.equal(json.reach.rules.length, 0);
  assert.equal(json.reach.gaps.filter((gap) => gap.kind === 'ledger').length, 0);
  assert.equal((md.match(/✗ \*\*Reach gate\*\*/g) ?? []).length, 1);
  assert.match(md, /## Stale reach acknowledgements/);
  assert.ok(md.includes(stale));
  assert.match(md, /Prune.*styleproof\.reach\.json/);
});

test('visual-first warn names unmatched rules without the reach strip', (t) => {
  const dirs = fixture(t, [map(rule('.panel', 'old'))], [map(rule('.panel', 'new'))]);
  const { md, json } = report(dirs, { layout: 'visual-first' });
  assert.match(md, /⚠️ \*\*1 changed CSS rule never matched on a captured page:/);
  assert.doesNotMatch(md.split('## Changed but never matched')[0], /\*\*Reach incomplete\*\*|\*\*J[23]/);
  assert.ok(json.reach.gaps.length);
});

test('visual-first warn combines missing records in reviewer words', (t) => {
  const old = { ...map(), reach: { ...map().reach, version: 1 } };
  const dirs = fixture(t, [old], [old]);
  const { md } = report(dirs, { layout: 'visual-first' });
  assert.equal(md.split('Change Reach could not check every changed CSS rule:').length - 1, 1);
  assert.match(md, /1 capture on each side has a missing or out-of-date record/);
  assert.doesNotMatch(
    md.split('Change Reach could not check every changed CSS rule:')[1].split('\n')[0],
    /ledger|\(s\)/,
  );
});

for (const hasChanges of [false, true]) {
  test(`visual-first Reach gate says once that findings hold the check (changes: ${hasChanges})`, (t) => {
    const base = map(rule('.unopened', 'base'));
    const head = map(rule('.unopened', 'head'));
    if (hasChanges) head.elements.body.style.color = 'rgb(255, 0, 0)';
    const dirs = fixture(t, [base], [head]);
    const { md, json } = report(dirs, { layout: 'visual-first', changeReach: 'gate' });
    assert.equal((md.match(/✗ \*\*Reach gate\*\*/g) ?? []).length, 1);
    assert.ok(md.includes(hasChanges ? 'They hold the check.' : 'Not a clean no-change: they hold the check.'));
    if (hasChanges) assert.ok(!md.includes('Not a clean no-change'));
    assert.ok(md.includes('| `.unopened` |'));
    assert.ok(!md.includes('**Reach incomplete**'));
    assert.ok(!md.includes('J2:'));
    assert.ok(!md.includes('J3:'));
    assert.equal(json.reach.blocking, 1);
  });
}
