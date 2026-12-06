import { readFileSync } from 'node:fs';

// report.md uses inline Markdown images for tiles and HTML images for pairs and Where maps.
const report = readFileSync(process.argv[2], 'utf8')
  .replace(/!\[[^\]\n]*\]\(crops\/[^)\n]+\)/g, '')
  .replace(/<img\b[^<>]*\ssrc="crops\/[^"]*"[^<>]*>(?:<br>(?=<sub>))?/gi, '');

const pairTable = /^\| Before \| After \|\n\| --- \| --- \|\n(?:\|[^\n]*\|[ \t]*(?:\n|$))+/gm;
process.stdout.write(
  report.replace(pairTable, (table) => {
    const rows = table.trimEnd().split('\n').slice(2);
    return rows.every((row) => /^[| \t]+$/.test(row)) ? '' : table;
  }),
);
