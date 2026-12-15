import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { diffContentMaps, diffContentDirs, diffStyleMaps } from '../dist/diff.js';
import { generateStyleMapReport as generateStyleMapReportWithoutLayoutDefault } from '../dist/report.js';
import { reportCommentSummary } from '../dist/report-comment.js';
import { withLegacyReportLayout } from './with-legacy-report-layout.mjs';
import { makeMap, pairFixture, rmTmp, solidPng, tmpDirs, writeCapture } from './helpers.mjs';

const generateStyleMapReport = withLegacyReportLayout(generateStyleMapReportWithoutLayoutDefault);

// ------------------------------------------------------------- diffContentMaps

test('diffContentMaps reports an element whose own text changed', () => {
  const a = makeMap({
    elements: { 'body > p:nth-child(1)': { tag: 'p', cls: 'lead', text: 'Original demo copy' } },
  });
  const b = makeMap({
    elements: { 'body > p:nth-child(1)': { tag: 'p', cls: 'lead', text: 'Updated demo copy' } },
  });
  const changes = diffContentMaps(a, b);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].kind, 'text');
  assert.equal(changes[0].path, 'body > p:nth-child(1)');
  assert.equal(changes[0].before, 'Original demo copy');
  assert.equal(changes[0].after, 'Updated demo copy');
});

test('diffContentMaps is a no-op when neither side captured text (feature off)', () => {
  const a = makeMap({ elements: { 'body > p:nth-child(1)': { tag: 'p', style: { color: 'red' } } } });
  const b = makeMap({ elements: { 'body > p:nth-child(1)': { tag: 'p', style: { color: 'blue' } } } });
  assert.equal(diffContentMaps(a, b).length, 0);
});

test('diffContentMaps reports add/remove as advisory structure', () => {
  const a = makeMap({ elements: {} });
  const b = makeMap({ elements: { 'body > p:nth-child(1)': { tag: 'p', text: 'new paragraph' } } });
  assert.deepEqual(diffContentMaps(a, b), [
    {
      kind: 'structure',
      path: 'body > p:nth-child(1)',
      cls: '',
      change: 'added',
    },
  ]);
});

test('diffContentMaps skips text churn in a volatile (live) region', () => {
  const a = makeMap({ elements: { 'body > span:nth-child(1)': { tag: 'span', text: '2m ago' } } });
  const b = {
    ...makeMap({ elements: { 'body > span:nth-child(1)': { tag: 'span', text: '3m ago' } } }),
    volatile: ['body > span:nth-child(1)'],
  };
  assert.equal(diffContentMaps(a, b).length, 0);
});

// ------------------------------------------------------- separation from the gate

test('a text-only change produces NO computed-style findings (content stays off the gate)', () => {
  const a = makeMap({ elements: { 'body > p:nth-child(1)': { tag: 'p', text: 'before', style: { color: 'red' } } } });
  const b = makeMap({ elements: { 'body > p:nth-child(1)': { tag: 'p', text: 'after', style: { color: 'red' } } } });
  // The style certification is blind to text by design — only the content layer sees it.
  assert.equal(diffStyleMaps(a, b).length, 0);
  assert.equal(diffContentMaps(a, b).length, 1);
});

// -------------------------------------------------------------- diffContentDirs

test('diffContentDirs counts content changes across same-named surfaces', () => {
  const dirs = pairFixture({
    surface: 'landing@1280',
    before: makeMap({ elements: { 'body > p:nth-child(1)': { tag: 'p', text: 'one' } } }),
    after: makeMap({ elements: { 'body > p:nth-child(1)': { tag: 'p', text: 'two' } } }),
  });
  const res = diffContentDirs(dirs.beforeDir, dirs.afterDir);
  assert.equal(res.count, 1);
  assert.equal(res.surfaces[0].surface, 'landing@1280');
  rmTmp(dirs.root);
});

// ----------------------------------------------- report: opt-in, advisory, non-gating

test('generateStyleMapReport renders the content section only when includeContent is set', () => {
  const dirs = tmpDirs();
  const before = makeMap({
    elements: {
      'body > p:nth-child(1)': { tag: 'p', cls: 'lead', rect: [0, 0, 300, 40], text: 'Original demo copy' },
    },
  });
  const after = makeMap({
    elements: {
      'body > p:nth-child(1)': { tag: 'p', cls: 'lead', rect: [0, 0, 300, 40], text: 'Updated demo copy' },
    },
  });
  // The rendered text differs, so the screenshots must differ too — an identical
  // pair would (correctly) suppress the composite as pixel-identical.
  writeCapture(dirs.beforeDir, 'landing@1280', before, solidPng(400, 200));
  writeCapture(dirs.afterDir, 'landing@1280', after, solidPng(400, 200, [180, 180, 180]));

  // Default (off): no content section, content-only pair reads as identical.
  const off = generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: path.join(dirs.root, 'off'),
  });
  assert.equal(off.contentChanges, 0);
  assert.ok(!fs.readFileSync(off.reportMdPath, 'utf8').includes('Content changes'));

  // Opt-in: advisory section appears, with before/after text and a composite crop…
  const on = generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: path.join(dirs.root, 'on'),
    includeContent: true,
  });
  const md = fs.readFileSync(on.reportMdPath, 'utf8');
  assert.equal(on.contentChanges, 1);
  assert.ok(md.includes('## 📝 Content and structure changes (advisory)'));
  assert.ok(md.includes('Original demo copy'));
  assert.ok(md.includes('Updated demo copy'));
  const compositePath = path.join(dirs.root, 'on', 'crops', 'landing-1280-content-1-composite.png');
  assert.ok(fs.existsSync(compositePath));
  const composite = PNG.sync.read(fs.readFileSync(compositePath));
  assert.match(md, /◀ before {2}· {2}after ▶/, 'content direction lives in the markdown caption');
  const label = [139, 148, 158];
  let labelPixels = 0;
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < composite.width; x++) {
      const offset = (y * composite.width + x) * 4;
      if (
        composite.data[offset] === label[0] &&
        composite.data[offset + 1] === label[1] &&
        composite.data[offset + 2] === label[2]
      ) {
        labelPixels++;
      }
    }
  }
  assert.equal(labelPixels, 0, 'content composite has no in-image BEFORE/AFTER glyphs');

  // …and it NEVER gates: styles are identical, so the surface count and exit basis stay 0.
  assert.equal(on.changedSurfaces, 0);
  assert.equal(on.newSurfaces, 0);

  rmTmp(dirs.root);
});

