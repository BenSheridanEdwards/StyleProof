import { readFileSync } from 'node:fs';
import { htmlAttributes, readBrackets, readParenDest, rewriteInlineMarkup } from '../dist/report/inline-markup.js';

// First the step's original rule on the original lines: drop every line that opens with an image.
const lines = readFileSync(process.argv[2], 'utf8')
  .split('\n')
  .filter((line) => !line.startsWith('!['));

/** Remove crop images from report text outside code fences. */
function withoutCrops(markdown) {
  const report = rewriteInlineMarkup(
    markdown,
    (tag) => {
      if (!/^<img\b/i.test(tag)) return tag;
      const src = [...htmlAttributes(tag)].find((attribute) => /^src$/i.test(attribute[1]));
      return (src?.[2] ?? src?.[3] ?? src?.[4])?.startsWith('crops/') ? '' : tag;
    },
    (start) => {
      if (markdown[start] !== '!') return null;
      const dest = readParenDest(markdown, readBrackets(markdown, start + 1));
      return dest?.url.startsWith('crops/') ? { kept: '', end: dest.end } : null;
    },
  );
  const pairTable = /^\| Before \| After \|\n\| --- \| --- \|\n(?:\|[^\n]*\|[ \t]*(?:\n|$))+/gm;
  return report.replace(pairTable, (table) => {
    const rows = table.trimEnd().split('\n').slice(2);
    return rows.every((row) => /^[| \t]+$/.test(row)) ? '' : table;
  });
}

// Fenced code is shown as written, so it passes through unchanged.
const output = [];
let prose = [];
let fence = null;
for (const line of lines) {
  const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
  if (fence) {
    output.push(line);
    const closes = marker?.[0] === fence[0] && marker.length >= fence.length && !line.trim().slice(marker.length);
    if (closes) fence = null;
  } else if (marker) {
    if (prose.length) output.push(withoutCrops(prose.join('\n')));
    output.push(line);
    prose = [];
    fence = marker;
  } else prose.push(line);
}
if (prose.length) output.push(withoutCrops(prose.join('\n')));
process.stdout.write(output.join('\n'));
