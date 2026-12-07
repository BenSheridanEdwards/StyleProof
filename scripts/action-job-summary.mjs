import { readFileSync } from 'node:fs';
import { htmlAttributes, readBrackets, readParenDest, rewriteInlineMarkup } from '../dist/report/inline-markup.js';

const markdown = readFileSync(process.argv[2], 'utf8');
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
const summary = report.replace(pairTable, (table) => {
  const rows = table.trimEnd().split('\n').slice(2);
  return rows.every((row) => /^[| \t]+$/.test(row)) ? '' : table;
});
// Also drop every line that opens with an image, as the step always has (reference-style images included).
process.stdout.write(
  summary
    .split('\n')
    .filter((line) => !line.startsWith('!['))
    .join('\n'),
);
