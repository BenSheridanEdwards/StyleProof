import { readFileSync } from 'node:fs';

// report.md uses inline Markdown images for tiles and HTML images for pairs and Where maps.
const cropImage = /!\[[^\]\n]*\]\(crops\/[^)\n]+\)|<img\b[^<>]*\ssrc="crops\/[^"]*"[^<>]*>(?:<br>(?=<sub>))?/gi;
// Protect report values and match whole runs of backticks in other text.
const literal = /^- (?:before|after):[^\n]*|(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/gm;
const report = readFileSync(process.argv[2], 'utf8')
  .split(/(\n[ \t]*\n)/)
  .map((paragraph) => {
    let start = 0;
    let text = '';
    for (const span of paragraph.matchAll(literal)) {
      text += paragraph.slice(start, span.index).replace(cropImage, '') + span[0];
      start = span.index + span[0].length;
    }
    return text + paragraph.slice(start).replace(cropImage, '');
  })
  .join('');

const pairTable = /^\| Before \| After \|\n\| --- \| --- \|\n(?:\|[^\n]*\|[ \t]*(?:\n|$))+/gm;
process.stdout.write(
  report.replace(pairTable, (table) => {
    const rows = table.trimEnd().split('\n').slice(2);
    return rows.every((row) => /^[| \t]+$/.test(row)) ? '' : table;
  }),
);