// A tiny label at the edge of a wide control needs the shared control context,
// an outline, and a magnified view at every consumer width. The old leaf-centred
// 320px crop clips the adjacent control and writes only the composite.
test('content crops keep a shared control visible and magnify its changed label across widths', () => {
  const dirs = tmpDirs();
  const fill = (png, x, y, w, h, color) => {
    for (let py = y; py < y + h; py++) {
      for (let px = x; px < x + w; px++) {
        const offset = (py * png.width + px) * 4;
        png.data[offset] = color[0];
        png.data[offset + 1] = color[1];
        png.data[offset + 2] = color[2];
        png.data[offset + 3] = 255;
      }
    }
  };
  const screenshot = (width, labelColor) => {
    const png = PNG.sync.read(solidPng(width, 240, [245, 247, 250]));
    fill(png, 20, 40, 400, 80, [30, 41, 59]);
    fill(png, 40, 60, 96, 40, [16, 185, 129]);
    fill(png, 360, 70, 40, 16, labelColor);
    return PNG.sync.write(png);
  };
  const map = (width, text) =>
    makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, width, 240] },
        'body > main:nth-child(1)': { tag: 'main', cls: 'page', rect: [0, 0, width, 240] },
        'body > main:nth-child(1) > div:nth-child(1)': {
          tag: 'div',
          cls: 'control',
          rect: [20, 40, 400, 80],
        },
        'body > main:nth-child(1) > div:nth-child(1) > span:nth-child(2)': {
          tag: 'span',
          cls: 'label',
          rect: [360, 70, 40, 16],
          text,
        },
      },
    });

  for (const width of [480, 900, 1440]) {
    const surface = `workflow@${width}`;
    writeCapture(dirs.beforeDir, surface, map(width, 'Old'), screenshot(width, [239, 68, 68]));
    writeCapture(dirs.afterDir, surface, map(width, 'New'), screenshot(width, [59, 130, 246]));
  }

  const result = generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: path.join(dirs.root, 'out'),
    includeContent: true,
  });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  assert.equal(result.contentChanges, 3);
  assert.match(md, /magnified \d+×.*content change too small to read at 1:1/);

  for (const width of [480, 900, 1440]) {
    const prefix = `workflow-${width}-content-`;
    const crops = fs.readdirSync(path.join(dirs.root, 'out', 'crops')).filter((name) => name.startsWith(prefix));
    const compositeName = crops.find((name) => name.endsWith('-composite.png'));
    const annotatedName = crops.find((name) => name.endsWith('-annotated.png'));
    const zoomName = crops.find((name) => name.endsWith('-zoom.png'));
    assert.ok(compositeName, `${width}px writes contextual composite evidence`);
    assert.ok(annotatedName, `${width}px writes outlined evidence`);
    assert.ok(zoomName, `${width}px writes magnified evidence`);

    const composite = PNG.sync.read(fs.readFileSync(path.join(dirs.root, 'out', 'crops', compositeName)));
    assert.equal(composite.width, 916, `${width}px retains the full 400px control plus padding on both sides`);
    let adjacentControlPixels = 0;
    for (let i = 0; i < composite.data.length; i += 4) {
      if (composite.data[i] === 16 && composite.data[i + 1] === 185 && composite.data[i + 2] === 129) {
        adjacentControlPixels++;
      }
    }
    assert.ok(adjacentControlPixels >= 96 * 40 * 2, `${width}px retains the adjacent control on both sides`);

    const annotated = PNG.sync.read(fs.readFileSync(path.join(dirs.root, 'out', 'crops', annotatedName)));
    const highlights = [0, 0];
    for (let y = 0; y < annotated.height; y++) {
      for (let x = 0; x < annotated.width; x++) {
        const offset = (y * annotated.width + x) * 4;
        if (annotated.data[offset] !== 255 || annotated.data[offset + 1] !== 0 || annotated.data[offset + 2] !== 200)
          continue;
        highlights[x < annotated.width / 2 ? 0 : 1]++;
      }
    }
    assert.ok(highlights[0] > 0, `${width}px outlines changed content before`);
    assert.ok(highlights[1] > 0, `${width}px outlines changed content after`);
  }

  const customOut = path.join(dirs.root, 'custom-options');
  generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: customOut,
    includeContent: true,
    pad: 20,
    minWidth: 100,
    minHeight: 60,
    maxHeight: 120,
    zoomBelow: 0,
  });
  const customCrops = fs.readdirSync(path.join(customOut, 'crops'));
  for (const width of [480, 900, 1440]) {
    const name = customCrops.find(
      (candidate) => candidate.startsWith(`workflow-${width}-content-`) && candidate.endsWith('-composite.png'),
    );
    assert.ok(name, `${width}px writes evidence with custom crop options`);
    const crop = PNG.sync.read(fs.readFileSync(path.join(customOut, 'crops', name)));
    assert.equal(crop.width, 948, `${width}px applies the configured 20px context padding`);
    assert.equal(crop.height, 160, `${width}px obeys the configured 120px maximum panel height`);
  }
  assert.ok(!customCrops.some((name) => name.endsWith('-zoom.png')), 'zoomBelow=0 keeps magnification disabled');

  rmTmp(dirs.root);
});

