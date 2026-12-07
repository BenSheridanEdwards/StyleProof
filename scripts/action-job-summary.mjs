import { readFileSync } from 'node:fs';
import { PAIR_ROW, WHERE_LINE } from '../dist/report/section-meta.js';

// The job summary cannot show files under crops/. The report writes its crops in three
// shapes, each on lines of their own:
// - a line that opens with a Markdown image (main's rule drops every such line);
// - a Before/After table whose one row holds two <img> tags;
// - a Where map line, `<img …><br><sub>caption</sub>`.
// The summary drops the first two when their images are crops and keeps the Where caption.
// Every other line is kept as written, and so is fenced code.
const lines = readFileSync(process.argv[2], 'utf8')
  .split('\n')
  .filter((line) => !line.startsWith('!['));

const isCrop = (cell) => cell.startsWith('<img src="crops/');

function cropTableAt(index) {
  const [header, delimiter, row] = lines.slice(index, index + 3);
  if (header !== '| Before | After |' || delimiter !== '| --- | --- |' || !row || !PAIR_ROW.test(row)) return false;
  return row.slice(2, -2).split(' | ').every(isCrop);
}

/** A fence opener's marker; a backtick run followed by another backtick is a code span, not a fence. */
function fenceMarker(line) {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match || (match[1][0] === '`' && match[2].includes('`'))) return null;
  return match[1];
}

const output = [];
let fence = null;
for (let index = 0; index < lines.length; index++) {
  const line = lines[index];
  const marker = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)?.[1];
  if (fence) {
    output.push(line);
    if (marker?.[0] === fence[0] && marker.length >= fence.length) fence = null;
    continue;
  }
  fence = fenceMarker(line);
  const where = fence ? null : WHERE_LINE.exec(line);
  if (!fence && cropTableAt(index)) index += 2;
  else if (where && isCrop(where[1])) output.push(`<sub>${where[2]}</sub>`);
  else output.push(line);
}
process.stdout.write(output.join('\n'));
