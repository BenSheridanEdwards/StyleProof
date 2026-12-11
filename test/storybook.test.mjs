// storybookSurfaces reads a static Storybook build's index.json. These cases pin how it reads
// the file; test/storybook.e2e.spec.ts runs the surfaces against real Storybook builds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { storybookSurfaces, styleBlocks, STORYBOOK_FRAME_SELECTORS, STORYBOOK_SUPPORT } from '../dist/storybook.js';
import { expandSurfaceVariants } from '../dist/runner.js';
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

test('a story id with non-ASCII letters or an emoji is a capture key as Storybook wrote it', () => {
  const ids = ['größe-кнопка--default', '🎨-foundations-café--default', 'example-button--primary'];
  withBuild({ v: 5, entries: Object.fromEntries(ids.map((id) => [id, story(id, 'T', 'N')])) }, (cwd) =>
    assert.deepEqual(
      storybookSurfaces({ cwd }).surfaces.map((s) => s.key),
      [...ids].sort(),
    ),
  );
});

test('U+3000 and U+00A0, which Storybook keeps in ids, are accepted; ASCII space, tab and newline are not', () => {
  for (const id of ['a\u3000b--c', 'a\u00a0b--c'])
    withBuild({ v: 5, entries: { [id]: story(id, 'T', 'N') } }, (cwd) =>
      assert.deepEqual(
        storybookSurfaces({ cwd }).surfaces.map((s) => s.key),
        [id],
      ),
    );
  for (const [id, reason] of [
    ['a b--c', 'contains whitespace'],
    ['a\tb--c', 'contains a control character'],
    ['a\nb--c', 'contains a control character'],
  ])
    withBuild({ v: 5, entries: { [id]: story(id, 'T', 'N') } }, (cwd) =>
      assert.throws(() => storybookSurfaces({ cwd }), new RegExp(`cannot name a capture file: it ${reason}`)),
    );
});

test('the style blocks are cut from the original string, whatever letters stand before them', () => {
  // `İ` lower-cases to two code units; positions taken from a lower-cased copy would shift.
  assert.deepEqual(styleBlocks('İİİ<style>abc{}</style>'), ['abc{}']);
  assert.deepEqual(styleBlocks('İ<STYLE>x{}</STYLE>İ<style >y{}</style>'), ['x{}', 'y{}']);
});

test('an id that is unsafe as a file name or URL part fails, says why, and names both ways out', () => {
  const unsafe = [
    ['a/b--c', 'contains a path separator'],
    ['a\\b--c', 'contains a path separator'],
    ['..', "contains '..' or is a dot name"],
    ['a..b--c', "contains '..' or is a dot name"],
    ['a\u0000b--c', 'contains a control character'],
    ['a\nb--c', 'contains a control character'],
    ['a b--c', 'contains whitespace'],
    ['-a--b', 'starts with a hyphen or a dot'],
    ['.a--b', 'starts with a hyphen or a dot'],
    ['a--b.', 'ends with a dot'],
    ['a:b--c', 'contains a character file systems do not allow'],
    ['__proto__', 'is a reserved JavaScript name'],
    ['constructor', 'is a reserved JavaScript name'],
    [`${'a'.repeat(240)}--b`, 'is too long for a file name'],
  ];
  for (const [id, reason] of unsafe) {
    withBuild({ v: 5, entries: { ok: story('ok', 'T', 'N'), [id]: story(id, 'T', 'N') } }, (cwd) => {
      assert.throws(
        () => storybookSurfaces({ cwd }),
        (error) =>
          error.message.includes(`story id ${JSON.stringify(id)} cannot name a capture file: it ${reason}`) &&
          error.message.includes('Rename the story') &&
          error.message.includes(`exclude: { ${JSON.stringify(id)}: 'why' }`),
        JSON.stringify(id),
      );
      // Excluded, the same id is never checked: the run goes on without it.
      const result = storybookSurfaces({ cwd, exclude: { [id]: 'unsafe name' } });
      assert.deepEqual(
        result.surfaces.map((s) => s.key),
        ['ok'],
        JSON.stringify(id),
      );
      assert.ok(result.expected.includes(id));
    });
  }
});

test('two ids that one case-insensitive file system would merge fail and name both', () => {
  withBuild({ v: 5, entries: { 'A--b': story('A--b', 'T', 'N'), 'a--b': story('a--b', 'T', 'N') } }, (cwd) => {
    assert.throws(() => storybookSurfaces({ cwd }), /story ids "A--b" and "a--b" would share one capture file name/);
    assert.equal(storybookSurfaces({ cwd, exclude: { 'a--b': 'duplicate' } }).surfaces.length, 1);
  });
  // The same letters in two Unicode forms (composed and decomposed é) are one name on macOS.
  const composed = 'caf\u00e9--x';
  const decomposed = 'cafe\u0301--x';
  withBuild(
    { v: 5, entries: { [composed]: story(composed, 'T', 'N'), [decomposed]: story(decomposed, 'T', 'N') } },
    (cwd) => assert.throws(() => storybookSurfaces({ cwd }), /would share one capture file name/),
  );
});