test('content structure crops highlight additions and removals only where each element exists', () => {
  const dirs = tmpDirs();
  const basePng = PNG.sync.read(solidPng(500, 240, [245, 247, 250]));
  const headPng = PNG.sync.read(solidPng(500, 240, [245, 247, 250]));
  const paint = (png, x, color) => {
    for (let y = 65; y < 85; y++) {
      for (let px = x; px < x + 70; px++) {
        const offset = (y * png.width + px) * 4;
        png.data[offset] = color[0];
        png.data[offset + 1] = color[1];
        png.data[offset + 2] = color[2];
      }
    }
  };
  paint(basePng, 40, [239, 68, 68]);
  paint(headPng, 330, [59, 130, 246]);
  const common = {
    body: { tag: 'body', rect: [0, 0, 500, 240] },
    'body > main:nth-child(1)': { tag: 'main', rect: [0, 0, 500, 240] },
    'body > main:nth-child(1) > div:nth-child(1)': { tag: 'div', cls: 'control', rect: [20, 40, 400, 80] },
  };
  const before = makeMap({
    elements: {
      ...common,
      'body > main:nth-child(1) > div:nth-child(1) > button:sp-key(removed)': {
        tag: 'button',
        cls: 'removed',
        rect: [40, 65, 70, 20],
        text: 'Remove',
      },
    },
  });
  const after = makeMap({
    elements: {
      ...common,
      'body > main:nth-child(1) > div:nth-child(1) > span:sp-key(added)': {
        tag: 'span',
        cls: 'added',
        rect: [330, 65, 70, 20],
        text: 'Add',
      },
    },
  });
  writeCapture(dirs.beforeDir, 'structure@500', before, PNG.sync.write(basePng));
  writeCapture(dirs.afterDir, 'structure@500', after, PNG.sync.write(headPng));
  generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: dirs.outDir,
    includeContent: true,
  });

  const annotations = fs
    .readdirSync(path.join(dirs.outDir, 'crops'))
    .filter((name) => name.endsWith('-annotated.png'))
    .map((name) => PNG.sync.read(fs.readFileSync(path.join(dirs.outDir, 'crops', name))))
    .map((png) => {
      const bySide = [0, 0];
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          const offset = (y * png.width + x) * 4;
          if (png.data[offset] === 255 && png.data[offset + 1] === 0 && png.data[offset + 2] === 200) {
            bySide[x < png.width / 2 ? 0 : 1]++;
          }
        }
      }
      return bySide;
    });
  assert.equal(annotations.length, 2);
  assert.ok(
    annotations.some(([before, after]) => before > 0 && after === 0),
    'removal is outlined only before',
  );
  assert.ok(
    annotations.some(([before, after]) => before === 0 && after > 0),
    'addition is outlined only after',
  );
  rmTmp(dirs.root);
});

test('one-sided crops ignore unrelated elements occupying added paths and ancestor paths', () => {
  const dirs = pairFixture({
    surface: 'path-collision@500',
    before: makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 500, 240] },
        'body > div:nth-child(1)': { tag: 'div', cls: 'collision', ownTextLength: 0, rect: [20, 40, 400, 80] },
      },
    }),
    after: makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 500, 240] },
        'body > div:nth-child(1)': { tag: 'div', cls: 'collision', ownTextLength: 0, rect: [330, 65, 70, 20] },
        'body > div:nth-child(1) > button:nth-child(1)': {
          tag: 'button',
          cls: 'scope-option',
          rect: [350, 67, 30, 16],
        },
        'body > div:nth-child(2)': { tag: 'div', cls: 'collision', ownTextLength: 0, rect: [20, 40, 400, 80] },
      },
    }),
    beforePng: solidPng(500, 240, [239, 68, 68]),
    afterPng: solidPng(500, 240, [59, 130, 246]),
  });
  generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: dirs.outDir,
    includeContent: true,
    zoomBelow: 0,
  });

  const cropDir = path.join(dirs.outDir, 'crops');
  const cropNames = fs.readdirSync(cropDir);
  const names = cropNames.filter((name) => name.endsWith('-annotated.png'));
  const composites = cropNames.filter((name) => name.endsWith('-composite.png'));
  assert.equal(names.length, 1, 'the shifted same-metadata sibling is not reported as a second addition');
  assert.equal(composites.length, 1);
  assert.deepEqual(
    composites.map((name) => PNG.sync.read(fs.readFileSync(path.join(cropDir, name))).width),
    [708],
  );
  for (const name of names) {
    const png = PNG.sync.read(fs.readFileSync(path.join(cropDir, name)));
    const highlights = [0, 0];
    for (let y = 0; y < png.height; y++) {
      for (let x = 0; x < png.width; x++) {
        const offset = (y * png.width + x) * 4;
        if (png.data[offset] === 255 && png.data[offset + 1] === 0 && png.data[offset + 2] === 200) {
          highlights[x < png.width / 2 ? 0 : 1]++;
        }
      }
    }
    assert.deepEqual(
      highlights.map((count) => count > 0),
      [false, true],
    );
  }
  rmTmp(dirs.root);
});

test('shifted text changes annotate both corresponding sides instead of the reused raw path', () => {
  const dirs = pairFixture({
    surface: 'shifted-text@500',
    before: makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 500, 240] },
        'body > div:nth-child(1)': {
          tag: 'div',
          cls: 'label',
          ownTextLength: 3,
          text: 'Old',
          rect: [40, 65, 70, 20],
        },
      },
    }),
    after: makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 500, 240] },
        'body > div:nth-child(1)': {
          tag: 'div',
          cls: 'inserted',
          ownTextLength: 3,
          text: 'Add',
          rect: [330, 65, 70, 20],
        },
        'body > div:nth-child(2)': {
          tag: 'div',
          cls: 'label',
          ownTextLength: 3,
          text: 'New',
          rect: [40, 65, 70, 20],
        },
      },
    }),
    beforePng: solidPng(500, 240, [239, 68, 68]),
    afterPng: solidPng(500, 240, [59, 130, 246]),
  });
  generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: dirs.outDir,
    includeContent: true,
    zoomBelow: 0,
  });

  const cropDir = path.join(dirs.outDir, 'crops');
  const annotations = fs
    .readdirSync(cropDir)
    .filter((name) => name.endsWith('-annotated.png'))
    .map((name) => PNG.sync.read(fs.readFileSync(path.join(cropDir, name))))
    .map((png) => {
      const bySide = [0, 0];
      for (let y = 0; y < png.height; y++) {
        for (let x = 0; x < png.width; x++) {
          const offset = (y * png.width + x) * 4;
          if (png.data[offset] === 255 && png.data[offset + 1] === 0 && png.data[offset + 2] === 200) {
            bySide[x < png.width / 2 ? 0 : 1]++;
          }
        }
      }
      return bySide.map((count) => count > 0);
    });
  assert.ok(
    annotations.some(([before, after]) => before && after),
    'the shifted text change is outlined on both sides',
  );
  rmTmp(dirs.root);
});

