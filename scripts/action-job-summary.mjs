import { readFileSync } from 'node:fs';
import { htmlAttributes, readBrackets, readParenDest, rewriteInlineMarkup } from '../dist/report/inline-markup.js';

const markdown = readFileSync(process.argv[2], 'utf8');
// Reference definitions that point at a crop: their images cannot resolve in the summary either.
const cropReference = /^ {0,3}\[([^\]\n]+)\]:[ \t]*<?crops\/[^\n]*(?:\n|$)/gm;
const label = (text) => text.trim().replace(/\s+/g, ' ').toLowerCase();
const cropLabels = new Set([...markdown.matchAll(cropReference)].map((match) => label(match[1])));
const report = rewriteInlineMarkup(
  markdown,
  (tag) => {
    if (!/^<img\b/i.test(tag)) return tag;
    const src = [...htmlAttributes(tag)].find((attribute) => /^src$/i.test(attribute[1]));
    return (src?.[2] ?? src?.[3] ?? src?.[4])?.startsWith('crops/') ? '' : tag;
  },
  (start) => {
    if (markdown[start] !== '!') return null;
    const altEnd = readBrackets(markdown, start + 1);
    if (altEnd < 0) return null;
    const dest = readParenDest(markdown, altEnd);
    if (dest) return dest.url.startsWith('crops/') ? { kept: '', end: dest.end } : null;
    // ![alt][ref], ![ref][] and ![ref] use a reference definition.
    const refEnd = readBrackets(markdown, altEnd);
    const ref = refEnd > altEnd + 2 ? markdown.slice(altEnd + 1, refEnd - 1) : markdown.slice(start + 2, altEnd - 1);
    return cropLabels.has(label(ref)) ? { kept: '', end: refEnd < 0 ? altEnd : refEnd } : null;
  },
).replace(cropReference, '');

const pairTable = /^\| Before \| After \|\n\| --- \| --- \|\n(?:\|[^\n]*\|[ \t]*(?:\n|$))+/gm;
process.stdout.write(
  report.replace(pairTable, (table) => {
    const rows = table.trimEnd().split('\n').slice(2);
    return rows.every((row) => /^[| \t]+$/.test(row)) ? '' : table;
  }),
);
