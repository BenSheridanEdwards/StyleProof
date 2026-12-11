import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { defineStyleMapCapture, diffStyleMapDirs, generateStyleMapReport, loadStyleMap } from '../dist/index.js';
import { storybookSurfaces } from '../dist/storybook.js';
import { captureSurface } from '../dist/runner/surface-capture.js';
import { cropStem } from '../dist/report/png.js';
import { resolveSettings } from '../dist/runner/settings.js';
// @ts-expect-error -- untyped bin module: the static server the generated server command runs.
import { serveStatic } from '../bin/styleproof-serve.mjs';
// @ts-expect-error -- untyped test helper module.
import { STORYBOOK_VERSIONS, unpackStorybook } from './helpers/storybook-fixture.mjs';

// Storybook mode against real Storybook builds (test/fixtures/storybook, recorded by
// scripts/build-storybook-fixtures.mjs from test/fixtures/storybook/project): every
// story is one surface, a broken story fails by name, the maps hold only the story's
// own elements, and a Storybook upgrade alone changes nothing.
test.describe.configure({ mode: 'serial' });

// Every process that loads this file makes the folder (Playwright's runner loads it too, to list
// the tests, and runs no hook there), so each removes its own on exit.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-storybook-e2e-'));
process.on('exit', () => fs.rmSync(work, { recursive: true, force: true }));

const [newest, older] = STORYBOOK_VERSIONS as string[];
const builds: Record<string, string> = Object.fromEntries(
  STORYBOOK_VERSIONS.map((version: string) => [version, unpackStorybook(version, work)]),
);

function copyBuild(from: string, name: string, edit: (dir: string) => void): string {
  const dir = path.join(work, name);
  fs.cpSync(from, dir, { recursive: true });
  edit(dir);
  return dir;
}
const editIndex = (dir: string, change: (entries: Record<string, Record<string, unknown>>) => void) => {
  const file = path.join(dir, 'index.json');
  const index = JSON.parse(fs.readFileSync(file, 'utf8'));
  change(index.entries);
  fs.writeFileSync(file, JSON.stringify(index));
};

// The primary button's background changes in the served stylesheet: the button is rendered by
// the Button Primary story, both Card stories and the Größe/Кнопка story, and by no other.
const changed = copyBuild(builds[newest], 'changed', (dir) => {
  const assets = path.join(dir, 'assets');
  const css = fs
    .readdirSync(assets)
    .find(
      (name) =>
        name.endsWith('.css') && fs.readFileSync(path.join(assets, name), 'utf8').includes('.fx-button--primary{'),
    );
  if (!css) throw new Error('fixture stylesheet not found');
  const file = path.join(assets, css);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('background:#1e5ac8', 'background:#c8285a'));
});
// The same build before the Badge story existed.
const withoutBadge = copyBuild(builds[newest], 'without-badge', (dir) =>
  editIndex(dir, (entries) => delete entries['example-badge--default']),
);
// Per version, an index that lists a story the build does not have.
const stale: Record<string, string> = Object.fromEntries(
  STORYBOOK_VERSIONS.map((version: string) => [
    version,
    copyBuild(builds[version], `stale-${version}`, (dir) =>
      editIndex(dir, (entries) => {
        entries['example-button--ghost'] = {
          ...entries['example-button--primary'],
          id: 'example-button--ghost',
          name: 'Ghost',
        };
      }),
    ),
  ]),
);

const servedDirs = [...Object.values(builds), changed, withoutBadge, ...Object.values(stale), work];
const servers = await Promise.all(servedDirs.map((dir) => serveStatic(dir)));
test.afterAll(() => servers.forEach((server) => server.close()));
const origin = (dir: string) => `http://127.0.0.1:${(servers[servedDirs.indexOf(dir)].address() as AddressInfo).port}`;

const BROKEN = {
  'broken--render-throws': 'fails on purpose, tested below',
  'broken--play-throws': 'fails on purpose, tested below',
  'broken--never-finishes': 'never finishes on purpose, tested below',
};
const PASSING = [
  'example-badge--default',
  'example-button--primary',
  'example-button--secondary',
  'example-card--collapsed',
  'example-card--expanded',
  'example-dialog--open',
  // Storybook keeps non-ASCII letters in ids.
  'größe-кнопка--default',
  'grüße-кнопка--default',
  '🎨-foundations-café--default',
];

function capture(label: string, staticDir: string) {
  test.describe(label, () => {
    test.use({ baseURL: origin(staticDir) });
    defineStyleMapCapture({
      ...storybookSurfaces({ staticDir, exclude: BROKEN }),
      baseDir: work,
      dir: label,
      parallel: false,
      captureReach: true,
      inventory: true,
    });
  });
}
for (const version of STORYBOOK_VERSIONS) capture(`storybook-${version}`, builds[version]);
capture('changed', changed);
capture('without-badge', withoutBadge);

const mapsIn = (label: string) =>
  fs
    .readdirSync(path.join(work, label))
    .filter((name) => name.endsWith('.json.gz'))
    .sort();
const mapOf = (label: string, key: string) => loadStyleMap(path.join(work, label, `${key}@1280.json.gz`));

