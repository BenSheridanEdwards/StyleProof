import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { renderReportHtml } from '../dist/report/html.js';
import { SECTION_END, WHERE_LINE } from '../dist/report/section-meta.js';
import { folderManifest } from './fold-elements-reference-fixture.mjs';

/** A folded section's label of the page an image group shows (#1544), as the tests expect it. */
const SHOWN_LINE = /^_Shown on (.+)_$/;

/** A page's note (#1544) as main wrote it: `_On P, while hovered: X_` → `**While hovered**`, ``, `_X_`. */
function asMainNote(line) {
  const note = /^_On ([^:]+): (.+)_$/.exec(line);
  if (!note) return [line];
  const state = note[1].split(', ')[1];
  const label = state ? [`**${state.charAt(0).toUpperCase()}${state.slice(1)}**`, ''] : [];
  return [...label, `_${note[2]}_`];
}

/**
 * A pair that holds its whole group says "both changed Choose buttons"; main's image text, and the
 * section's metadata, name only the first member there (#1606).
 */
function asMainImageText(line) {
  if (line.startsWith('| <img '))
    return line.replace(/(?:both|all \d+) changed ([^"]+?)s(?=")/g, (_, name) => `the first ${name.toLowerCase()}`);
  return line.replace(
    /(?:both|all%20\d+)%20changed%20((?:(?!%22).)+?)s(?=%22)/g,
    (_, name) => `the%20first%20${name.toLowerCase()}`,
  );
}

/**
 * A folded report.md laid out as before #1544, for tests that pin the rest of the output to main's
 * bytes. Since #1544 a folded section reads: sentence, its "On" line, then each page's group (a
 * "Shown on" line, that page's Where maps and its crop pairs). Main put every Where map above the
 * "On" line, then every pair, with no "Shown on" line. Only whole lines move or go: each "Shown on"
 * line with the blank line before it goes, and each Where map with the blank line before it moves
 * back above the "On" line. A page's note on one line (`_On pricing @ 1280, while hovered: …_`)
 * goes back to main's lines: its state label, then the note. Nothing else inside a line changes,
 * and a section from one page, which has neither, is left as it is.
 */
export function mainLayout(md) {
  const lines = md.split('\n').flatMap(asMainNote).map(asMainImageText);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const folded = /^_On [^:]+_$/.test(lines[i]) && lines[i + 1] === '' && SHOWN_LINE.test(lines[i + 2] ?? '');
    if (!folded) {
      out.push(lines[i]);
      continue;
    }
    const end = lines.indexOf(SECTION_END, i);
    const wheres = [];
    const rest = [];
    for (let j = i + 1; j < end; j++) {
      const next = lines[j + 1] ?? '';
      if (lines[j] === '' && (SHOWN_LINE.test(next) || WHERE_LINE.test(next))) {
        if (WHERE_LINE.test(next)) wheres.push('', next);
        j++;
      } else rest.push(lines[j]);
    }
    // The blank line before the "On" line goes back after the Where maps.
    out.pop();
    for (const line of [...wheres, '', lines[i], ...rest]) out.push(line);
    i = end - 1;
  }
  return out.join('\n');
}

/**
 * Each image group of a folded section's lines: the page its "Shown on" line names and the crop
 * files (Where maps and pairs) under it, up to the next group or the CSS.
 */
export function imageGroups(lines) {
  const groups = [];
  for (const line of lines) {
    if (line === '<details>') break;
    const shown = SHOWN_LINE.exec(line);
    if (shown) groups.push({ page: shown[1], images: [] });
    else for (const [, file] of line.matchAll(/src="crops\/([^"]+)"/g)) groups.at(-1)?.images.push(file);
  }
  return groups;
}

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

/** report.md rendered to report.html, as the artifact writer renders it when no budget cuts it. */
const rendered = (md, outDir) => renderReportHtml(md.endsWith('\n') ? md.slice(0, -1) : md, { outDir });

/**
 * An output folder's manifest (name → sha256) with each folded Markdown file laid out as before
 * #1544 (mainLayout), and report.html as that report.md renders: what main writes for the same
 * folds. Every other file is hashed as it is. Only for folders whose report.html no budget cut.
 *
 * Its report.html hash is a fresh render, so first the report.html on disk must be exactly this
 * build's report.md rendered: an artifact writer that wrote a cut or stale report.html fails here.
 */
export function mainLayoutManifest(outDir) {
  const files = folderManifest(outDir);
  const read = (name) => fs.readFileSync(path.join(outDir, name), 'utf8');
  assert.equal(read('report.html'), rendered(read('report.md'), outDir), 'report.html on disk is report.md rendered');
  const md = mainLayout(read('report.md'));
  files['report.md'] = sha256(md);
  files['report.html'] = sha256(rendered(md, outDir));
  for (const twin of ['report.identical-folded.md', 'report.unfolded.md'])
    if (files[twin]) files[twin] = sha256(mainLayout(read(twin)));
  return files;
}
