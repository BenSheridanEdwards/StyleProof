import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  generateStyleMapReport as generateContentReportWithoutLayoutDefault,
  generateStructuralStyleMapReportForTesting as generateStyleMapReportWithoutLayoutDefault,
} from '../dist/report.js';
import { withLegacyReportLayout } from './with-legacy-report-layout.mjs';
import { stampCertifyingFixture } from './certifying-fixture.mjs';
import { makeMap, rmTmp, solidPng, tmpDirs, writeCapture } from './helpers.mjs';

const generateContentReport = withLegacyReportLayout(generateContentReportWithoutLayoutDefault);
const generateStyleMapReport = withLegacyReportLayout(generateStyleMapReportWithoutLayoutDefault);

// #1150: a change on an element inside <main> that every page renders is promoted by the
// structural shared-chrome rule, but it is not a nav, header or footer, so the wording must not say so.
test('#1150 a frame-wide change outside any nav/header/footer is not called a nav, header or footer change', () => {
  const { beforeDir, afterDir, outDir, root } = tmpDirs();

  const page = (color) => ({
    'html > body > main': { tag: 'main', cls: 'content', style: { display: 'block' } },
    'html > body > main > button': { tag: 'button', cls: 'cta', style: { color } },
  });

  for (const v of ['home', 'settings', 'reports']) {
    writeCapture(beforeDir, `${v}@1280`, makeMap({ elements: page('rgb(0, 0, 0)') }), solidPng(1280, 400));
    writeCapture(afterDir, `${v}@1280`, makeMap({ elements: page('rgb(255, 0, 0)') }), solidPng(1280, 400));
  }

  try {
    const res = generateStyleMapReport({ beforeDir, afterDir, outDir });
    const md = fs.readFileSync(res.reportMdPath, 'utf8');
    assert.match(md, /cta/, 'the change is reported');
    assert.doesNotMatch(md, /nav, header,? or footer/i, md.slice(0, 2000));
  } finally {
    rmTmp(root);
  }
});

for (const landmark of ['main', 'nav', 'header', 'footer', 'navigation']) {
  test(`#1150 shared additions under ${landmark} use only evidenced landmark wording`, () => {
    const { beforeDir, afterDir, outDir, root } = tmpDirs();
    const host = `html > body > ${landmark}`;
    const container = { [host]: { tag: landmark, cls: 'shared', style: { display: 'block' } } };

    for (const surface of ['home@1280', 'settings@1280']) {
      writeCapture(beforeDir, surface, makeMap({ elements: container }), null);
      writeCapture(
        afterDir,
        surface,
        makeMap({
          elements: {
            ...container,
            [`${host} > button`]: { tag: 'button', cls: 'cta' },
          },
        }),
        null,
      );
    }

    try {
      const result = generateContentReport({ beforeDir, afterDir, outDir, includeContent: true });
      const md = fs.readFileSync(result.reportMdPath, 'utf8');

      assert.match(md, /added or removed in the same way on every captured page/);

      if (['nav', 'header', 'footer'].includes(landmark)) {
        assert.match(md, /inside a nav, header or footer/);
      } else {
        assert.doesNotMatch(md, /nav, header,? or footer/i);
      }
    } finally {
      rmTmp(root);
    }
  });
}

/** A nav link black → `colors[page]` on each page at 1280; the reviewer's three- and four-page cases. */
function writeNavLinkPages({ beforeDir, afterDir }, colors) {
  const nav = (color) => ({
    'html > body > nav > a.link': { tag: 'a', cls: 'link', style: { color } },
  });
  for (const [base, color] of Object.entries(colors)) {
    writeCapture(beforeDir, `${base}@1280`, makeMap({ elements: nav('rgb(0, 0, 0)') }), null);
    writeCapture(afterDir, `${base}@1280`, makeMap({ elements: nav(color) }), null);
  }
}

const RED = 'rgb(255, 0, 0)';
const BLUE = 'rgb(0, 0, 255)';
const bannerOf = (md) =>
  md
    .split('\n')
    .filter(
      (line) =>
        line.startsWith('## The same change') ||
        line.startsWith('_This change is the same') ||
        line.startsWith('_These '),
    );

// #1150: a shared element changed one way on some pages and another way on the rest. Each group
// says only the pages it changed the same way on, never that the change is the same everywhere.
for (const layout of ['visual-first', 'legacy']) {
  test(`#1150 a nav link red on 2 pages and blue on the third is the same change on 2 of 3 pages (${layout})`, () => {
    const dirs = tmpDirs();
    writeNavLinkPages(dirs, { settings: RED, reports: RED, home: BLUE });
    try {
      const md = fs.readFileSync(generateStyleMapReport({ ...dirs, layout }).reportMdPath, 'utf8');
      assert.deepEqual(bannerOf(md), [
        '## The same change on 2 of 3 captured pages',
        '_This change is the same on 2 of 3 captured pages (it sits in a nav, header or footer), so it is shown once here, not once per page._',
      ]);
      assert.doesNotMatch(md, /every captured page that shows the element|identically/);
      if (layout === 'legacy') {
        const rows = md.split('\n').filter((line) => line.startsWith('- `'));
        assert.match(rows[0], /^- `reports @ 1280` · the same change on 2 of 3 captured pages — .*red/);
        assert.match(rows[1], /^- `home @ 1280` — .*dark blue/);
      }
    } finally {
      rmTmp(dirs.root);
    }
  });

  test(`#1150 a nav link red on 2 of 4 pages and blue on the other 2 names no page count for both (${layout})`, () => {
    const dirs = tmpDirs();
    writeNavLinkPages(dirs, { settings: RED, reports: RED, home: BLUE, about: BLUE });
    try {
      const md = fs.readFileSync(generateStyleMapReport({ ...dirs, layout }).reportMdPath, 'utf8');
      assert.deepEqual(bannerOf(md), [
        '## The same changes on more than one captured page',
        '_These 2 changes are each the same on more than one captured page (they sit in a nav, header or footer), so each is shown once here, not once per page._',
      ]);
      assert.doesNotMatch(md, /every captured page that shows the element|all 4 captured pages|identically/);
      if (layout === 'legacy') {
        const rows = md.split('\n').filter((line) => line.startsWith('- `'));
        assert.equal(rows.length, 2, rows.join('\n'));
        for (const row of rows) assert.match(row, /· the same change on 2 of 4 captured pages — /);
      }
    } finally {
      rmTmp(dirs.root);
    }
  });
}

test('#1150 styleproof-diff keeps its own words for a change that differs on one page', () => {
  const dirs = tmpDirs();
  writeNavLinkPages(dirs, { settings: RED, reports: RED, home: BLUE });
  try {
    stampCertifyingFixture(dirs.beforeDir, '1'.repeat(40));
    stampCertifyingFixture(dirs.afterDir, '2'.repeat(40));
    const cli = spawnSync(process.execPath, ['bin/styleproof-diff.mjs', dirs.beforeDir, dirs.afterDir], {
      encoding: 'utf8',
    });
    assert.equal(cli.status, 1, cli.stderr);
    assert.match(cli.stdout, /changed on every surface base that renders it/);
    assert.doesNotMatch(cli.stdout, /identically/);
    assert.match(cli.stdout, /home@1280: 1 element/);
  } finally {
    rmTmp(dirs.root);
  }
});
