// #1623: review-gate and certify cannot pass a pull request while a crawl spec declares no page list.
// The installer says so as a required next step, with the file and line to edit.
import fs from 'node:fs';
import path from 'node:path';

/** An `expected` page list in any form a spec can declare it: `expected: [...]`, shorthand `expected,`,
 *  or a quoted key; commented-out lines (the scaffold's example) do not count. */
const EXPECTED_DECLARED = /(?:\bexpected\s*(?::|,|\}|$)|['"]expected['"]\s*:)/;
const declaresExpected = (lines) => lines.some((line) => !/^\s*\/\//.test(line) && EXPECTED_DECLARED.test(line));

const CONFIG_FILES = [
  'styleproof.config.ts',
  'styleproof.config.mts',
  'styleproof.config.mjs',
  'styleproof.config.js',
  'styleproof.config.cjs',
  'styleproof.config.json',
];
const BLOCKING_ADVISORY = /^\s*['"]?blocking['"]?\s*:\s*['"]advisory['"]/;

/** The `blocking: 'advisory'` line of the project's StyleProof config in `dir`, or null. */
export function advisoryBlockingLine(dir) {
  for (const file of CONFIG_FILES) {
    let text;
    try {
      text = fs.readFileSync(path.join(dir, file), 'utf8');
    } catch {
      continue;
    }
    const index = text.split('\n').findIndex((line) => BLOCKING_ADVISORY.test(line));
    return index >= 0 ? { file, line: index + 1 } : null;
  }
  return null;
}

/** True for a spec that finds its pages by crawling (`defineCrawlCapture`) and declares no `expected` list. */
export function crawlSpecWithoutPageList(text) {
  if (typeof text !== 'string' || !/\bdefineCrawlCapture\s*\(/.test(text)) return false;
  return !declaresExpected(text.split('\n'));
}

/**
 * The required-next-step lines for `gate`, or none when the spec declares its pages or the mode needs
 * none. `advisory` is the config's `blocking: 'advisory'` line, if any: review-gate with it is advisory,
 * so the comment carries no list until it is removed (certify ignores it).
 */
export function pageListStepLines(specPath, text, gate, advisory = null) {
  if ((gate !== 'review-gate' && gate !== 'certify') || !crawlSpecWithoutPageList(text)) return [];
  const lines = text.split('\n');
  const example = lines.findIndex((line) => /^\s*\/\/\s*expected\s*:/.test(line));
  const call = lines.findIndex((line) => /\bdefineCrawlCapture\s*\(/.test(line));
  const where = example >= 0 ? `line ${example + 1} has the example` : `defineCrawlCapture is on line ${call + 1}`;
  const blocked =
    gate === 'review-gate'
      ? "every pull request's StyleProof check stays red and cannot be approved"
      : "every pull request's StyleProof check fails";
  const firstRemove =
    gate === 'review-gate' && advisory
      ? [
          `  First remove blocking: 'advisory' from ${advisory.file} (line ${advisory.line}): until then the run is`,
          '  advisory and its comment does not carry the page list. Then:',
        ]
      : [];
  return [
    '',
    `Required next step (${gate} needs a page list):`,
    ...firstRemove,
    `  ${specPath} finds your pages by following your site's links and declares no page list,`,
    '  so StyleProof cannot tell whether a pull request compared all of your pages. Until it',
    `  declares them, ${blocked}.`,
    `  Add your page keys to defineCrawlCapture in ${specPath} (${where}):`,
    "    expected: ['index', 'pricing'],",
    "  Your first pull request's StyleProof comment lists the keys, ready to paste. To get them now",
    '  instead, capture here and print them:',
    '    npx styleproof capture',
    '    npx styleproof compare .styleproof/maps/current .styleproof/maps/current --allow-unasserted-completeness',
  ];
}