test('every story is one capture at 1280; docs pages and excluded stories are left out', () => {
  for (const version of STORYBOOK_VERSIONS) {
    expect(mapsIn(`storybook-${version}`), version).toEqual(PASSING.map((key) => `${key}@1280.json.gz`).sort());
  }
});

test('a story whose id has non-ASCII letters or an emoji is captured like any other', () => {
  for (const version of STORYBOOK_VERSIONS) {
    const texts = (key: string) => Object.values(mapOf(`storybook-${version}`, key).elements).map((e) => e.text);
    expect(texts('größe-кнопка--default'), version).toContain('Größe');
    expect(texts('🎨-foundations-café--default'), version).toContain('Café');
  }
});

test("each map holds the story's own elements and none of Storybook's", () => {
  for (const version of STORYBOOK_VERSIONS) {
    const label = `storybook-${version}`;
    const button = mapOf(label, 'example-button--primary');
    expect(
      Object.values(button.elements).map((element) => `${element.tag}.${element.cls}`),
      version,
    ).toEqual(['html.', `body.${button.elements.body.cls}`, 'div.', 'button.fx-button fx-button--primary']);
    for (const key of PASSING) {
      const storybookOwn = Object.entries(mapOf(label, key).elements).filter(
        ([elementPath, element]) => elementPath !== 'body' && /(^|\s)sb-/.test(element.cls),
      );
      expect(storybookOwn, `${version} ${key}`).toEqual([]);
    }
    // The dialog mounts on body, outside the story root, and is still the story's.
    const dialog = Object.entries(mapOf(label, 'example-dialog--open').elements).find(([, element]) =>
      element.cls.includes('fx-dialog'),
    );
    expect(dialog?.[0], version).toMatch(/^body > div:sp-key\(\w+\)$/);
  }
});

test('the capture waits for the play function', () => {
  for (const version of STORYBOOK_VERSIONS) {
    const texts = Object.values(mapOf(`storybook-${version}`, 'example-card--expanded').elements).map((e) => e.text);
    expect(texts, version).toContain('More about this card.');
    expect(texts, version).toContain('Less');
  }
});

test('every capture records which served CSS rules it matched', () => {
  for (const label of [...STORYBOOK_VERSIONS.map((version: string) => `storybook-${version}`), 'changed']) {
    for (const file of mapsIn(label)) {
      const { reach } = loadStyleMap(path.join(work, label, file));
      expect([reach?.scope, reach?.unknown], `${label} ${file}`).toEqual(['compared', undefined]);
    }
  }
});

test(`a Storybook upgrade (${older} to ${newest}) with no component change reports no change`, () => {
  const result = diffStyleMapDirs(path.join(work, `storybook-${older}`), path.join(work, `storybook-${newest}`), {
    includeStructure: true,
  });
  expect(result.counts).toEqual({ dom: 0, style: 0, state: 0 });
  expect(result.compared).toBe(PASSING.length);
  expect(result.surfaces.filter((surface) => surface.findings.length || surface.missing)).toEqual([]);
});

test('a component style change is reported on the stories that render it and on no other', () => {
  const before = path.join(work, `storybook-${newest}`);
  const after = path.join(work, 'changed');
  const result = diffStyleMapDirs(before, after);
  const changedSurfaces = result.surfaces
    .filter((surface) => surface.findings.length > 0)
    .map((surface) => surface.surface)
    .sort();
  expect(changedSurfaces).toEqual([
    'example-button--primary@1280',
    'example-card--collapsed@1280',
    'example-card--expanded@1280',
    'größe-кнопка--default@1280',
    'grüße-кнопка--default@1280',
  ]);
  const report = generateStyleMapReport({
    beforeDir: before,
    afterDir: after,
    outDir: path.join(work, 'report-changed'),
  });
  const md = fs.readFileSync(report.reportMdPath, 'utf8');
  expect(md).toContain('1 changed CSS rule');
  expect(md).not.toContain('served CSS reach is unknown');
});

