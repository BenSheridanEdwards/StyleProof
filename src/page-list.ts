/**
 * A capture whose spec declares no `expected` page list cannot show that the pages it found
 * are all of the site's pages. Advisory mode does not fail on that alone; it says so in one
 * plain line that names the pages this run compared and exactly what to add to the spec. The
 * line goes in the report, the PR comment, the run summary and the commit status, so it avoids
 * the gate's own vocabulary.
 */

import fs from 'node:fs';
import path from 'node:path';
import { codeValue, CONTROL_CHARACTERS } from './code-span.js';
import { bundleSurfaceKeys } from './confidence-ledger.js';
import { COVERAGE_LEDGER, type CoverageLedger } from './coverage.js';
import { MAP_MANIFEST, readMapManifest } from './map-store.js';

/** The head capture's undeclared page list, as report.json and the diff JSON record it. */
export type UndeclaredPageList = {
  declared: false;
  /** `links`: a crawl found the pages from the site's own links; `captured`: any other capture. */
  found: 'links' | 'captured';
  /** The page keys this run captured, as `expected` takes them. */
  pages: string[];
  /** Pages on the base that the head no longer has: reported as removed, so left out of `pages`. */
  removed: string[];
  /** The spec that made the capture, relative to the project, or null when unrecorded. */
  spec: string | null;
};

/** Past this many pages the line names the count, and a folded block below it lists every key. */
const MAX_LISTED_PAGES = 12;

function recordedSpec(dir: string): string | null {
  try {
    const spec = readMapManifest(dir)?.spec;
    // A one-shot capture records the manifest itself, not a spec file the reader could edit.
    return typeof spec === 'string' && spec.trim() !== '' && spec !== MAP_MANIFEST ? spec : null;
  } catch {
    // A malformed manifest only loses the spec path from the line; the diff gates it elsewhere.
    return null;
  }
}

/** The head ledger as the diff reads it; a missing or unreadable file declares nothing. */
function headLedger(dir: string): Partial<CoverageLedger> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, COVERAGE_LEDGER), 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Partial<CoverageLedger>) : null;
  } catch {
    return null;
  }
}

const sorted = (keys: Iterable<string>): string[] => [...keys].sort((a, b) => a.localeCompare(b));

/** The head bundle's page list when its spec declared none (`expected` missing), else null. */
export function readUndeclaredPageList(afterDir: string, beforeDir?: string): UndeclaredPageList | null {
  const ledger = headLedger(afterDir);
  // The same test as the diff's coverage audit, so the two can never disagree.
  if (ledger?.expected != null) return null;
  const pages = new Set(bundleSurfaceKeys(afterDir));
  const base = beforeDir ? bundleSurfaceKeys(beforeDir) : [];
  return {
    declared: false,
    found: ledger?.discovery === 'crawl' ? 'links' : 'captured',
    pages: sorted(pages),
    removed: sorted(base.filter((key) => !pages.has(key))),
    spec: recordedSpec(afterDir),
  };
}

const pageCount = (n: number): string => `${n} page${n === 1 ? '' : 's'}`;
const quoted = (key: string): string => `'${key.replace(CONTROL_CHARACTERS, ' ').replace(/[\\']/g, '\\$&')}'`;
const expectedSnippet = (pages: string[]): string => `expected: [${pages.map(quoted).join(', ')}]`;

/** Every page key as the `expected` option, for plain-text output such as the CLI. */
export const formatUndeclaredPageListKeys = (list: UndeclaredPageList): string => expectedSnippet(list.pages);
const allKeysLabel = (n: number): string => `All ${n} page keys`;

/**
 * The one line a reader can act on, in Markdown: what was compared, what StyleProof cannot
 * tell without a page list, and the exact `expected` list to add to the spec. Past
 * {@link MAX_LISTED_PAGES} the list sits in the folded block {@link formatUndeclaredPageListBlock}
 * returns, which every place that shows the line puts below it.
 */
export function formatUndeclaredPageListLine(list: UndeclaredPageList): string {
  const compared =
    list.found === 'links'
      ? `StyleProof compared the ${pageCount(list.pages.length)} it found by following your site's own links.`
      : `StyleProof compared the ${pageCount(list.pages.length)} it captured.`;
  const limit =
    'Without a declared list of pages, it cannot tell whether those are all of your pages; a page that was there before and is gone now is still reported.';
  const where = list.spec ? codeValue(list.spec) : 'your StyleProof spec';
  let add = `add an \`expected\` list of your page keys to ${where}.`;
  if (list.pages.length > MAX_LISTED_PAGES) {
    add = `add \`expected\` with all ${list.pages.length} page keys, listed under “${allKeysLabel(list.pages.length)}” below, to ${where}.`;
  } else if (list.pages.length) {
    add = `add ${codeValue(expectedSnippet(list.pages))} to ${where}.`;
  }
  const removed = list.removed.length
    ? ` This run removed ${list.removed.map(codeValue).join(', ')}, so the list leaves ${list.removed.length === 1 ? 'it' : 'them'} out; add ${list.removed.length === 1 ? 'it' : 'them'} back if ${list.removed.length === 1 ? 'that page' : 'those pages'} should still exist.`
    : '';
  return `${compared} ${limit} To check that too, ${add}${removed}`;
}

