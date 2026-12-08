import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { generateStyleMapReport } from '../dist/report.js';
import { makeMap, mkTmp, rmTmp, solidPng, writeCapture } from './helpers.mjs';

// #1539: crops/ is not cleared between runs, so a crop entry an earlier folder left can be a link
// to a file outside the output folder. A report replaces each crop's entry, never writing through it.
for (const layout of ['visual-first', 'legacy']) {
  test(`a ${layout} report never writes through a crop linked outside the output folder`, (t) => {
    const root = mkTmp('styleproof-crop-entries-');
    t.after(() => rmTmp(root));
    for (const side of ['before', 'after']) {
      const elements = {
        'body > button': {
          tag: 'button',
          rect: [20, 20, 200, 60],
          style: { color: side === 'before' ? 'red' : 'blue' },
        },
      };
      writeCapture(path.join(root, side), 'home@1280', makeMap({ elements }), solidPng(1280, 400));
    }
    const outDir = path.join(root, 'out');
    const report = () =>
      generateStyleMapReport({
        beforeDir: path.join(root, 'before'),
        afterDir: path.join(root, 'after'),
        outDir,
        layout,
      });
    report();
    const crops = fs.readdirSync(path.join(outDir, 'crops')).filter((name) => name.endsWith('.png'));
    assert.ok(crops.length > 0);
    const written = Object.fromEntries(crops.map((name) => [name, fs.readFileSync(path.join(outDir, 'crops', name))]));
    // Every crop entry now links outside: hard links and symlinks, alternately.
    const outside = {};
    for (const [index, name] of crops.entries()) {
      const target = path.join(root, `outside-${index}.txt`);
      fs.writeFileSync(target, `keep ${index}\n`);
      outside[target] = `keep ${index}\n`;
      fs.rmSync(path.join(outDir, 'crops', name));
      if (index % 2) fs.symlinkSync(target, path.join(outDir, 'crops', name));
      else fs.linkSync(target, path.join(outDir, 'crops', name));
    }
    report();
    for (const [target, text] of Object.entries(outside)) assert.equal(fs.readFileSync(target, 'utf8'), text, target);
    for (const name of crops) {
      const entry = fs.lstatSync(path.join(outDir, 'crops', name));
      assert.ok(entry.isFile() && entry.nlink === 1, name);
      assert.deepEqual(fs.readFileSync(path.join(outDir, 'crops', name)), written[name], name);
    }
  });
}

test('a crops folder linked to a folder outside the output folder is replaced, never written into', (t) => {
  const root = mkTmp('styleproof-crop-folder-');
  t.after(() => rmTmp(root));
  for (const side of ['before', 'after']) {
    const elements = {
      'body > button': { tag: 'button', rect: [20, 20, 200, 60], style: { color: side === 'before' ? 'red' : 'blue' } },
    };
    writeCapture(path.join(root, side), 'home@1280', makeMap({ elements }), solidPng(1280, 400));
  }
  const outDir = path.join(root, 'out');
  const report = () =>
    generateStyleMapReport({ beforeDir: path.join(root, 'before'), afterDir: path.join(root, 'after'), outDir });
  report();
  const crops = fs.readdirSync(path.join(outDir, 'crops')).sort();
  assert.ok(
    crops.some((name) => name.endsWith('.png')),
    'the first report writes crops',
  );
  // A folder elsewhere holding files with the crops' names, linked in as crops/.
  const elsewhere = path.join(root, 'elsewhere');
  fs.mkdirSync(elsewhere);
  for (const name of crops) fs.writeFileSync(path.join(elsewhere, name), `keep ${name}\n`);
  fs.rmSync(path.join(outDir, 'crops'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(outDir, 'crops'), 'dir');
  report();
  assert.deepEqual(fs.readdirSync(elsewhere).sort(), crops);
  for (const name of crops) assert.equal(fs.readFileSync(path.join(elsewhere, name), 'utf8'), `keep ${name}\n`, name);
  assert.ok(fs.lstatSync(path.join(outDir, 'crops')).isDirectory());
  assert.deepEqual(fs.readdirSync(path.join(outDir, 'crops')).sort(), crops);
});
