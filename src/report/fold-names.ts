import { WHERE_LINE } from './section-meta.js';

/**
 * The names a reader finds a change by, for checking that a fold across pages (gap 4) hides none of
 * them in an output cut to a budget: section titles, and page labels (surface @ width, with any
 * variant) or page keys, read from report Markdown. report.md, report.html and the PR comment each
 * keep their folded version only when it shows every name the unfolded version, cut to the same
 * budget, shows.
 */
export type ReportNames = { titles: string[]; pages: string[] };

const TITLE = /^### (.+)$/;
const ON_LINE = /^_On (.+)_$/;
const WHERE_PAGE = /^Where: .+? on (.+?)(?: before the change)?$/;
const SUMMARY_KEY = /^- `([^`]+)`/;
const CROP_PLACE = /\d+ on (`[^`]+`(?:(?:, | and )`[^`]+`)*)/g;

/** Text as a reader sees it: no tags, entities decoded, no code-span backticks or escapes. */
function plain(text: string): string {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[`\\]/g, '');
}

const pagesIn = (list: string): string[] => list.split(/, | and /).map((page) => page.trim());

/** The page names one line shows: a Where caption, an "On" line, a summary line, missing-crop places. */
function pagesOnLine(line: string): string[] {
  const caption = WHERE_LINE.exec(line)?.[2];
  const where = caption ? WHERE_PAGE.exec(plain(caption))?.[1] : undefined;
  const on = ON_LINE.exec(line)?.[1];
  const key = SUMMARY_KEY.exec(line)?.[1];
  return [
    ...(where ? [where] : []),
    ...(on ? pagesIn(on) : []),
    ...(key ? [key] : []),
    ...[...line.matchAll(CROP_PLACE)].flatMap((match) => pagesIn(match[1])),
  ];
}

/** The section titles and page names report Markdown (report.md or the PR comment) shows. */
export function reportNames(markdown: string): ReportNames {
  const lines = markdown.split('\n');
  const titles = lines.flatMap((line) => TITLE.exec(line)?.[1] ?? []);
  return { titles: [...new Set(titles)], pages: [...new Set(lines.flatMap(pagesOnLine))] };
}

/** report.html's change-section cards: their heading is the section title. */
const HTML_SECTION_TITLE = /<section class="change"[^>]*>\s*<div class="head"><div><h2[^>]*>([\s\S]*?)<\/h2>/g;

/** The section titles an output shows: Markdown `###` headings, or report.html's change-section headings. */
function shownTitles(text: string, html: boolean): Set<string> {
  if (html) return new Set([...text.matchAll(HTML_SECTION_TITLE)].map((match) => plain(match[1])));
  return new Set(
    text
      .split('\n')
      .flatMap((line) => TITLE.exec(line)?.[1] ?? [])
      .map(plain),
  );
}

/** Whether `text` names the page: its label, or for a page key (`home@1280`) its label form. */
function namesPage(text: string, page: string): boolean {
  const name = plain(page);
  return text.includes(name) || (!name.includes(' @ ') && text.includes(name.replace('@', ' @ ')));
}

/**
 * Whether the folded output shows every section title and page name (`names`, read from the
 * unfolded report) that the unfolded output, cut to the same budget, shows.
 */
export function keepsNames(names: ReportNames, folded: string, unfolded: string, html = false): boolean {
  const [foldedTitles, unfoldedTitles] = [shownTitles(folded, html), shownTitles(unfolded, html)];
  const [foldedText, unfoldedText] = [plain(folded), plain(unfolded)];
  return (
    names.titles.every((title) => !unfoldedTitles.has(plain(title)) || foldedTitles.has(plain(title))) &&
    names.pages.every((page) => !namesPage(unfoldedText, page) || namesPage(foldedText, page))
  );
}
