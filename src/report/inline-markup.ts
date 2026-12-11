type Replacement = { kept: string; end: number };

/** Read whole attribute values so text inside an alt attribute cannot become a src. */
export function htmlAttributes(tag: string) {
  return tag.matchAll(/\s+([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g);
}

/** Where a code span opened by `length` backticks ends, or `start` when the run is literal. */
export function codeSpanEnd(text: string, start: number, length: number): number {
  const ticks = /`+/g;
  ticks.lastIndex = start;
  for (let close = ticks.exec(text); close; close = ticks.exec(text)) {
    if (close[0].length === length) {
      return /\n[ \t]*\n/.test(text.slice(start, close.index)) ? start : ticks.lastIndex;
    }
  }
  return start;
}

/**
 * Whether a line shows an image: an `<img>` tag or a Markdown image (`![`) outside the line's inline
 * code spans and backslash escapes, read as rewriteInlineMarkup reads them, so a class name such as
 * `` `span.![mask-type:luminance]` `` in a caption is text, not an image (#1568).
 */
export function showsImageMarkup(line: string): boolean {
  const tokens = /\\[^\w\s]|`+|<img\b|!\[/gi;
  for (let token = tokens.exec(line); token; token = tokens.exec(line)) {
    if (token[0].startsWith('`')) tokens.lastIndex = codeSpanEnd(line, tokens.lastIndex, token[0].length);
    else if (!token[0].startsWith('\\')) return true;
  }
  return false;
}

/** A fence opener's marker; a backtick run followed by another backtick is a code span, not a fence. */
function fenceMarker(line: string): string | null {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match || (match[1][0] === '`' && match[2].includes('`'))) return null;
  return match[1];
}

/** CommonMark HTML block type 1: it runs to the line holding its closing tag. */
const RAW_OPEN = /^ {0,3}<(pre|script|style|textarea)(?=[\s>]|$)/i;

/**
 * Which lines Markdown shows as written: each line of a fenced code block or of a raw HTML block
 * (`<pre>`, `<script>`, `<style>`, `<textarea>`), its opening and closing lines included (#1568).
 * An unclosed block runs to the end.
 */
export function literalLines(lines: string[]): boolean[] {
  let fence: string | null = null;
  let raw: string | null = null;
  return lines.map((line) => {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (close?.[0] === fence[0] && close.length >= fence.length) fence = null;
      return true;
    }
    if (raw) {
      if (line.toLowerCase().includes(`</${raw}>`)) raw = null;
      return true;
    }
    fence = fenceMarker(line);
    raw = fence ? null : (RAW_OPEN.exec(line)?.[1].toLowerCase() ?? null);
    if (raw && line.toLowerCase().includes(`</${raw}>`)) raw = null;
    return Boolean(fence) || RAW_OPEN.test(line);
  });
}

/** Walk inline report markup in source order. A complete tag or code span owns its contents. */
export function rewriteInlineMarkup(
  text: string,
  html: (tag: string) => string,
  markdown: (start: number) => Replacement | null,
): string {
  const tokens =
    /\\[^\w\s]|`+|<\/?[a-z][\w-]*(?=[\s/>])(?:"[^"]*"|'[^']*'|[^<>"'])*>(?:<br>(?=<sub>))?|<\/?(?:img|source|video|picture)\b|!?\[/gi;
  let output = '';
  let start = 0;
  for (let token = tokens.exec(text); token; token = tokens.exec(text)) {
    const raw = token[0];
    if (raw.startsWith('`')) {
      tokens.lastIndex = codeSpanEnd(text, tokens.lastIndex, raw.length);
      continue;
    }
    if (raw.startsWith('\\')) continue;
    const change = raw.startsWith('<') ? { kept: html(raw), end: tokens.lastIndex } : markdown(token.index);
    if (!change) continue;
    output += text.slice(start, token.index) + change.kept;
    start = tokens.lastIndex = change.end;
  }
  return output + text.slice(start);
}

/** Read `[...]` starting at `[`, allowing one level of nested brackets. */
export function readBrackets(text: string, open: number): number {
  if (text[open] !== '[') return -1;
  let depth = 1;
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] === '[') depth++;
    else if (text[i] === ']') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

const skipMdSpace = (text: string, i: number): number => {
  while (text[i] === ' ' || text[i] === '\t' || text[i] === '\n') i++;
  return i;
};

function readUrlToken(text: string, i: number): { url: string; end: number } | null {
  if (text[i] === '<') {
    const close = text.indexOf('>', i + 1);
    return close < 0 ? null : { url: text.slice(i + 1, close), end: close + 1 };
  }
  const start = i;
  while (i < text.length && !/[)\s]/.test(text[i])) i++;
  return { url: text.slice(start, i), end: i };
}

function skipMdTitle(text: string, i: number): number {
  if (text[i] === '"' || text[i] === "'") return text.indexOf(text[i], i + 1);
  if (text[i] === '(') return text.indexOf(')', i + 1);
  return i;
}

/** Read `(url)` / `(<url>)` / `( url "title" )` starting at `(`. */
export function readParenDest(text: string, open: number): { url: string; end: number } | null {
  if (text[open] !== '(') return null;
  const tok = readUrlToken(text, skipMdSpace(text, open + 1));
  if (!tok) return null;
  let i = skipMdSpace(text, tok.end);
  if (text[i] === '"' || text[i] === "'" || text[i] === '(') {
    const titleEnd = skipMdTitle(text, i);
    if (titleEnd < 0) return null;
    i = skipMdSpace(text, titleEnd + (titleEnd === i ? 0 : 1));
  }
  return text[i] === ')' ? { url: tok.url, end: i + 1 } : null;
}