test('one-sided annotations preserve a removed element displaced by a shifted sibling', () => {
  const dirs = pairFixture({
    surface: 'removal-collision@500',
    before: makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 500, 240] },
        'body > div:nth-child(1)': {
          tag: 'div',
          cls: 'collision',
          ownTextLength: 0,
          rect: [330, 65, 70, 20],
        },
        'body > div:nth-child(1) > button:nth-child(1)': {
          tag: 'button',
          cls: 'removed__button',
          ownTextLength: 6,
          text: 'Nested',
          rect: [350, 67, 30, 16],
        },
        'body > div:nth-child(2)': {
          tag: 'div',
          cls: 'collision',
          ownTextLength: 0,
          rect: [20, 40, 400, 80],
        },
      },
    }),
    after: makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 500, 240] },
        'body > div:nth-child(1)': {
          tag: 'div',
          cls: 'collision',
          ownTextLength: 0,
          rect: [20, 40, 400, 80],
        },
      },
    }),
    beforePng: solidPng(500, 240, [239, 68, 68]),
    afterPng: solidPng(500, 240, [59, 130, 246]),
  });
  const result = generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: dirs.outDir,
    includeContent: true,
    zoomBelow: 0,
  });

  assert.equal(result.contentChanges, 1, 'the shifted same-metadata sibling is not reported as a second removal');
  const cropDir = path.join(dirs.outDir, 'crops');
  const names = fs.readdirSync(cropDir).filter((name) => name.endsWith('-annotated.png'));
  assert.equal(names.length, 1);
  const compositeName = fs.readdirSync(cropDir).find((name) => name.endsWith('-composite.png'));
  assert.ok(compositeName);
  assert.equal(PNG.sync.read(fs.readFileSync(path.join(cropDir, compositeName))).width, 708);
  const png = PNG.sync.read(fs.readFileSync(path.join(cropDir, names[0])));
  const highlights = [0, 0];
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const offset = (y * png.width + x) * 4;
      if (png.data[offset] === 255 && png.data[offset + 1] === 0 && png.data[offset + 2] === 200) {
        highlights[x < png.width / 2 ? 0 : 1]++;
      }
    }
  }
  assert.deepEqual(
    highlights.map((count) => count > 0),
    [true, false],
  );
  rmTmp(dirs.root);
});

test('maxCrops bounds advisory content image sets without hiding textual findings', () => {
  const map = (prefix) =>
    makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 500, 240] },
        'body > span:nth-child(1)': { tag: 'span', cls: 'one', rect: [20, 30, 80, 20], text: `${prefix} one` },
        'body > span:nth-child(2)': { tag: 'span', cls: 'two', rect: [20, 90, 80, 20], text: `${prefix} two` },
        'body > span:nth-child(3)': { tag: 'span', cls: 'three', rect: [20, 150, 80, 20], text: `${prefix} three` },
      },
    });
  const dirs = pairFixture({
    surface: 'crop-budget@500',
    before: map('Old'),
    after: map('New'),
    beforePng: solidPng(500, 240, [239, 68, 68]),
    afterPng: solidPng(500, 240, [59, 130, 246]),
  });
  const result = generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: dirs.outDir,
    includeContent: true,
    maxCrops: 1,
    zoomBelow: 0,
  });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  const names = fs.readdirSync(path.join(dirs.outDir, 'crops')).sort();
  assert.equal(result.contentChanges, 3);
  assert.equal(names.filter((name) => name.endsWith('-composite.png')).length, 1);
  assert.equal(names.filter((name) => name.endsWith('-annotated.png')).length, 1);
  assert.match(md, /Old one/);
  assert.match(md, /Old two/);
  assert.match(md, /Old three/);
  // #971: the two uncropped entries say why they have no crop.
  assert.equal(md.split('_Crop omitted: this surface reached the `--max-crops` limit (1).').length - 1, 2);
  rmTmp(dirs.root);
});

// #971: five visible additions on each of two surfaces (distinct classes, so nothing is Global chrome).
function twoSurfaceAdditions(opts = {}) {
  const dirs = tmpDirs();
  ['first@500', 'second@500'].forEach((surface, s) => {
    const body = { body: { tag: 'body', rect: [0, 0, 500, 240] } };
    const added = {};
    for (let k = 1; k <= 5; k++) {
      added[`body > section:nth-child(${k})`] = {
        tag: 'section',
        cls: `card-${s}-${k}`,
        rect: [10 + (k - 1) * 95, 60, 80, 80],
      };
    }
    writeCapture(dirs.beforeDir, surface, makeMap({ elements: body }), solidPng(500, 240));
    writeCapture(
      dirs.afterDir,
      surface,
      makeMap({ elements: { ...body, ...added } }),
      solidPng(500, 240, [59, 130, 246]),
    );
  });
  const result = generateStyleMapReport({ ...dirs, includeContent: true, zoomBelow: 0, ...opts });
  const composites = fs.readdirSync(path.join(dirs.outDir, 'crops')).filter((name) => name.endsWith('-composite.png'));
  return { dirs, result, composites, md: fs.readFileSync(result.reportMdPath, 'utf8') };
}