/** The folded block with every page key, when the line is too long to list them; else none. */
export function formatUndeclaredPageListBlock(list: UndeclaredPageList): string[] {
  if (list.pages.length <= MAX_LISTED_PAGES) return [];
  return [
    '<details>',
    `<summary>${allKeysLabel(list.pages.length)}</summary>`,
    '',
    ...fenced(`${expectedSnippet(list.pages)},`, 'ts'),
    '',
    '</details>',
  ];
}

/**
 * The same message for the commit status description (plain text, within GitHub's 140 characters).
 * `review`: the run has changes to review, which the status then says first (#1611).
 */
export function formatUndeclaredPageListStatus(list: UndeclaredPageList, { review = false } = {}): string {
  if (review)
    return `Changes to review on the ${pageCount(list.pages.length)} compared; no page list is declared, so other pages may be missing`;
  const compared =
    list.found === 'links'
      ? `Compared ${pageCount(list.pages.length)} found from your site's links`
      : `Compared ${pageCount(list.pages.length)}`;
  return `${compared}; with no declared page list, StyleProof cannot tell if these are all of your pages`;
}

/** The longest paste-ready `expected` list a comment shows; past it the rest of the keys are counted. */
const MAX_PASTED_PAGE_LIST_CHARS = 4000;

/** The first page keys whose `expected` entries fit in {@link MAX_PASTED_PAGE_LIST_CHARS}. */
function pasteablePages(pages: string[]): string[] {
  const shown: string[] = [];
  let length = 0;
  for (const key of pages) {
    length += quoted(key).length + 2;
    if (length > MAX_PASTED_PAGE_LIST_CHARS) break;
    shown.push(key);
  }
  return shown;
}

