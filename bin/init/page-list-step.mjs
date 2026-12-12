// #1623: review-gate and certify cannot pass a pull request while a crawl spec declares no page list.
// The installer says so as a required next step, with the file and line to edit.

const declaresExpected = (lines) => lines.some((line) => !/^\s*\/\//.test(line) && /\bexpected\s*:/.test(line));

/** True for a spec that finds its pages by crawling (`defineCrawlCapture`) and declares no `expected` list. */
export function crawlSpecWithoutPageList(text) {
  if (typeof text !== 'string' || !/\bdefineCrawlCapture\s*\(/.test(text)) return false;
  return !declaresExpected(text.split('\n'));
}

/** The required-next-step lines for `gate`, or none when the spec declares its pages or the mode needs none. */
export function pageListStepLines(specPath, text, gate) {
  if ((gate !== 'review-gate' && gate !== 'certify') || !crawlSpecWithoutPageList(text)) return [];
  const lines = text.split('\n');
  const example = lines.findIndex((line) => /^\s*\/\/\s*expected\s*:/.test(line));
  const call = lines.findIndex((line) => /\bdefineCrawlCapture\s*\(/.test(line));
  const where = example >= 0 ? `line ${example + 1} has the example` : `defineCrawlCapture is on line ${call + 1}`;
  const blocked =
    gate === 'review-gate'
      ? "every pull request's StyleProof check stays red and cannot be approved"
      : "every pull request's StyleProof check fails";
  return [
    '',
    `Required next step (${gate} needs a page list):`,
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