test('widths: [] fails instead of falling through to widths detected from the page', () => {
  withBuild(INDEX, (cwd) =>
    assert.throws(
      () => storybookSurfaces({ cwd, widths: [] }),
      /StyleProof Storybook: widths is empty\. Give at least one width, such as widths: \[1280\], or leave the option out for 1280\./,
    ),
  );
});

test('a title or name that is not text fails with a StyleProof message, not a raw error', () => {
  const odd = { toString: 1 };
  for (const field of ['title', 'name'])
    withBuild({ v: 5, entries: { 'a--b': { ...story('a--b', 'T', 'N'), [field]: odd } } }, (cwd) =>
      assert.throws(
        () => storybookSurfaces({ cwd }),
        new RegExp(`^Error: StyleProof Storybook: .*entry 'a--b' has a ${field} that is not text`),
      ),
    );
});

test('the style blocks of iframe.html are found in one pass, even in a crafted file', () => {
  assert.deepEqual(styleBlocks('<STYLE media="x"> a {} </style><styles>no</styles><style>b{}</style>'), [
    'a {}',
    'b{}',
  ]);
  // A synchronous scan blocks the event loop, so a test timeout could never fire: time it instead.
  // 200,000 unclosed `<style` openings took over 100 s with the regular expression this replaced.
  const started = performance.now();
  assert.deepEqual(styleBlocks('<style'.repeat(200_000)), []);
  assert.deepEqual(styleBlocks(`<style>${'<style'.repeat(200_000)}`), []);
  const ms = performance.now() - started;
  assert.ok(ms < 2_000, `the scan took ${Math.round(ms)} ms`);
});

test('a build whose project.json names a Storybook before 8.5 fails once, at the start', () => {
  const { root, dir } = build(INDEX);
  try {
    const project = (version) =>
      fs.writeFileSync(
        path.join(dir, 'project.json'),
        JSON.stringify({ storybookPackages: { storybook: { version } } }),
      );
    for (const version of ['8.4.7', 'v8.4.7', '8.4', '8.0.0', '7.6.24']) {
      project(version);
      assert.throws(
        () => storybookSurfaces({ cwd: root }),
        (error) =>
          error.message ===
          `StyleProof Storybook: this build was made by Storybook ${version} (its project.json says so), which does not ` +
            `send the signal StyleProof waits for when a story has finished. ${STORYBOOK_SUPPORT}`,
        version,
      );
    }
    project('0.0.0-pr-123-sha-abc');
    assert.throws(() => storybookSurfaces({ cwd: root }), /canary build/);
    for (const version of ['8.5.0', '8.6.19', '11.0.4', 'next']) {
      project(version);
      assert.equal(storybookSurfaces({ cwd: root }).surfaces.length, 2, version);
    }
    fs.writeFileSync(path.join(dir, 'project.json'), '{ not json');
    assert.equal(storybookSurfaces({ cwd: root }).surfaces.length, 2, 'an unreadable project.json is not a guess');
  } finally {
    rmTmp(root);
  }
});

test('every story carries the timeout reason, and a variant keeps it and the frame CSS', () => {
  withBuild(INDEX, (cwd) => {
    const [surface] = storybookSurfaces({ cwd }).surfaces;
    assert.match(surface.timeoutHint, /^Storybook never signalled that this story finished\./);
    const [variant] = expandSurfaceVariants({ ...surface, variants: [{ key: 'open', go: async () => {} }] }).filter(
      (s) => s.key.endsWith('-open'),
    );
    assert.equal(variant.timeoutHint, surface.timeoutHint);
    assert.deepEqual(variant.frameCss, surface.frameCss);
  });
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
          'broken--never-finishes',
          'broken--play-throws',
          'broken--render-throws',
          'example-badge--default',
          'example-button--primary',
          'example-button--secondary',
          'example-card--collapsed',
          'example-card--expanded',
          'example-dialog--open',
          'größe-кнопка--default',
          'grüße-кнопка--default',
          '🎨-foundations-café--default',
        ],
        version,
      );
      assert.equal(result.surfaces[0].frameCss?.length, 1, version);
    }
  } finally {
    rmTmp(root);
  }
});

test('rejects invalid widths and empty story ids before opening the browser', () => {
  withBuild(INDEX, (cwd) => {
    for (const widths of [[0], [-1], [1.5], ['1280'], [1280, NaN], '1280']) {
      assert.throws(() => storybookSurfaces({ cwd, widths }), /positive whole numbers/);
    }
  });
  withBuild({ v: 5, entries: { '': story('', 'Invalid', 'Empty') } }, (cwd) => {
    assert.throws(() => storybookSurfaces({ cwd }), /is empty/);
  });
});
