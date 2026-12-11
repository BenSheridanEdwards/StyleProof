import {
  codeSpanEnd,
  htmlAttributes,
  readBrackets,
  readParenDest,
  rewriteInlineMarkup,
  showsImageMarkup,
} from './report/inline-markup.js';
import {
  COMPACT_SECTION_MARKER,
  isSectionMetaLine,
  moreSectionsLine,
  isImagePairRow,
  keepShownLabels,
  PAIR_ROW,
  SECTION_END,
  SHOWN_LINE,
  STATE_LABEL,
  TEXT_SECTION_START,
  WHERE_LINE,
} from './report/section-meta.js';

/**
 * The PR comment's report content: report.md's summary plus every change section (name,
 * line, Where, the CSS on demand), as the approved design shows it. The Action adds the
 * marker, approval box, link and receipts around it.
 *
 * Images are embedded only behind `imageBase`, a verified absolute URL: the published report
 * directory (the commit-bound branch-storage URL, public or private), or the name prefix of
 * this run's images on the project's StyleProof images release (release storage). Without
 * one, the comment carries the same sections as text and the full report holds the images.
 */

/**
 * GitHub refuses comments past 65,536 characters; this leaves over 15,000 for the
 * Action's marker, approval box, link, footer and hidden receipts.
 */
export const COMMENT_SUMMARY_MAX_CHARS = 50_000;