test('#971: maxCrops caps content crops per surface, so a later surface keeps its crops', () => {
  const { dirs, result, composites, md } = twoSurfaceAdditions();
  assert.equal(result.contentChanges, 10);
  assert.equal(result.comparison.reviewableCounts.dom, 10, 'every visible addition gates the check');
  assert.equal(composites.filter((name) => name.startsWith('first-500-')).length, 5);
  assert.equal(composites.filter((name) => name.startsWith('second-500-')).length, 5, 'the second surface keeps all 5');
  assert.equal(new Set(composites).size, 10, 'crop file names stay unique across the section');
  assert.doesNotMatch(md, /Crop omitted/);
  rmTmp(dirs.root);
});

test('#971: a content change past the per-surface crop cap carries an omission note, verdict unchanged', () => {
  const full = twoSurfaceAdditions();
  const capped = twoSurfaceAdditions({ maxCrops: 3 });
  assert.equal(capped.composites.length, 6, '3 crops on each surface');
  const note =
    '_Crop omitted: this surface reached the `--max-crops` limit (3). The change is still listed and counted._';
  for (const surface of ['first@500', 'second@500']) {
    const section = capped.md.split(`### \`${surface}\``)[1].split('\n### ')[0];
    assert.equal(section.split('element added').length - 1, 5, `${surface} still lists all 5 additions`);
    assert.equal(section.split(note).length - 1, 2, `${surface} names both uncropped additions`);
  }
  assert.deepEqual(capped.result.comparison.reviewableCounts, full.result.comparison.reviewableCounts);
  assert.equal(capped.result.comparison.hasReviewableEvidence, true);
  rmTmp(full.dirs.root);
  rmTmp(capped.dirs.root);
});

test('a capped report does not claim content artifacts when content comparison is disabled', () => {
  const map = makeMap({ elements: { body: { tag: 'body', rect: [0, 0, 320, 180] } } });
  const dirs = pairFixture({
    surface: 'content-disabled@320',
    before: map,
    after: map,
    beforePng: solidPng(320, 180),
    afterPng: solidPng(320, 180),
  });
  const result = generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: dirs.outDir,
    maxReportBytes: 0,
  });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  assert.doesNotMatch(md, /advisory content\/structure change/);
  assert.doesNotMatch(md, /full image evidence remains in the published report artifacts/);
  rmTmp(dirs.root);
});

test('content evidence obeys the existing report budget without dropping generated artifacts', () => {
  const fixture = (outDir) => {
    const map = (text) =>
      makeMap({
        elements: {
          body: { tag: 'body', rect: [0, 0, 480, 240] },
          'body > span:nth-child(1)': { tag: 'span', cls: 'label', rect: [200, 80, 40, 20], text },
        },
      });
    const dirs = pairFixture({
      surface: 'budget@480',
      before: map('Old'),
      after: map('New'),
      beforePng: solidPng(480, 240, [240, 240, 240]),
      afterPng: solidPng(480, 240, [220, 220, 220]),
    });
    const result = generateStyleMapReport({
      beforeDir: dirs.beforeDir,
      afterDir: dirs.afterDir,
      outDir: path.join(dirs.root, outDir),
      includeContent: true,
      maxReportBytes: 900,
      zoomBelow: 0,
    });
    return {
      dirs,
      result,
      md: fs.readFileSync(result.reportMdPath, 'utf8'),
      crops: fs.readdirSync(path.join(dirs.root, outDir, 'crops')).sort(),
    };
  };

  const a = fixture('out-a');
  const b = fixture('out-b');
  assert.equal(a.result.contentChanges, 1);
  assert.ok(a.md.length < 1_200, `content detail stays bounded near the report ceiling (was ${a.md.length})`);
  assert.match(a.md, /display budget/);
  assert.match(a.md, /1 advisory content\/structure change\(s\); full image evidence remains/);
  assert.deepEqual(a.crops, ['budget-480-content-1-annotated.png', 'budget-480-content-1-composite.png']);
  assert.equal(a.md, b.md, 'the capped advisory report is byte-deterministic');
  assert.deepEqual(a.crops, b.crops, 'the capped artifact set is deterministic');
  rmTmp(a.dirs.root);
  rmTmp(b.dirs.root);
});

test('body is never selected as content context even when its captured rect fits', () => {
  const map = (text) =>
    makeMap({
      elements: {
        body: { tag: 'body', rect: [20, 20, 400, 160] },
        'body > span:nth-child(1)': { tag: 'span', cls: 'label', rect: [360, 70, 20, 10], text },
      },
    });
  const dirs = pairFixture({
    surface: 'body-fallback@480',
    before: map('Old'),
    after: map('New'),
    beforePng: solidPng(480, 240, [240, 240, 240]),
    afterPng: solidPng(480, 240, [220, 220, 220]),
  });
  generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: dirs.outDir,
    includeContent: true,
    minWidth: 200,
    minHeight: 80,
    maxHeight: 200,
    zoomBelow: 0,
  });
  const composite = PNG.sync.read(
    fs.readFileSync(path.join(dirs.outDir, 'crops', 'body-fallback-480-content-1-composite.png')),
  );
  assert.equal(composite.width, 468, 'the body shell does not replace the 200px leaf-centred crop');
  rmTmp(dirs.root);
});

