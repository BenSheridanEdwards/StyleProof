import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeMap, solidPng, writeCapture } from './helpers.mjs';

/**
 * The fold tests' independent reference (gap 4): two pages, home and pricing at 1280px, whose Save
 * button changes the same way, each with a change of its own. `test/fixtures/fold-main-reference`
 * holds main's own report.md, report.html and report.json for it, generated once with a build of
 * main 7d795f58a by `node test/fold-reference-fixture.mjs <styleproof-root> <out>`, and again with
 * the report's plain wording (#1594: `src/report/certification.ts`, `sections.ts`) and its readable
 * crops (#1593: `src/report/crop-pair.ts`, `crop-snap.ts`, `where-map.ts`, `html.ts`) applied to that build.
 */
export function writeFoldReferenceCaptures(root) {
  const beforeDir = path.join(root, 'before');
  const afterDir = path.join(root, 'after');
  const png = solidPng(400, 300);
  const page = (name, head) =>
    makeMap({
      elements: {
        'body > button': {
          tag: 'button',
          cls: 'btn',
          text: 'Save',
          rect: [20, 20, 100, 30],
          style: { color: head ? '#ff0000' : '#000000' },
        },
        [name === 'home' ? 'body > h1' : 'body > p']: {
          tag: name === 'home' ? 'h1' : 'p',
          rect: [20, 220, 300, 40],
          style: { 'font-size': head ? '20px' : '16px' },
        },
      },
    });
  for (const name of ['home', 'pricing']) {
    writeCapture(beforeDir, `${name}@1280`, page(name, false), png);
    writeCapture(afterDir, `${name}@1280`, page(name, true), png);
  }
  return { beforeDir, afterDir };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, out] = process.argv.slice(2);
  const { generateStructuralStyleMapReportForTesting: report } = await import(
    pathToFileURL(path.resolve(root, 'dist/report.js')).href
  );
  const work = fs.mkdtempSync(path.join(out, 'captures-'));
  const result = report({
    ...writeFoldReferenceCaptures(work),
    outDir: path.join(work, 'out'),
    layout: 'visual-first',
  });
  for (const file of [result.reportMdPath, result.reportJsonPath, path.join(work, 'out', 'report.html')])
    fs.copyFileSync(file, path.join(out, path.basename(file)));
  fs.rmSync(work, { recursive: true, force: true });
}
