/**
 * A capture whose spec declares no `expected` page list can never prove that no page went
 * missing. Advisory mode does not fail on that alone; it says so in one plain line that
 * names the pages this run compared and exactly what to add to the spec. The line goes in
 * the report, the PR comment and the commit status, so it avoids the gate's own vocabulary.
 */

import fs from 'node:fs';
import path from 'node:path';
import { codeValue } from './code-span.js';
import { bundleSurfaceKeys } from './confidence-ledger.js';
import { COVERAGE_LEDGER, type CoverageLedger } from './coverage.js';
import { readMapManifest } from './map-store.js';

/** The head capture's undeclared page list, as report.json and the diff JSON record it. */
export type UndeclaredPageList = {
  declared: false;
  /** `links`: a crawl found the pages from the site's own links; `captured`: any other capture. */
  found: 'links' | 'captured';
  /** The page keys this run captured, as `expected` takes them. */
  pages: string[];
  /** The spec that made the capture, relative to the project, or null when unrecorded. */
  spec: string | null;
};

/** Past this many pages the line lists the first ones and points at report.json for the rest. */
const MAX_LISTED_PAGES = 12;

function recordedSpec(dir: string): string | null {
  try {
    const spec = readMapManifest(dir)?.spec;
    return typeof spec === 'string' && spec.trim() !== '' ? spec : null;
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

/** The head bundle's page list when its spec declared none (`expected` missing), else null. */
export function readUndeclaredPageList(afterDir: string): UndeclaredPageList | null {
  const ledger = headLedger(afterDir);
  // The same test as the diff's coverage audit, so the two can never disagree.
  if (ledger?.expected != null) return null;
  return {
    declared: false,
    found: ledger?.discovery === 'crawl' ? 'links' : 'captured',
    pages: bundleSurfaceKeys(afterDir).sort((a, b) => a.localeCompare(b)),
    spec: recordedSpec(afterDir),
  };
}

const pageCount = (n: number): string => `${n} page${n === 1 ? '' : 's'}`;

function expectedSnippet(pages: string[]): string {
  const listed = pages.slice(0, MAX_LISTED_PAGES).map((key) => `'${key.replace(/[\\']/g, '\\$&')}'`);
  return `expected: [${listed.join(', ')}${pages.length > MAX_LISTED_PAGES ? ', …' : ''}]`;
}

/**
 * The one line a reader can act on, in Markdown: what was compared, what cannot be told,
 * and the exact `expected` list to add to the spec (every page key is in report.json).
 */
export function formatUndeclaredPageListLine(list: UndeclaredPageList): string {
  const compared =
    list.found === 'links'
      ? `StyleProof compared the ${pageCount(list.pages.length)} it found by following your site's own links`
      : `StyleProof compared the ${pageCount(list.pages.length)} it captured`;
  const where = list.spec ? codeValue(list.spec) : 'your StyleProof spec';
  const more =
    list.pages.length > MAX_LISTED_PAGES
      ? ` (all ${list.pages.length} page keys are in report.json under \`pageList\`)`
      : '';
  const add = list.pages.length
    ? `add ${codeValue(expectedSnippet(list.pages))} to ${where}${more}`
    : `add an \`expected\` list of your page keys to ${where}`;
  return `${compared}, but it cannot tell if a page went missing, because the list of pages is not declared. To check that too, ${add}.`;
}

/** The same message for the commit status description (plain text, within GitHub's 140 characters). */
export function formatUndeclaredPageListStatus(list: UndeclaredPageList): string {
  const compared =
    list.found === 'links'
      ? `Compared ${pageCount(list.pages.length)} found from your site's links`
      : `Compared ${pageCount(list.pages.length)}`;
  return `${compared}; no page list is declared, so a missing page would go unnoticed`;
}