/** GitHub also renders *, +, ordered, and quoted list markers as checkboxes. */
const APPROVAL_BOX = /^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+)+\[[ xX]\]/;
/** Where the comment's opening block ends: a report group heading or a fold (Evidence, reach tables). */
const HEAD_END = /^(?:## |<details>)/;
/** Must match the hidden marker `src/report/sections.ts` writes on a new-surface heading. */
const NEW_SURFACE_MARKER = '<!-- styleproof-new -->';
/** Commit-bound blob directory on a public or private repository: owner/repo/blob/<40-hex-sha>/optional/dirs/. */
const IMAGE_BASE = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/[0-9a-f]{40}\/(?:[\w.-]+\/)*$/;
/** One run's image-name prefix on the release storage's images release (`src/release-images.ts`). */
const RELEASE_IMAGE_BASE =
  /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/download\/styleproof-images\/pr-\d+-run-\d+-\d+-[0-9a-f]{8}-$/;
/** Crop files are stems plus an extension; `..` and slashes are never allowed. */
const CROP_FILE = /^[A-Za-z0-9._-]+$/;
const RULE_LINE = /^\s*---+\s*$/;
/** Entity markers or markup in a src value mean it is not a plain imageBase URL. */
const UNSAFE_SRC = /[<>&#]/;

type Section = { title: string; body: string[]; compact?: boolean; reportOmission?: string };

const isCompactSection = (line: string): boolean => line.endsWith(COMPACT_SECTION_MARKER);

const isNewSurfaceHeading = (line: string): boolean => line.startsWith('### ') && line.includes(NEW_SURFACE_MARKER);

const sectionTitle = (title: string): string => title.replace(NEW_SURFACE_MARKER, '').trimEnd();

/** True when this heading opens a change section or a new-surface section. */
function isCommentSection(lines: string[], i: number): boolean {
  // A text-section marker opens a section only when a title follows it; a cut-off report can end on it.
  const textSection = lines[i] === TEXT_SECTION_START && i + 1 < lines.length;
  if (isCompactSection(lines[i]) || textSection || isNewSurfaceHeading(lines[i])) return true;
  if (!lines[i].startsWith('### ')) return false;
  const data = lines.slice(i + 1).find((l) => l.trim()) ?? '';
  return isSectionMetaLine(data);
}

/** Change sections end at their closer; new-surface sections have no closer, so they end at the next heading. */
function sectionEnd(lines: string[], i: number): number {
  if (isNewSurfaceHeading(lines[i])) {
    const next = lines.findIndex(
      (l, j) => j > i && (l === TEXT_SECTION_START || isCompactSection(l) || l.startsWith('### ') || HEAD_END.test(l)),
    );
    return next < 0 ? lines.length : next;
  }
  const end = lines.indexOf(SECTION_END, i);
  return end < 0 ? lines.length : end;
}

/** Split report.md into the lines above the first section heading and its change and new-surface sections. */
function parse(lines: string[]): { top: string[]; sections: Section[] } {
  const start = lines.findIndex((_, i) => isCommentSection(lines, i));
  const top = start < 0 ? lines : lines.slice(0, start);
  const sections: Section[] = [];
  for (let i = Math.max(start, 0); start >= 0 && i < lines.length; i++) {
    if (!isCommentSection(lines, i)) continue;
    if (isCompactSection(lines[i])) {
      const title = lines[i].slice(0, -COMPACT_SECTION_MARKER.length);
      // The closing count is rebuilt from its number, so nothing else on the line reaches the comment.
      const more = /^_…and (\d+) more section\(s\).*original diff input/.exec(title);
      sections.push({
        title,
        body: [],
        compact: true,
        reportOmission: more ? moreSectionsLine(Number(more[1])) : undefined,
      });
      continue;
    }
    const end = sectionEnd(lines, i);
    const title = lines[i] === TEXT_SECTION_START ? i + 1 : i;
    sections.push({ title: sectionTitle(lines[title]), body: lines.slice(title + 1, end) });
    i = end === lines.length || lines[end] === SECTION_END ? end : end - 1;
  }
  return { top, sections };
}

function verifiedImageBase(raw: string | undefined): string {
  if (!raw || raw.split('/').some((s) => s === '.' || s === '..')) return '';
  return IMAGE_BASE.test(raw) || RELEASE_IMAGE_BASE.test(raw) ? raw : '';
}

const isSafeCrop = (file: string): boolean => CROP_FILE.test(file) && !file.includes('..');

/**
 * Rewrite each `opener` match outside code spans, in source order: a code span that starts
 * first owns its text, as in GitHub's renderer, so `<!--` in quoted page text stays literal.
 */
function outsideCodeSpans(text: string, opener: string, rewrite: (start: number) => { kept: string; end: number }) {
  const tokens = new RegExp(`\\\\[^\\w\\s]|\`+|${opener}`, 'g');
  let output = '';
  let start = 0;
  for (let token = tokens.exec(text); token; token = tokens.exec(text)) {
    // A backslash escape is literal text, so an escaped backtick opens no code span.
    if (token[0].startsWith('\\')) continue;
    if (token[0].startsWith('`')) {
      tokens.lastIndex = codeSpanEnd(text, tokens.lastIndex, token[0].length);
      continue;
    }
    const change = rewrite(token.index);
    output += text.slice(start, token.index) + change.kept;
    start = tokens.lastIndex = change.end;
  }
  return output + text.slice(start);
}

/** Drop HTML comments, including ones that span lines; unclosed comments are dropped to the end. */
function withoutHtmlComments(lines: string[]): string[] {
  let text = lines.join('\n');
  const close = /-->|--!>/g;
  const dropComment = (start: number) => {
    close.lastIndex = start + 4;
    const end = close.exec(text);
    return { kept: '', end: end ? close.lastIndex : text.length };
  };
  for (let i = 0; i < 64; i++) {
    const next = outsideCodeSpans(text, '<!--', dropComment).replace(/styleproof-receipt/gi, '');
    if (next === text) break;
    text = next;
  }
  // <! is not used in the tags the comment keeps; escaping it stops a leftover
  // fragment from becoming a live comment after the loop cap.
  return outsideCodeSpans(text, '<!', (start) => ({ kept: '&lt;!', end: start + 2 })).split('\n');
}

/** A crop's address: imageBase + crops/<file>?raw=1 on the report branch, imageBase + <file> on the release. */
function cropUrl(imageBase: string, file: string): string {
  return RELEASE_IMAGE_BASE.test(imageBase) ? `${imageBase}${file}` : `${imageBase}crops/${file}?raw=1`;
}

/** Only the rebaser's own crop URL (`cropUrl`). */
function srcAllowed(value: string, imageBase: string): boolean {
  if (!imageBase || UNSAFE_SRC.test(value) || /[\\%]/.test(value)) return false;
  const [prefix, suffix] = RELEASE_IMAGE_BASE.test(imageBase) ? [imageBase, ''] : [`${imageBase}crops/`, '?raw=1'];
  if (!value.startsWith(prefix) || !value.endsWith(suffix)) return false;
  return isSafeCrop(value.slice(prefix.length, value.length - suffix.length));
}

function rewriteTag(tag: string, imageBase: string): string {
  if (/^<\/?(?:source|video|picture)\b/i.test(tag)) return ' ';
  const attributes = [...htmlAttributes(tag)];
  if (attributes.some((attribute) => /^(?:srcset|poster)$/i.test(attribute[1]))) return ' ';
  const srcs = attributes.filter((attribute) => /^src$/i.test(attribute[1]));
  if (!/^<img\b/i.test(tag)) return srcs.length ? ' ' : tag;
  const [src] = srcs;
  if (srcs.length !== 1 || src[2] === undefined) return ' ';
  const value = src[2];
  const file = value.startsWith('crops/') ? value.slice(6) : '';
  if (!imageBase || !isSafeCrop(file)) return srcAllowed(value, imageBase) ? tag : ' ';
  return tag.slice(0, src.index) + ` src="${cropUrl(imageBase, file)}"` + tag.slice(src.index + src[0].length);
}

/** One markdown image at `start` (`![`). Keep it only when the dest is an allowed crop URL. */
function rewriteMarkdownImage(text: string, start: number, imageBase: string, allowTiles: boolean) {
  const altEnd = readBrackets(text, start + 1);
  if (altEnd < 0) return null;
  const dest = readParenDest(text, altEnd);
  if (!dest) {
    const refEnd = readBrackets(text, altEnd);
    return { kept: ' ', end: refEnd < 0 ? altEnd : refEnd };
  }
  const file = dest.url.startsWith('crops/') ? dest.url.slice(6) : '';
  if (imageBase && allowTiles && isSafeCrop(file)) {
    return { kept: `${text.slice(start, altEnd)}(${cropUrl(imageBase, file)})`, end: dest.end };
  }
  return { kept: srcAllowed(dest.url, imageBase) ? text.slice(start, dest.end) : ' ', end: dest.end };
}

function rewriteCropLink(text: string, start: number, imageBase: string) {
  const labelEnd = readBrackets(text, start);
  const dest = readParenDest(text, labelEnd);
  if (!dest?.url.startsWith('crops/')) return null;
  // A label with its own markup is left to the ordinary filters, as on main.
  if (/[![<`\\]/.test(text.slice(start + 1, labelEnd - 1))) return null;
  const file = dest.url.slice(6);
  const kept =
    imageBase && isSafeCrop(file)
      ? `${text.slice(start, labelEnd)}(${cropUrl(imageBase, file)})`
      : text.slice(start + 1, labelEnd - 1);
  return { kept, end: dest.end };
}

function readReferenceDefinition(text: string, start: number) {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  if (!/^[ \t]{0,3}$/.test(text.slice(lineStart, start))) return null;
  const reference = /\[[^\]\n]+\]:[ \t]*(?:\S[^\n]*|[ \t]*\n[ \t]*\S[^\n]*)/y;
  reference.lastIndex = start;
  return reference.test(text) ? { kept: '', end: reference.lastIndex } : null;
}

/** Whether an `<img>` tag's one `src` is a report crop. */
function cropSource(tag: string): boolean {
  const srcs = [...htmlAttributes(tag)].filter((attribute) => /^src$/i.test(attribute[1]));
  return srcs.length === 1 && Boolean((srcs[0][2] ?? srcs[0][3] ?? srcs[0][4])?.startsWith('crops/'));
}

/**
 * A Where map line whose crop the filter dropped keeps only its caption. The line is matched by
 * position, and only when the filter itself replaced the map, so text the filter left alone
 * (a code span, an attribute value) stays as written.
 */
function withoutDroppedMaps(raw: string[], filtered: string[]): string[] {
  if (raw.length !== filtered.length) return filtered;
  return filtered.map((line, i) => {
    const where = WHERE_LINE.exec(raw[i]);
    // The filter drops the map tag with its `<br>` and leaves one space.
    return where && line === ` <sub>${where[2]}</sub>` ? `<sub>${where[2]}</sub>` : line;
  });
}

/** Whether the text-only filter drops a report crop image from this section's body. */
function dropsCrop(section: Section): boolean {
  let dropped = false;
  filterKeptImages(withoutHtmlComments(section.body), '', false, false, section.compact, () => {
    dropped = true;
  });
  return dropped;
}

function filterKeptImages(
  lines: string[],
  imageBase: string,
  keepUnverified: boolean,
  allowTiles = false,
  compact = false,
  onCropDropped?: () => void,
): string[] {
  if (keepUnverified && !compact) return lines;
  const text = lines.join('\n');
  return rewriteInlineMarkup(
    text,
    (tag) => {
      const kept = rewriteTag(tag, imageBase);
      if (onCropDropped && kept === ' ' && /^<img\b/i.test(tag) && cropSource(tag)) onCropDropped();
      return kept;
    },
    (start) => {
      if (text[start] === '!') {
        const image = rewriteMarkdownImage(text, start, imageBase, allowTiles);
        const dest = readParenDest(text, readBrackets(text, start + 1));
        if (onCropDropped && image?.kept === ' ' && dest?.url.startsWith('crops/')) onCropDropped();
        return image;
      }
      return readReferenceDefinition(text, start) ?? (compact ? rewriteCropLink(text, start, imageBase) : null);
    },
  ).split('\n');
}

/** Omit the generated image pair rows and their state label in text-only mode. */
function textOnlyLine(line: string, body: string[], i: number, firstLabel: number): string | null {
  // The table header, delimiter and an image-only row go; a row with text beside its images stays.
  if (PAIR_ROW.test(line) && (!line.startsWith('| <img ') || isImagePairRow(line))) return null;
  // The grouped-crop caption describes a crop that text-only mode does not show.
  if (/^<sub>Showing one changed /.test(line)) return null;
  // A state label stays only when it heads a note, not a pair table. In a folded section's page
  // group, whose crops all go here, it stays: its page's notes then say the state (#1568).
  if (
    STATE_LABEL.test(line) &&
    !(firstLabel >= 0 && firstLabel < i) &&
    body
      .slice(i + 1)
      .find((l) => l)
      ?.startsWith('| Before')
  )
    return null;
  return line;
}

function mapSectionLines(
  lines: string[],
  images: boolean,
  imageBase: string,
  keepUnverified: boolean,
): Array<string | null> {
  const firstLabel = lines.findIndex((line) => SHOWN_LINE.test(line));
  return lines.map((line, i) => {
    if (APPROVAL_BOX.test(line) || RULE_LINE.test(line)) return null;
    if (images && imageBase) return line;
    if (keepUnverified) return line;
    return textOnlyLine(line, lines, i, firstLabel);
  });
}

/** One section for the comment: images when `images` is set (rebased onto `imageBase`), otherwise text only. */
function sectionLines(section: Section, images: boolean, imageBase: string, keepImages: boolean): string[] {
  const stripped = withoutHtmlComments([section.title, ...section.body]);
  const title = (stripped[0] ?? '').trimEnd();
  const body = stripped.slice(1);
  const oneSidedSurface = /· (?:new surface|REMOVED surface 🗑️|baseline repair needed ⚠️)$/.test(title);
  const keepUnverified = Boolean(images && keepImages && !imageBase);
  const mapped = mapSectionLines(body, images, imageBase, keepUnverified);
  const raw = [title, ...mapped.filter((l): l is string => l !== null)];
  const filtered = filterKeptImages(raw, imageBase, keepUnverified, oneSidedSurface, section.compact);
  const textOnly = images ? filtered : withoutDroppedMaps(raw, filtered);
  // A folded section's "Shown on" label stays only over a page whose image the comment still shows (#1544).
  const kept = keepShownLabels(oneSidedSurface && !images ? withImagePointer(textOnly) : textOnly, showsImageMarkup);
  return finalizeBlock(kept);
}

/** The caption under a one-sided surface's image tile: `<sub>after · rows-html @ 1280 · part 1 of 2 · …</sub>`. */
const ONE_SIDED_CAPTION = /^<sub>(?:after|before) · (.*?)(?: · part \d+ of \d+ · .*)?<\/sub>$/;

/**
 * A new, removed or repair-needed surface with its images dropped: one line names the page and says
 * where its image is, in place of each tile's caption and the space the image left (#1611).
 */
function withImagePointer(lines: string[]): string[] {
  const first = lines.findIndex((line) => ONE_SIDED_CAPTION.test(line));
  if (first < 0) return lines;
  const page = ONE_SIDED_CAPTION.exec(lines[first])![1];
  return lines.flatMap((line, i) => {
    if (i === first) return [`_The image of ${page} is in the full report._`];
    return ONE_SIDED_CAPTION.test(line) || (line !== '' && line.trim() === '') ? [] : [line];
  });
}

/** Re-strip comments and approval boxes after image tags have been removed, so fragments cannot join. */
function finalizeBlock(lines: string[]): string[] {
  return tidy(withoutHtmlComments(lines).filter((l) => !APPROVAL_BOX.test(l) && !RULE_LINE.test(l)));
}

/** Collapse repeated blank lines and trim the ends. */
function tidy(lines: string[]): string[] {
  const out = lines.filter((l, i) => !(l === '' && (i === 0 || lines[i - 1] === '')));
  while (out[out.length - 1] === '') out.pop();
  return out;
}

/** The summary and blocking lines only: group headings, Evidence and reach tables stay in the report. */
function openingLines(top: string[], imageBase: string, keepUnverified: boolean): string[] {
  // The report's own title is not a group heading: an unbound report opens with its warning above it.
  const end = top.findIndex((l, i) => i > 0 && HEAD_END.test(l) && !l.startsWith('## 🗺️'));
  const lines = tidy(
    withoutHtmlComments(end < 0 ? top : top.slice(0, end))
      .filter((l) => !APPROVAL_BOX.test(l) && !RULE_LINE.test(l))
      .map(pointAtFullReport),
  );
  return finalizeBlock(filterKeptImages(lines, imageBase, keepUnverified));
}

/**
 * The opening lines point at report sections the comment does not carry ("see below",
 * "see **Changed but never matched**", "listed … below"): point at the full report instead.
 */
function pointAtFullReport(line: string): string {
  return line
    .replace(/\(see (?:below|\*\*[^*]+\*\*)\)/g, '(see the full report)')
    .replace(/ below\b/g, ' in the full report');
}

type Block = { text: string; sep: string; section: boolean };

const CROPS_NOTICE = 'The crops are in the full report.';

/** Join blocks until `maxChars`, then close with what was left out; `cut` when not everything fit. */
function cutToBudget(
  blocks: Block[],
  maxChars: number,
  reportOmission: string,
): { text: string; omitted: number; cut: boolean } {
  const full = blocks.map((block, i) => (i === 0 ? block.text : block.sep + block.text)).join('');
  if (full.length + reportOmission.length <= maxChars) return { text: full + reportOmission, omitted: 0, cut: false };
  let length = full.length;
  let omitted = 0;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    length -= block.text.length + (i === 0 ? 0 : block.sep.length);
    omitted += Number(block.section);
    const closing = moreLine(omitted) + reportOmission;
    if (length + closing.length <= maxChars) return { text: full.slice(0, length) + closing, omitted, cut: true };
  }
  return { text: '', omitted, cut: true };
}

/**
 * The note where the comment stops at GitHub's size limit: it says why, how many changes it left
 * out, and what to do (QA18-05). The approval box may sit
 * between it and the link, so it says where the link is rather than ending on a colon.
 */
const moreLine = (left: number): string =>
  left
    ? `\n\n_This comment reached GitHub's size limit. ${left} more ${left === 1 ? 'change is' : 'changes are'} listed in the full report: open it from the link at the end of this comment._`
    : "\n\n_This comment reached GitHub's size limit. The rest is in the full report: open it from the link at the end of this comment._";

type CommentOptions = {
  imageBase?: string;
  /** Keep image lines as they are: the caller already made their sources resolvable (the README example). */
  keepImages?: boolean;
  maxChars?: number;
};

/**
 * The comment's report content, inside `maxChars`. When report.md is folded across pages (gap 4),
 * pass the unfolded report (report.unfolded.md) as `unfolded`, and, when it also folds the same
 * change on different elements (#1512), the identical-only one (report.identical-folded.md) as
 * `identical`: the comment is built from the first of report.md and `identical` that `maxChars`
 * cuts nothing from; otherwise from the unfolded report with the same budget, which is main's comment.
 */
export function reportCommentSummary(
  markdown: string,
  options: CommentOptions & { unfolded?: string; identical?: string } = {},
): string {
  const { unfolded, identical, ...budget } = options;
  if (unfolded === undefined) return commentFor(markdown, budget).text;
  for (const version of identical === undefined ? [markdown] : [markdown, identical]) {
    const folded = commentFor(version, budget);
    if (!folded.cut) return folded.text;
  }
  return commentFor(unfolded, budget).text;
}

/** The comment from one report.md, and whether `maxChars` cut anything from it. */
function commentFor(markdown: string, options: CommentOptions): { text: string; cut: boolean } {
  const lines = markdown.split('\n');
  if (
    !lines.some(
      (line) =>
        isCompactSection(line) ||
        line.startsWith('<!-- styleproof-section ') ||
        line.startsWith('<!-- styleproof-captured '),
    )
  ) {
    const headEnd = lines.findIndex((line) => line.startsWith('### '));
    return { text: headEnd > 0 ? lines.slice(0, headEnd).join('\n').trim() : '## 🗺️ StyleProof report', cut: false };
  }
  const imageBase = verifiedImageBase(options.imageBase);
  const keepImages = Boolean(options.keepImages);
  const images = Boolean(imageBase || keepImages);
  const keepUnverified = Boolean(images && keepImages && !imageBase);
  const { top, sections } = parse(markdown.split('\n'));
  const changes = sections.filter((s) => !s.reportOmission);
  const sectionBlocks: Block[] = changes.map((s) => ({
    text: sectionLines(s, images, imageBase, keepImages).join('\n'),
    sep: '\n\n',
    section: true,
  }));
  const opening = openingLines(top, imageBase, keepUnverified);
  const omission = sections.find((section) => section.reportOmission)?.reportOmission;
  const fit = {
    sections: sectionBlocks,
    maxChars: options.maxChars ?? COMMENT_SUMMARY_MAX_CHARS,
    suffix: omission ? `\n\n${omission}` : '',
    dropsCrops: !images && changes.some(dropsCrop),
  };
  const full = fitComment(opening, fit);
  if (!full.cut) return full;
  // The named added or removed elements never cost anything else the comment carries (#1611).
  const lean = withoutNamedElements(opening);
  return lean.length === opening.length ? full : fitComment(lean, fit);
}

type CommentFit = { sections: Block[]; maxChars: number; suffix: string; dropsCrops: boolean };

/** The opening and the sections inside the budget, with the crops notice when it costs no section. */
function fitComment(opening: string[], fit: CommentFit): { text: string; cut: boolean } {
  const withOpening = (lines: string[]): Block[] => [
    ...lines.map((text) => ({ text, sep: '\n', section: false })),
    ...fit.sections,
  ];
  const plain = cutToBudget(withOpening(opening), fit.maxChars, fit.suffix);
  if (!fit.dropsCrops) return { text: plain.text, cut: plain.cut };
  // Say once where the crops are, but never at the cost of a change section (a dropped notice is a cut).
  const noticed = cutToBudget(withOpening([...opening, '', CROPS_NOTICE]), fit.maxChars, fit.suffix);
  return noticed.omitted <= plain.omitted ? { text: noticed.text, cut: noticed.cut } : { text: plain.text, cut: true };
}

const STRUCTURE_COUNT = /^🧱 \*\*\d+ visible elements? (?:was|were) added or removed\*\*/;

/** The opening without the list naming a 🧱 count's elements (the blank line and `- ` lines under it). */
function withoutNamedElements(opening: string[]): string[] {
  const at = opening.findIndex((line) => STRUCTURE_COUNT.test(line));
  if (at < 0 || opening[at + 1] !== '' || !opening[at + 2]?.startsWith('- ')) return opening;
  let end = at + 2;
  while (opening[end]?.startsWith('- ')) end++;
  return [...opening.slice(0, at + 1), ...opening.slice(end)];
}