test('two stories whose ids differ only in non-ASCII letters each get their own image files', () => {
  // The two stories' real captures, alone, so the one colour change shows a pair for each.
  const stories = ['größe-кнопка--default@1280', 'grüße-кнопка--default@1280'];
  const only = (from: string, name: string) => {
    const dir = path.join(work, name);
    fs.mkdirSync(dir, { recursive: true });
    for (const file of fs.readdirSync(from))
      if (stories.some((surface) => file.startsWith(`${surface}.`)))
        fs.copyFileSync(path.join(from, file), path.join(dir, file));
    return dir;
  };
  const out = path.join(work, 'report-two');
  generateStyleMapReport({
    beforeDir: only(path.join(work, `storybook-${newest}`), 'two-before'),
    afterDir: only(path.join(work, 'changed'), 'two-after'),
    outDir: out,
  });
  const html = fs.readFileSync(path.join(out, 'report.html'), 'utf8');
  const crops = fs.readdirSync(path.join(out, 'crops'));
  const filesOf = stories.map((surface) => {
    const stem = cropStem(surface, '').slice('crops/'.length, -1);
    const own = crops.filter((file) => file.startsWith(`${stem}-`));
    return { surface, stem, own };
  });
  expect(filesOf[0].stem).not.toBe(filesOf[1].stem);
  for (const { surface, stem, own } of filesOf) {
    // Its whole page (before and after) and its own crop pair, each linked from report.html.
    expect(own, surface).toEqual(expect.arrayContaining([`${stem}-page-base.png`, `${stem}-page-head.png`]));
    expect(own.filter((file) => /-\d+-(?:before|after)\.png$/.test(file)).length, surface).toBe(2);
    // report.md links its pair and Where map; report.html, self-contained, inlines its pair and whole page.
    const md = fs.readFileSync(path.join(out, 'report.md'), 'utf8');
    const inlined = (file: string) => html.includes(fs.readFileSync(path.join(out, 'crops', file)).toString('base64'));
    for (const file of own.filter((name) => !name.includes('-page-')))
      expect(md, `${surface} ${file}`).toContain(`crops/${file}`);
    for (const file of own.filter((name) => !name.endsWith('-where.png')))
      expect(inlined(file), `${surface} ${file}`).toBe(true);
  }
  // Each whole page shows its own story: the labels differ, so the images do.
  const pageOf = (i: number) => fs.readFileSync(path.join(out, 'crops', `${filesOf[i].stem}-page-head.png`));
  expect(pageOf(0)).not.toEqual(pageOf(1));
});

test('a story added in the pull request is a new surface; a removed story is reported as removed', () => {
  const full = path.join(work, `storybook-${newest}`);
  const trimmed = path.join(work, 'without-badge');
  const added = generateStyleMapReport({ beforeDir: trimmed, afterDir: full, outDir: path.join(work, 'report-added') });
  expect(fs.readFileSync(added.reportMdPath, 'utf8')).toContain(
    '🆕 **1 new surface** with no baseline to compare: `example-badge--default @ 1280`',
  );
  const removed = generateStyleMapReport({
    beforeDir: full,
    afterDir: trimmed,
    outDir: path.join(work, 'report-removed'),
  });
  expect(fs.readFileSync(removed.reportMdPath, 'utf8')).toContain(
    '🗑️ **1 removed surface** — in the baseline, not captured on head: `example-badge--default @ 1280`',
  );
});

for (const version of STORYBOOK_VERSIONS) {
  test.describe(`a broken story fails with its name (Storybook ${version})`, () => {
    // The stale copy serves the same build, with one extra index entry.
    test.use({ baseURL: origin(stale[version]) });
    const surface = (key: string) =>
      storybookSurfaces({ staticDir: stale[version] }).surfaces.find((s) => s.key === key)!;
    test('a story whose render throws', async ({ page }) => {
      await expect(surface('broken--render-throws').go(page)).rejects.toThrow(
        "story 'broken--render-throws' (Broken › Render Throws) showed Storybook's error page: fixture render failure",
      );
    });
    test('a story whose play function throws', async ({ page }) => {
      await expect(surface('broken--play-throws').go(page)).rejects.toThrow(
        "the play function of story 'broken--play-throws' (Broken › Play Throws) threw: fixture play failure",
      );
    });
    test('a story Storybook cannot find', async ({ page }) => {
      await expect(surface('example-button--ghost').go(page)).rejects.toThrow(
        "Storybook could not find story 'example-button--ghost' (Example/Button › Ghost)",
      );
    });
  });
}

test.describe('basePath serves a build from a sub-path', () => {
  test.use({ baseURL: origin(work) });
  test('a story opens under the base path', async ({ page }) => {
    const { surfaces } = storybookSurfaces({ staticDir: builds[newest], basePath: `/storybook-${newest}/` });
    await surfaces.find((s) => s.key === 'example-button--primary')!.go(page);
    expect(new URL(page.url()).pathname).toBe(`/storybook-${newest}/iframe.html`);
    await expect(page.locator('#storybook-root button')).toHaveText('Save');
  });
});

for (const version of STORYBOOK_VERSIONS) {
  test.describe(`a story that never finishes times out with Storybook's reason (Storybook ${version})`, () => {
    test.use({ baseURL: origin(builds[version]) });
    test('the navigate timeout names the two likely causes', async ({ page, baseURL }) => {
      const surface = storybookSurfaces({ staticDir: builds[version] }).surfaces.find(
        (s) => s.key === 'broken--never-finishes',
      )!;
      const settings = resolveSettings({
        dir: `never-${version}`,
        baseDir: work,
        screenshots: false,
        selfCheck: false,
        navigateTimeoutMs: 3_000,
      });
      await expect(captureSurface(page, surface, 1280, settings, { index: 1, total: 1 }, baseURL)).rejects.toThrow(
        "surface 'broken--never-finishes@1280' timed out after 3.0s with the 'navigate' phase in flight — one stuck " +
          'surface must not silently consume the job budget. Storybook never signalled that this story finished. ' +
          'The likely causes: a Storybook older than 8.5, which does not send that signal, or a play function that never ends.',
      );
    });
  });
}