/** `text` in a fenced code block whose fence is longer than any backtick run inside it. */
function fenced(text: string, language: string): string[] {
  let longestRun = 2;
  for (const run of text.matchAll(/`+/g)) longestRun = Math.max(longestRun, run[0].length);
  const fence = '`'.repeat(longestRun + 1);
  return [`${fence}${language}`, text, fence];
}

/** Removed pages the note names; the rest are counted (report.json has them all). */
const MAX_NAMED_REMOVED_PAGES = 10;

/** A page key as the comment shows it: `<!--` and `-->` would open or close an HTML comment in the
 *  rendered comment (and could pass for one of StyleProof's own markers), so a space breaks them. */
const shownKey = (key: string): string => key.replaceAll('<!--', '<!- -').replaceAll('-->', '- ->');
const altered = (key: string): boolean => shownKey(key) !== key;

/** The note for pages the base had and this run no longer has, left out of the list; bounded. */
function removedPagesNote(removed: string[]): string[] {
  if (!removed.length) return [];
  const one = removed.length === 1;
  const named = removed.slice(0, MAX_NAMED_REMOVED_PAGES).map((key) => codeValue(shownKey(key)));
  const rest = removed.length - named.length;
  const list =
    rest > 0
      ? `${named.join(', ')} and ${rest} more (report.json lists all of them under \`pageList.removed\`)`
      : named.join(', ');
  return [
    '',
    `This run no longer has ${list}, so the list leaves ${one ? 'it' : 'them'} out; add ${one ? 'it' : 'them'} back if ${one ? 'that page' : 'those pages'} should still exist.`,
  ];
}

/** Says which shown keys were changed so the comment could carry them, when any were. */
function alteredKeysNote(keys: string[]): string[] {
  const count = keys.filter(altered).length;
  if (!count) return [];
  return [
    '',
    `${count === 1 ? '1 page key contains' : `${count} page keys contain`} \`<!--\` or \`-->\`, which this comment cannot show as written, so a space was added inside each; write ${count === 1 ? 'that key' : 'those keys'} as report.json has ${count === 1 ? 'it' : 'them'} under \`pageList.pages\` or \`pageList.removed\`.`,
  ];
}

/**
 * Review-gate, migration and certify (#1623): when the spec declares no page list and that is the
 * only thing keeping the run from a normal result, the comment opens with what is wrong, what to do
 * and a paste-ready `expected` list of the pages this run captured. The list is bounded; past
 * {@link MAX_PASTED_PAGE_LIST_CHARS} it says it is only the first keys, that pasting them alone is
 * not enough, and that report.json has them all.
 * `approval`: the mode asks a reviewer to approve (review-gate, migration); otherwise it certifies.
 */
function formatRequiredPageListTop(list: UndeclaredPageList, { approval }: { approval: boolean }): string[] {
  const outcome = approval ? 'This pull request cannot be approved yet' : 'This pull request cannot pass yet';
  const found = list.found === 'links' ? "it found by following your site's own links" : 'it captured';
  const where = list.spec ? codeValue(list.spec) : 'your StyleProof capture spec';
  const shown = pasteablePages(list.pages.map(shownKey));
  const next = `commit and push; the next run can then ${approval ? 'be approved' : 'pass'}`;
  const instruction =
    shown.length < list.pages.length
      ? `Add every page key to the capture options in ${where}, ${next}. Below are only the first ${shown.length} of ${list.pages.length}, so pasting this line alone is not enough; report.json in the report artifact lists all of them under \`pageList.pages\`:`
      : `Add this line to the capture options in ${where}, ${next}:`;
  return [
    `⚠ **${outcome}: the capture spec declares no page list.** StyleProof compared the ${pageCount(list.pages.length)} ${found}, but without a declared list it cannot tell whether those are all of your pages.`,
    '',
    instruction,
    '',
    ...fenced(`${expectedSnippet(shown)},`, 'ts'),
    ...alteredKeysNote([...list.pages.slice(0, shown.length), ...list.removed.slice(0, MAX_NAMED_REMOVED_PAGES)]),
    ...removedPagesNote(list.removed),
  ];
}

/** `summary` (a report comment) with {@link formatRequiredPageListTop} under its heading; unchanged without a list. */
function withRequiredPageListTop(
  summary: string,
  list: UndeclaredPageList | null | undefined,
  { approval }: { approval: boolean },
): string {
  if (!list) return summary;
  const lines = summary.split('\n');
  const heading = lines[0]?.startsWith('## ') ? 1 : 0;
  return [
    ...lines.slice(0, heading),
    ...(heading ? [''] : []),
    ...formatRequiredPageListTop(list, { approval }),
    ...(heading ? [] : ['']),
    ...lines.slice(heading),
  ].join('\n');
}

/** The commit status for the same case, within GitHub's 140 characters. */
export function formatRequiredPageListStatus({ approval }: { approval: boolean }): string {
  return `${approval ? 'Cannot be approved yet' : 'Cannot pass yet'}: the capture spec declares no page list. Add \`expected\` (the comment has the list)`;
}

/** The comment's last line for the same case: what turns the check green. */
function formatRequiredPageListFooter({
  approval,
  advisoryMode,
  statusContext,
}: {
  approval: boolean;
  advisoryMode: boolean;
  statusContext: string;
}): string {
  if (advisoryMode)
    return `_This job fails, and the **${statusContext}** check is not green, until the capture spec declares its pages; add the list above. Style changes stay advisory (config \`blocking: 'advisory'\`)._`;
  return approval
    ? `_The **${statusContext}** check stays red until the capture spec declares its pages. With the list above in it, a reviewer can tick **Approve all changes** on the next run. A tick only counts once \`.github/workflows/styleproof-approve.yml\` is on your default branch._`
    : '_Certify mode fails this check until the capture spec declares its pages; add the list above._';
}

/**
 * The PR comment's part in #1623, decided here so the Action's script stays small: `withTop` opens
 * the summary with the page list to paste and `footer` replaces the incomplete-evidence line, but
 * only when report.json marks the missing page list as the only gap of a review-gate, migration or
 * certify run. Otherwise `withTop` returns the summary unchanged and `footer` is null. `advisoryMode`:
 * config `blocking: 'advisory'` makes such a run advisory. The job still fails for the list, so the
 * comment still says so; it has no approval box, so it says "pass", never "be approved" (#1631).
 */
export function requiredPageListComment(
  report: { pageListRequired?: unknown; pageList?: UndeclaredPageList | null } | null | undefined,
  options: { trustState: string; advisoryMode: boolean; approval: boolean; statusContext: string },
): { withTop: (summary: string) => string; footer: string | null } {
  const list = report?.pageListRequired === true ? report.pageList : null;
  if (!list || options.trustState !== 'CERTIFICATION_FAILED') {
    return { withTop: (summary) => summary, footer: null };
  }
  const { approval, advisoryMode, statusContext } = options;
  return {
    withTop: (summary) => withRequiredPageListTop(summary, list, { approval }),
    footer: formatRequiredPageListFooter({ approval, advisoryMode, statusContext }),
  };
}
