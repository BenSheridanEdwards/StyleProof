import { readFileSync } from 'node:fs';
import { isImagePairRow, keepShownLabels, WHERE_LINE } from '../dist/report/section-meta.js';
import { showsImageMarkup } from '../dist/report/inline-markup.js';

// The job summary cannot show files under crops/. The report writes its crops in three
// shapes, each on lines of their own:
// - a line that opens with a Markdown image (main's rule drops every such line);
// - a Before/After table whose one row holds two <img> tags and nothing else;
// - a Where map line, `<img …><br><sub>caption</sub>`, as a paragraph of its own.
// The summary drops the first two when their images are crops and keeps the Where caption.
// Every other line is kept as written, and so is fenced code and raw HTML (`<pre>`, `<script>`,
// `<style>`, `<textarea>`), where Markdown does not read a table.
// Shapes are matched on the original lines; main's rule (drop every line that opens with an
// image) is applied as each line is written out.
const lines = readFileSync(process.argv[2], 'utf8').split('\n');
const keptByMain = (line) => !line.startsWith('![');

const isCrop = (cell) => cell.startsWith('<img src="crops/');
// A Markdown blank line holds only spaces and tabs.
const blank = (line) => line === undefined || /^[ \t]*$/.test(line);

function cropTableAt(index) {
  const [header, delimiter, row, after] = lines.slice(index, index + 4);
  if (header !== '| Before | After |' || delimiter !== '| --- | --- |' || !row || !isImagePairRow(row)) return false;
  // The report writes the table as a block of its own: a blank line before it (so it does not
  // continue an HTML block such as `<div>`) and after its one row. Both images are crops.
  return blank(lines[index - 1]) && blank(after) && row.slice(2, -2).split(' | ').every(isCrop);
}

/** A fence opener's marker; a backtick run followed by another backtick is a code span, not a fence. */
function fenceMarker(line) {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match || (match[1][0] === '`' && match[2].includes('`'))) return null;
  return match[1];
}

/** CommonMark HTML block type 1: it runs to the line holding its closing tag. */
const RAW_OPEN = /^ {0,3}<(pre|script|style|textarea)(?=[\s>]|$)/i;

const output = [];
const emit = (line) => {
  if (keptByMain(line)) output.push(line);
};
let fence = null;
let raw = null;
for (let index = 0; index < lines.length; index++) {
  const line = lines[index];
  const marker = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
  if (fence) {
    emit(line);
    if (marker?.[0] === fence[0] && marker.length >= fence.length) fence = null;
    continue;
  }
  raw ??= RAW_OPEN.exec(line)?.[1].toLowerCase() ?? null;
  if (raw) {
    emit(line);
    if (line.toLowerCase().includes(`</${raw}>`)) raw = null;
    continue;
  }
  fence = fenceMarker(line);
  const alone = blank(lines[index - 1]) && blank(lines[index + 1]);
  const where = fence || !alone ? null : WHERE_LINE.exec(line);
  if (!fence && cropTableAt(index)) index += 2;
  else if (where && isCrop(where[1])) output.push(`<sub>${where[2]}</sub>`);
  else emit(line);
}
// A folded section's "Shown on" label stays only over a page whose image the summary still shows (#1544).
process.stdout.write(keepShownLabels(output, showsImageMarkup).join('\n'));
