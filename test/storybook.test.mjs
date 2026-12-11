// storybookSurfaces reads a static Storybook build's index.json. These cases pin how it reads
// the file; test/storybook.e2e.spec.ts runs the surfaces against real Storybook builds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { storybookSurfaces, STORYBOOK_FRAME_SELECTORS } from '../dist/storybook.js';
import { STORYBOOK_VERSIONS, unpackStorybook } from './helpers/storybook-fixture.mjs';
import { mkTmp, rmTmp } from './helpers.mjs';

const story = (id, title, name, extra = {}) => ({
  type: 'story',
  id,
  title,
  name,
  importPath: './x.stories.tsx',
  ...extra,
});
const FRAME_STYLE = '.sb-show-main.sb-main-padded { padding: 1rem; } .sb-wrapper { & ol { margin: 0; } }';
const PROJECT_STYLE = 'body { font-family: serif; }';

function build(index, { iframe = true } = {}) {
  const root = mkTmp();
  const dir = path.join(root, 'storybook-static');
  fs.mkdirSync(dir);
  if (index !== undefined)
    fs.writeFileSync(path.join(dir, 'index.json'), typeof index === 'string' ? index : JSON.stringify(index));
  if (iframe)
    fs.writeFileSync(
      path.join(dir, 'iframe.html'),
      `<!doctype html><html><head><style>${PROJECT_STYLE}</style><style>\n  ${FRAME_STYLE}\n</style></head><body></body></html>`,
    );
  return { root, dir };
}

function withBuild(index, check, options) {
  const { root } = build(index, options);
  try {
    check(root);
  } finally {
    rmTmp(root);
  }
}

const INDEX = {
  v: 5,
  entries: {
    'intro--docs': { type: 'docs', id: 'intro--docs', title: 'Intro', name: 'Docs', storiesImports: [] },
    'button--secondary': story('button--secondary', 'Button', 'Secondary', { subtype: 'story' }),
    'button--primary': story('button--primary', 'Button', 'Primary'),
    'button--docs': { type: 'docs', id: 'button--docs', title: 'Button', name: 'Docs', tags: ['autodocs'] },
    'button--primary-test': story('button--primary-test', 'Button', 'Test', {
      subtype: 'test',
      parent: 'button--primary',
    }),
  },
};

test('one surface per story, keyed by story id; docs pages and story tests are left out', () => {
  withBuild(INDEX, (cwd) => {
    const result = storybookSurfaces({ cwd });
    assert.deepEqual(
      result.surfaces.map((s) => s.key),
      ['button--primary', 'button--secondary'],
    );
    assert.deepEqual(result.expected, ['button--primary', 'button--secondary']);
    assert.deepEqual(result.exclude, {});
    for (const surface of result.surfaces) {
      assert.deepEqual(surface.widths, [1280], 'one default width, never detected from Storybook CSS');
      assert.deepEqual(surface.ignore, STORYBOOK_FRAME_SELECTORS);
      assert.deepEqual(surface.frameCss, [FRAME_STYLE], "only Storybook's own style block leaves the reach ledger");
    }
  });
});

test('exclude leaves a story out of the captures and keeps it expected, with its reason', () => {
  withBuild(INDEX, (cwd) => {
    const exclude = { 'button--secondary': 'shows live data' };
    const result = storybookSurfaces({ cwd, exclude });
    assert.deepEqual(
      result.surfaces.map((s) => s.key),
      ['button--primary'],
    );
    assert.deepEqual(result.expected, ['button--primary', 'button--secondary']);
    assert.deepEqual(result.exclude, exclude);
  });
});

test('widths, height and extra ignore selectors apply to every story', () => {
  withBuild(INDEX, (cwd) => {
    const height = (width) => width / 2;
    const [surface] = storybookSurfaces({ cwd, widths: [390, 1440], height, ignore: ['.clock'] }).surfaces;
    assert.deepEqual(surface.widths, [390, 1440]);
    assert.equal(surface.height, height);
    assert.deepEqual(surface.ignore, [...STORYBOOK_FRAME_SELECTORS, '.clock']);
  });
});

test('staticDir names the build folder relative to cwd', () => {
  const { root, dir } = build(INDEX);
  try {
    fs.renameSync(dir, path.join(root, 'out'));
    assert.equal(storybookSurfaces({ cwd: root, staticDir: 'out' }).surfaces.length, 2);
  } finally {
    rmTmp(root);
  }
});

test('a missing, unreadable or malformed index.json fails with what to do, never an empty list', () => {
  withBuild(undefined, (cwd) =>
    assert.throws(
      () => storybookSurfaces({ cwd }),
      /storybook-static\/index\.json was not found\. Build the Storybook first \(storybook build --output-dir storybook-static\)/,
    ),
  );
  const { root, dir } = build(undefined);
  try {
    fs.mkdirSync(path.join(dir, 'index.json'));
    assert.throws(() => storybookSurfaces({ cwd: root }), /index\.json could not be read \(EISDIR\)/);
  } finally {
    rmTmp(root);
  }
  withBuild('{"v": 5, "entries":', (cwd) => assert.throws(() => storybookSurfaces({ cwd }), /is not valid JSON/));
  withBuild('[]', (cwd) => assert.throws(() => storybookSurfaces({ cwd }), /is not a Storybook index/));
  withBuild({ v: 5 }, (cwd) => assert.throws(() => storybookSurfaces({ cwd }), /has no entries object/));
  withBuild({ v: 5, entries: { a: { id: 'b', type: 'story' } } }, (cwd) =>
    assert.throws(() => storybookSurfaces({ cwd }), /entry 'a' is not a Storybook index entry/),
  );
});

test('an index version this release does not know fails and names the versions it reads', () => {
  for (const v of [3, 4, 6, undefined]) {
    withBuild({ ...INDEX, v }, (cwd) =>
      assert.throws(
        () => storybookSurfaces({ cwd }),
        new RegExp(
          `has index version ${JSON.stringify(v) ?? 'undefined'}, which this StyleProof release does not know \\(it reads version 5`,
        ),
      ),
    );
  }
});

test('an index with only docs pages fails instead of capturing nothing', () => {
  withBuild({ v: 5, entries: { 'intro--docs': INDEX.entries['intro--docs'] } }, (cwd) =>
    assert.throws(() => storybookSurfaces({ cwd }), /lists no stories \(docs pages are left out\)/),
  );
});

test('a story id that cannot name a capture file fails', () => {
  withBuild({ v: 5, entries: { '../x': story('../x', 'X', 'Y') } }, (cwd) =>
    assert.throws(() => storybookSurfaces({ cwd }), /story id '\.\.\/x' cannot be used as a capture key/),
  );
});

test('a build with no iframe.html fails', () => {
  withBuild(INDEX, (cwd) => assert.throws(() => storybookSurfaces({ cwd }), /has no iframe\.html beside it/), {
    iframe: false,
  });
});

test("the recorded Storybook builds list their stories, and Storybook's frame CSS is found in each", () => {
  const root = mkTmp();
  try {
    for (const version of STORYBOOK_VERSIONS) {
      const dir = unpackStorybook(version, root);
      const result = storybookSurfaces({ staticDir: dir });
      assert.deepEqual(
        result.expected,
        [
          'broken--play-throws',
          'broken--render-throws',
          'example-badge--default',
          'example-button--primary',
          'example-button--secondary',
          'example-card--collapsed',
          'example-card--expanded',
          'example-dialog--open',
        ],
        version,
      );
      assert.equal(result.surfaces[0].frameCss?.length, 1, version);
    }
  } finally {
    rmTmp(root);
  }
});