test('a full-page non-body shell is not selected as content context', () => {
  const map = (text) =>
    makeMap({
      elements: {
        body: { tag: 'body' },
        'body > main:nth-child(1)': { tag: 'main', cls: 'page', rect: [5, 5, 470, 230] },
        'body > main:nth-child(1) > span:nth-child(1)': {
          tag: 'span',
          cls: 'label',
          rect: [360, 70, 20, 10],
          text,
        },
      },
    });
  const dirs = pairFixture({
    surface: 'full-page-fallback@480',
    before: map('Old'),
    after: map('New'),
    beforePng: solidPng(480, 240, [240, 240, 240]),
    afterPng: solidPng(480, 240, [220, 220, 220]),
  });
  generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: dirs.outDir,
    includeContent: true,
    pad: 0,
    minWidth: 200,
    minHeight: 80,
    maxHeight: 240,
    zoomBelow: 0,
  });
  const composite = PNG.sync.read(
    fs.readFileSync(path.join(dirs.outDir, 'crops', 'full-page-fallback-480-content-1-composite.png')),
  );
  assert.equal(composite.width, 468, 'the inset 98%-wide and 96%-tall page shell does not replace the leaf crop');
  rmTmp(dirs.root);
});

test('oversized content ancestors retain the configured leaf-centred crop', () => {
  const dirs = pairFixture({
    surface: 'fallback@480',
    before: makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 480, 240] },
        'body > main:nth-child(1)': { tag: 'main', rect: [0, 0, 480, 240] },
        'body > main:nth-child(1) > div:nth-child(1)': { tag: 'div', cls: 'oversized', rect: [10, 10, 460, 220] },
        'body > main:nth-child(1) > div:nth-child(1) > span:nth-child(1)': {
          tag: 'span',
          cls: 'label',
          rect: [400, 60, 20, 10],
          text: 'Old',
        },
      },
    }),
    after: makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 480, 240] },
        'body > main:nth-child(1)': { tag: 'main', rect: [0, 0, 480, 240] },
        'body > main:nth-child(1) > div:nth-child(1)': { tag: 'div', cls: 'oversized', rect: [10, 10, 460, 220] },
        'body > main:nth-child(1) > div:nth-child(1) > span:nth-child(1)': {
          tag: 'span',
          cls: 'label',
          rect: [400, 60, 20, 10],
          text: 'New',
        },
      },
    }),
    beforePng: solidPng(480, 240, [240, 240, 240]),
    afterPng: solidPng(480, 240, [220, 220, 220]),
  });
  generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: dirs.outDir,
    includeContent: true,
    minWidth: 200,
    minHeight: 80,
    maxHeight: 100,
  });
  const composite = PNG.sync.read(
    fs.readFileSync(path.join(dirs.outDir, 'crops', 'fallback-480-content-1-composite.png')),
  );
  assert.equal(composite.width, 468, 'the 460px-wide oversized ancestor does not replace the 200px leaf crop');
  assert.equal(composite.height, 120, 'the configured 80px leaf crop remains below maxHeight');
  rmTmp(dirs.root);
});

// A removal above repeated same-shaped siblings must not orphan every shifted
// row: count-preserving signature groups pair k-th to k-th in document order.
// Reproduces a consumer report where removing 2 helper texts inside a dialog
// produced 420 phantom removed+added entries for the shifted rows' subtrees.
test('sibling removal above repeated same-signature rows reports only the real removals', () => {
  const row = (parentIndex) => ({
    [`body > div:nth-child(1) > div:nth-child(${parentIndex})`]: {
      tag: 'div',
      cls: 'row',
      rect: [0, parentIndex * 30, 300, 24],
    },
    [`body > div:nth-child(1) > div:nth-child(${parentIndex}) > span:nth-child(1)`]: {
      tag: 'span',
      cls: 'label',
      rect: [4, parentIndex * 30, 80, 16],
      text: 'Label',
    },
  });
  const before = makeMap({
    elements: {
      body: { tag: 'body' },
      'body > div:nth-child(1)': { tag: 'div', cls: 'panel', rect: [0, 0, 320, 200] },
      'body > div:nth-child(1) > div:sp-key(note1)': {
        tag: 'div',
        cls: 'field-note',
        rect: [0, 0, 300, 20],
        text: 'Memory note',
      },
      'body > div:nth-child(1) > div:sp-key(hint1)': {
        tag: 'div',
        cls: 'hint',
        rect: [0, 20, 300, 20],
        text: 'Model hint',
      },
      ...row(3),
      ...row(4),
      ...row(5),
    },
  });
  const after = makeMap({
    elements: {
      body: { tag: 'body' },
      'body > div:nth-child(1)': { tag: 'div', cls: 'panel', rect: [0, 0, 320, 200] },
      ...row(1),
      ...row(2),
      ...row(3),
    },
  });

  const changes = diffContentMaps(before, after);
  assert.deepEqual(
    changes.map((change) => [change.change, change.cls]),
    [
      ['removed', 'hint'],
      ['removed', 'field-note'],
    ],
  );

  // The shifted rows are style-identical, so the certification stays clean too.
  assert.deepEqual(diffStyleMaps(before, after, { includeStructure: false }), []);
});

// A structural change with no rendered effect (an element inside a collapsed
// <details>) must not present two identical crops as before/after proof.
test('content report names a pixel-identical location instead of an identical before/after crop', () => {
  const dirs = tmpDirs();
  const png = solidPng(400, 200);
  const before = makeMap({
    elements: {
      body: { tag: 'body' },
      'body > div:nth-child(1)': { tag: 'div', cls: 'collapsed-child', rect: [10, 10, 200, 40] },
    },
  });
  const after = makeMap({
    elements: {
      body: { tag: 'body' },
    },
  });
  writeCapture(dirs.beforeDir, 'landing@1280', before, png);
  writeCapture(dirs.afterDir, 'landing@1280', after, png);

  const result = generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: path.join(dirs.root, 'out'),
    includeContent: true,
  });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  assert.equal(result.contentChanges, 1);
  assert.ok(md.includes('element removed'));
  // Added/removed elements must never claim the location "renders identically" /
  // has no visible effect — that wording is reserved for paired text/style crops.
  assert.ok(!md.includes('renders identically before and after'));
  assert.ok(md.includes('No distinct before/after crop') || md.includes('element itself was removed'));
  assert.ok(!md.includes('landing-1280-content-1-composite.png'));
  assert.deepEqual(
    fs.readdirSync(path.join(dirs.root, 'out', 'crops')),
    [],
    'suppression emits no clean, annotated, or zoom evidence',
  );

  rmTmp(dirs.root);
});

const vfReport = (dirs, extra = {}) =>
  generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: dirs.outDir,
    includeContent: true,
    layout: 'visual-first',
    ...extra,
  });

test('an image-free visual-first report fits the smallest byte cap main fits', (t) => {
  const dirs = tmpDirs();
  t.after(() => rmTmp(dirs.root));
  const body = { tag: 'body', rect: [0, 0, 500, 240] };
  const button = { tag: 'button', rect: [20, 30, 80, 20], text: 'Save' };
  writeCapture(dirs.beforeDir, 'home@500', makeMap({ elements: { body, 'body > button': button } }));
  writeCapture(
    dirs.afterDir,
    'home@500',
    makeMap({ elements: { body, 'body > button': { ...button, text: 'Submit' } } }),
  );
  // This report is 1,248 bytes: the 1,056 main wrote, and 192 for the plain product-state warning (#1594).
  // The layout tags exist only for images.
  vfReport(dirs, { zoomBelow: 0, htmlMaxBytes: 1292 });
  const html = fs.readFileSync(path.join(dirs.outDir, 'report.html'), 'utf8');
  assert.ok(Buffer.byteLength(html) <= 1292, `${Buffer.byteLength(html)} bytes`);
  assert.match(html, /Save.*Submit/);
});

const tonePair = (surface, before, after) =>
  pairFixture({
    surface,
    before,
    after,
    beforePng: solidPng(500, 240, [239, 68, 68]),
    afterPng: solidPng(500, 240, [59, 130, 246]),
  });

for (const { name, change = 'text change', options, omitted, capped } of [
  { name: 'visible addition', change: 'visible addition' },
  { name: 'text change' },
  { name: 'compact HTML', options: { htmlMaxBytes: 6000 } },
  { name: 'tight HTML budget', options: { htmlMaxBytes: 2500 }, omitted: true },
  { name: '1,800-byte HTML budget', options: { htmlMaxBytes: 1800 }, omitted: true },
  { name: 'relative image base URL', options: { imageBaseUrl: './assets' } },
  { name: 'relative image base URL with spaces', options: { imageBaseUrl: './Review images' } },
  { name: 'capped Markdown', options: { maxReportBytes: 1800 }, capped: true },
]) {
  test(`visual-first artifact shows crop evidence with ${name}`, (t) => {
    const body = { tag: 'body', rect: [0, 0, 500, 240] };
    const button = { tag: 'button', rect: [20, 30, 80, 20], text: 'Save' };
    const before = change === 'text change' ? { body, 'body > button': button } : { body };
    const after = { body, 'body > button': { ...button, text: 'Submit' } };
    const dirs = tonePair('home@500', makeMap({ elements: before }), makeMap({ elements: after }));
    t.after(() => rmTmp(dirs.root));
    if (capped) {
      const unchanged = makeMap({ elements: { body } });
      for (let index = 1; index < 8; index++) {
        writeCapture(dirs.beforeDir, `page-${index}@500`, unchanged, solidPng(500, 240));
        writeCapture(dirs.afterDir, `page-${index}@500`, unchanged, solidPng(500, 240));
      }
    }
    const result = vfReport(dirs, { zoomBelow: 0, ...options });
    const markdown = fs.readFileSync(result.reportMdPath, 'utf8');
    const html = fs.readFileSync(path.join(dirs.outDir, 'report.html'), 'utf8');
    if (capped) {
      assert.ok(Buffer.byteLength(markdown) <= options.maxReportBytes);
      assert.doesNotMatch(markdown, /<!-- styleproof-captured /);
    }
    if (omitted) {
      assert.match(html, /role="alert">[1-3] images omitted/);
      assert.match(html, /Save.*Submit/);
    } else {
      const files = [...markdown.matchAll(/<img src="[^"]*?crops\/([^"]+)"/g)].map(([, file]) => file);
      assert.equal(files.length, 3, 'Markdown shows a Where map and a before/after pair');
      assert.match(files[1], /-before\.png$/);
      assert.match(files[2], /-after\.png$/);
      const payloads = [...html.matchAll(/<img [^>]*src="data:image\/png;base64,([^"]+)"/g)];
      assert.equal(payloads.length, 3, 'HTML embeds all three crops');
      for (const [index, file] of files.entries()) {
        assert.equal(payloads[index][1], fs.readFileSync(path.join(dirs.outDir, 'crops', file), 'base64'), file);
      }
    }
    if (options?.htmlMaxBytes) assert.ok(Buffer.byteLength(html) <= options.htmlMaxBytes);
    assert.doesNotMatch(html, /&lt;img/);
  });
}

test('visual-first content uses clean pairs and Where maps with one cap summary', () => {
  const map = (prefix) =>
    makeMap({
      elements: {
        body: { tag: 'body', rect: [0, 0, 500, 240] },
        'body > span:nth-child(1)': { tag: 'span', cls: 'one', rect: [20, 30, 80, 20], text: `${prefix} one` },
        'body > span:nth-child(2)': { tag: 'span', cls: 'two', rect: [20, 90, 80, 20], text: `${prefix} two` },
        'body > span:nth-child(3)': { tag: 'span', cls: 'three', rect: [20, 150, 80, 20], text: `${prefix} three` },
      },
    });
  const dirs = tonePair('crop-budget@500', map('Old'), map('New'));
  const result = vfReport(dirs, { maxCrops: 1, zoomBelow: 0 });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  const names = fs.readdirSync(path.join(dirs.outDir, 'crops')).sort();
  assert.equal((md.match(/past the `--max-crops` limit/g) ?? []).length, 1);
  assert.equal(names.filter((name) => /-(before|after)\.png$/.test(name)).length, 2);
  assert.equal(result.contentChanges, 3);
  assert.match(md, /\| <img /);
  assert.match(md, /Where/);
  assert.doesNotMatch(md, /_Crop omitted:/);
  rmTmp(dirs.root);
});

test('visual-first shifted text uses a Where map for corresponding sides', () => {
  const body = { tag: 'body', rect: [0, 0, 500, 240] };
  const label = (text) => ({ tag: 'div', cls: 'label', ownTextLength: 3, text, rect: [40, 65, 70, 20] });
  const dirs = tonePair(
    'shifted-text@500',
    makeMap({ elements: { body, 'body > div:nth-child(1)': label('Old') } }),
    makeMap({
      elements: {
        body,
        'body > div:nth-child(1)': {
          tag: 'div',
          cls: 'inserted',
          ownTextLength: 3,
          text: 'Add',
          rect: [330, 65, 70, 20],
        },
        'body > div:nth-child(2)': label('New'),
      },
    }),
  );
  const md = fs.readFileSync(vfReport(dirs, { zoomBelow: 0 }).reportMdPath, 'utf8');
  assert.match(md, /Where/);
  assert.match(md, /\| <img /);
  rmTmp(dirs.root);
});

test('visual-first content says no distinct crop once', () => {
  const dirs = tmpDirs();
  const png = solidPng(400, 200);
  const before = makeMap({
    elements: {
      body: { tag: 'body' },
      'body > div:nth-child(1)': { tag: 'div', cls: 'a', rect: [10, 10, 200, 40] },
      'body > div:nth-child(2)': { tag: 'div', cls: 'b', rect: [10, 60, 200, 40] },
    },
  });
  writeCapture(dirs.beforeDir, 'landing@1280', before, png);
  writeCapture(dirs.afterDir, 'landing@1280', makeMap({ elements: { body: { tag: 'body' } } }), png);
  const result = generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: path.join(dirs.root, 'out'),
    includeContent: true,
    layout: 'visual-first',
  });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  assert.equal(result.contentChanges, 2);
  assert.equal((md.match(/No distinct before\/after crop/g) ?? []).length, 1);
  rmTmp(dirs.root);
});

test('visual-first style sections precede content sections', () => {
  const map = (color, text) =>
    makeMap({
      elements: {
        'body > button:nth-child(1)': { tag: 'button', cls: 'cta', rect: [20, 20, 100, 30], text, style: { color } },
      },
    });
  const dirs = tonePair('mixed@500', map('red', 'Old'), map('blue', 'New'));
  const md = fs.readFileSync(vfReport(dirs).reportMdPath, 'utf8');
  // Style sections carry encoded metadata; content sections use the plain `text` marker.
  const styleMarks = Array.from(md.matchAll(/<!-- styleproof-section (?!text -->)/g), (m) => m.index);
  assert.ok(styleMarks.length > 0);
  assert.ok(md.indexOf('## 📝 Content') > styleMarks.at(-1));
  rmTmp(dirs.root);
});

test('visual-first Global chrome uses clean pairs and shorter intro', () => {
  const before = makeMap({ elements: { 'body > nav:nth-child(1)': { tag: 'nav', rect: [0, 0, 500, 100] } } });
  const after = structuredClone(before);
  after.elements['body > nav:nth-child(1) > a:nth-child(1)'] = {
    tag: 'a',
    cls: 'link',
    style: {},
    rect: [20, 20, 80, 20],
    text: 'Next',
  };
  const dirs = tonePair('chrome@500', before, after);
  writeCapture(dirs.beforeDir, 'chrome-two@500', before, solidPng(500, 240, [255, 0, 0]));
  writeCapture(dirs.afterDir, 'chrome-two@500', after, solidPng(500, 240, [0, 0, 255]));
  const md = fs.readFileSync(vfReport(dirs).reportMdPath, 'utf8');
  assert.match(md, /added or removed on every page that shows its container/);
  assert.match(md, /listed once here, not once per page/);
  assert.match(md, /\| <img /);
  assert.match(md, /Where/);
  rmTmp(dirs.root);
});

test('a visual-first PR comment keeps the note that content changes are advisory', (t) => {
  const dirs = tmpDirs();
  t.after(() => rmTmp(dirs.root));
  const body = { tag: 'body', rect: [0, 0, 500, 240] };
  const button = { tag: 'button', rect: [20, 30, 80, 20], text: 'Save' };
  writeCapture(dirs.beforeDir, 'home@500', makeMap({ elements: { body, 'body > button': button } }));
  writeCapture(
    dirs.afterDir,
    'home@500',
    makeMap({ elements: { body, 'body > button': { ...button, text: 'Submit' } } }),
  );
  const result = vfReport(dirs, { zoomBelow: 0 });
  const comment = reportCommentSummary(fs.readFileSync(result.reportMdPath, 'utf8'));
  assert.match(comment, /Save.*Submit|Submit[\s\S]*Save|Save[\s\S]*Submit/);
  assert.match(comment, /\*\*Advisory only\*\*/);
});

test('a capped report does not call a reviewable element addition advisory', (t) => {
  const body = { tag: 'body', rect: [0, 0, 480, 240] };
  const span = { tag: 'span', cls: 'label', rect: [200, 80, 40, 20], text: 'New' };
  const dirs = pairFixture({
    surface: 'budget@480',
    before: makeMap({ elements: { body } }),
    after: makeMap({ elements: { body, 'body > span:nth-child(1)': span } }),
    beforePng: solidPng(480, 240, [240, 240, 240]),
    afterPng: solidPng(480, 240, [220, 220, 220]),
  });
  t.after(() => rmTmp(dirs.root));
  const result = generateStyleMapReport({
    beforeDir: dirs.beforeDir,
    afterDir: dirs.afterDir,
    outDir: path.join(dirs.root, 'out'),
    includeContent: true,
    layout: 'visual-first',
    maxReportBytes: 900,
    zoomBelow: 0,
  });
  const md = fs.readFileSync(result.reportMdPath, 'utf8');
  assert.match(md, /1 content\/structure change\(s\); full image evidence remains/);
  assert.doesNotMatch(md, /advisory content\/structure change/);
});
