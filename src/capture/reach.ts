// Served-rule ledger for Change Reach (#991): every CSS leaf rule the page serves,
// and whether it matched a compared element while the map was read. Chromium's rule usage
// tracking reports the matched ranges, captured forced states included; the
// stylesheet text names the rules. Stylesheets StyleProof injects never enter it.
import { createHash } from 'node:crypto';
import { registerStyleProofSession } from './script-coverage-ownership.js';
import { captureExpression } from './script-evaluation.js';
import type { CDPSession, Page } from '@playwright/test';
import type { BoxDeclarations, ServedRule, ServedRules, StyleMap } from './types.js';
import { GENERATED_PSEUDOS } from '../pseudo-references.js';

type FrameTree = { frame: { id: string; parentId?: string }; childFrames?: FrameTree[] };

type UsedRange = { startOffset: number; endOffset: number };
type SheetHeader = {
  styleSheetId: string;
  sourceURL: string;
  origin: string;
  isInline: boolean;
  isConstructed?: boolean;
  frameId?: string;
  ownerNode?: number;
};

const digest = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 16);
// Grouping at-rules hold rules; every other block is a leaf (style rule, @keyframes, @font-face…).
const GROUPING = /^@(media|supports|layer|container|scope|document|starting-style)\b/i;
// Mirror PSEUDOS in capturePage (browser.ts), which is serialized and cannot be imported.
const CAPTURED_PSEUDO_ELEMENTS = new Set(['::before', '::after', '::marker', '::placeholder', ...GENERATED_PSEUDOS]);
// Mirrors the pseudo-elements browser.ts snapSubtree reads under a forced state (serialized, so not importable).
// ::marker is left out: forced reads skip it on fields.
const FORCED_PSEUDO_ELEMENTS = new Set(['::before', '::after', '::placeholder']);
const FORM_STATE_PSEUDO_CLASSES = ['checked', 'disabled', 'placeholder-shown'] as const;
// Pseudo-classes whose matching depends only on what comparedSnapshot fingerprints. Any other state
// (validity, open, defined, direction, design mode, visited, future pseudo-classes) is never attributed.
const FINGERPRINTED_PSEUDO_CLASSES = new Set([
  'is',
  'where',
  'not',
  'has',
  'root',
  'scope',
  'empty',
  'first-child',
  'last-child',
  'only-child',
  'first-of-type',
  'last-of-type',
  'only-of-type',
  'nth-child',
  'nth-last-child',
  'nth-of-type',
  'nth-last-of-type',
  'link',
  'any-link',
  'lang',
  'target',
  'checked',
  'disabled',
  'enabled',
  'required',
  'optional',
  'placeholder-shown',
]);
class ReachUnknownError extends Error {
  constructor(readonly reason: string) {
    super(`styleproof: served CSS reach is unknown: ${reason}`);
    this.name = 'ReachUnknownError';
  }
}

function unknown(detail: string): never {
  throw new ReachUnknownError(detail);
}

/** A CSS escape includes up to six hex digits and their optional whitespace terminator. */
function escapeEnd(text: string, i: number): number {
  const escape = /^\\(?:[\da-f]{1,6}(?:\r\n|[ \t\r\n\f])?|\r\n|[^\r])/i.exec(text.slice(i));
  if (!escape) unknown('unterminated escape');
  return i + escape[0].length;
}

/** Strings, escapes and comments are opaque to delimiter and whitespace scans. */
function opaqueEnd(text: string, i: number): number {
  if (text.startsWith('/*', i)) {
    const end = text.indexOf('*/', i + 2);
    if (end === -1) unknown('unterminated comment');
    return end + 2;
  }
  if (text[i] === '\\') return escapeEnd(text, i);
  const quote = text[i];
  if (quote !== '"' && quote !== "'") return i;
  for (let end = i + 1; end < text.length;) {
    if (text[end] === quote) return end + 1;
    if (/[\r\n\f]/.test(text[end])) unknown('newline in string');
    end = text[end] === '\\' ? escapeEnd(text, end) : end + 1;
  }
  return unknown('unterminated string');
}

/** Next delimiter outside strings, comments, escapes and balanced component values. */
function delimiter(text: string, from: number, stops: string): number {
  const stack: string[] = [];
  const closes: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  for (let i = from; i < text.length; i++) {
    const end = opaqueEnd(text, i);
    if (end > i) {
      i = end - 1;
      continue;
    }
    const ch = text[i];
    if (!stack.length && stops.includes(ch)) return i;
    if (closes[ch]) stack.push(closes[ch]);
    else if (')]}'.includes(ch) && stack.pop() !== ch) unknown('unbalanced delimiter');
  }
  if (stack.length) unknown('unclosed block or component value');
  return text.length;
}

/** Collapse only CSS whitespace outside opaque tokens, preserving their significant contents. */
function collapse(text: string): string {
  let result = '';
  let space = '';
  for (let i = 0; i < text.length;) {
    const end = opaqueEnd(text, i);
    if (end === i && /[ \t\r\n\f]/.test(text[i])) {
      if (result) space = ' ';
      i++;
    } else {
      result += space + text.slice(i, end > i ? end : i + 1);
      space = '';
      i = end > i ? end : i + 1;
    }
  }
  return result;
}

function skipTrivia(text: string, from: number, to: number): number {
  let i = from;
  while (i < to) {
    if (text.startsWith('/*', i)) i = opaqueEnd(text, i);
    else if (/[ \t\r\n\f]/.test(text[i])) i++;
    else break;
  }
  return i;
}

type LeafRule = { chain: string[]; prelude: string; body: string; start: number; end: number };

/** Leaf rules with their offsets, keeping the at-rule chain separate from selector combinators. */
function leafRules(text: string): LeafRule[] {
  const rules: LeafRule[] = [];
  const walk = (from: number, to: number, chain: string[]): void => {
    for (let i = skipTrivia(text, from, to); i < to; i = skipTrivia(text, i, to)) {
      const brace = delimiter(text, i, '{;}');
      if (text[brace] === ';' && text[i] === '@') {
        i = brace + 1;
        continue;
      }
      if (brace >= to || text[brace] !== '{') unknown('unsupported rule prelude');
      const close = delimiter(text, brace + 1, '}');
      if (close >= to) unknown('unclosed rule block');
      const prelude = collapse(text.slice(i, brace));
      if (GROUPING.test(prelude)) walk(brace + 1, close, [...chain, prelude]);
      else
        rules.push({
          chain,
          prelude,
          body: collapse(text.slice(brace + 1, close)),
          start: i,
          end: close + 1,
        });
      i = close + 1;
    }
  };
  walk(0, text.length, []);
  return rules;
}

/** Complete declaration values, including semicolons in strings/functions/custom-property blocks. */
function declarations(body: string): [string, string][] {
  const result: [string, string][] = [];
  for (let i = skipTrivia(body, 0, body.length); i < body.length;) {
    const end = delimiter(body, i, ';');
    const colon = delimiter(body.slice(0, end), i, ':{');
    if (body[colon] !== ':') unknown('nested rule or unsupported declaration');
    const property = collapse(body.slice(i, colon));
    if (!/^(?:--)?[\w-]+$/.test(property)) unknown('unsupported declaration name');
    const value = body.slice(colon + 1, end);
    if (!property.startsWith('--') && delimiter(value, 0, '{') < value.length)
      unknown('nested rule or unsupported declaration value');
    result.push([property, collapse(value)]);
    i = skipTrivia(body, end + 1, body.length);
  }
  return result;
}

/** Skip opaque text, but reject escaped function names that could spell var(). */
function referenceEnd(text: string, i: number): number {
  let end = opaqueEnd(text, i);
  if (text[i] !== '\\') return end;
  while (/[\w\u0080-\uffff-]/.test(text[end] ?? '') || text[end] === '\\') {
    end = text[end] === '\\' ? escapeEnd(text, end) : end + 1;
  }
  if (text[end] === '(') unknown('unsupported var() reference');
  return end;
}

/** Custom properties `text` reads through `var()`, past comments and in any case; a name it cannot parse is unknown. */
function varReads(text: string): string[] {
  const names: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const end = referenceEnd(text, i);
    if (end > i) {
      i = end - 1;
      continue;
    }
    if (!/^var\(/i.test(text.slice(i, i + 4)) || /[\w-]/.test(text[i - 1] ?? '')) continue;
    const start = skipTrivia(text, i + 4, text.length);
    const name = /^--[\w-]+/.exec(text.slice(start))?.[0];
    const after = name ? skipTrivia(text, start + name.length, text.length) : start;
    if (!name || (text[after] !== ',' && text[after] !== ')')) unknown('unsupported var() reference');
    names.push(name);
    i = start + name.length - 1;
  }
  return names;
}

/** The custom properties a body declares (name → value digest) and the ones it reads through `var()`. */
function customProperties(body: string, values: [string, string][]): Pick<ServedRule, 'vars' | 'uses' | 'aliases'> {
  const declared = values.filter(([property]) => property.startsWith('--'));
  const read = [...new Set(varReads(body))];
  const aliases: Record<string, string[]> = {};
  for (const [name, value] of declared) {
    const reads = varReads(value);
    if (reads.length) aliases[name] = [...new Set([...(aliases[name] ?? []), ...reads])].sort();
  }
  return {
    ...(declared.length ? { vars: Object.fromEntries(declared.map(([name, value]) => [name, digest(value)])) } : {}),
    ...(read.length ? { uses: read } : {}),
    ...(Object.keys(aliases).length ? { aliases } : {}),
  };
}

function commaValues(value: string): string[] {
  const values: string[] = [];
  for (let i = 0; i < value.length;) {
    const end = delimiter(value, i, ',');
    values.push(value.slice(i, end).trim());
    i = end + 1;
  }
  return values;
}

function fontFamily(family: string): string {
  if (family[0] === '"' || family[0] === "'") {
    if (opaqueEnd(family, 0) !== family.length) unknown('unsupported font family');
    return family.slice(1, -1);
  }
  if (!/^[-\w]+(?: [-\w]+)*$/.test(family)) unknown('unsupported font family');
  return family;
}

/** Literal names and every identifier sub-run, including inside function arguments. */
function candidateToken(value: string): { text: string; identifier: boolean } {
  const number = /^[+-]?(?:\d*\.\d+|\d+)(?:[eE][+-]?\d+)?(?:[\w-]+|%)?/.exec(value);
  const identifier = /^(?:--|-?[_a-zA-Z\u0080-\uffff])[\w\u0080-\uffff-]*/.exec(value);
  return { text: number?.[0] ?? identifier?.[0] ?? value[0], identifier: !number && !!identifier };
}

function identifierSuffixes(run: string[]): string[] {
  return run.map((_, start) => run.slice(start).join(' '));
}

function unsupportedFunction(name: string, call: boolean, allowVars: boolean): boolean {
  if (!call) return false;
  return /^(?:(?:env|attr|inherit|ident)$|--)/i.test(name) || (!allowVars && /^var$/i.test(name));
}

function candidateNames(value: string, allowVars = false): string[] {
  if (value.includes('\\')) unknown('unsupported font or animation dependency');
  const names: string[] = [];
  let run: string[] = [];
  for (let i = 0; i < value.length;) {
    const end = referenceEnd(value, i);
    if (/["']/.test(value[i])) {
      names.push(value.slice(i + 1, end - 1));
      run = [];
    }
    if (end > i) {
      i = end;
      continue;
    }
    if (/\s/.test(value[i])) {
      i++;
      continue;
    }
    const token = candidateToken(value.slice(i));
    const functionName = token.identifier && value[i + token.text.length] === '(';
    if (unsupportedFunction(token.text, functionName, allowVars)) unknown('unsupported font or animation dependency');
    if (token.identifier && !functionName) {
      run.push(token.text);
      identifierSuffixes(run).forEach((appended) => names.push(appended));
    } else {
      run = [];
    }
    i += token.text.length;
  }
  return names;
}

/** Reject substitutions that can assemble a family across token boundaries. */
function adjacencyLiteral(
  value: string,
  i: number,
  opaque: number,
  token: string,
): { text: string; variable: boolean; numeric: boolean } {
  return {
    text: value.slice(i, opaque > i ? opaque : i + token.length),
    variable: false,
    numeric: opaque === i && /^[+.-]?\d/.test(token),
  };
}

function adjacencyCall(
  value: string,
  end: number,
  name: string,
  components: boolean,
): { variable: boolean; atomic: boolean; inspect: boolean } {
  const call = value[end] === '(';
  const variable = call && /^var$/i.test(name);
  const url = call && /^url$/i.test(name);
  return {
    variable,
    atomic: variable || url || (components && call),
    inspect: variable || (components && call && !url),
  };
}

function adjacencyTokens(value: string, components = false): { text: string; variable: boolean; numeric: boolean }[] {
  const tokens: { text: string; variable: boolean; numeric: boolean }[] = [];
  for (let i = 0; i < value.length;) {
    const significant = skipTrivia(value, i, value.length);
    if (significant > i) {
      i = significant;
      continue;
    }
    const opaque = referenceEnd(value, i);
    const token = candidateToken(value.slice(i));
    const { variable, atomic, inspect } = adjacencyCall(value, i + token.text.length, token.text, components);
    if (atomic) {
      const start = i + token.text.length + 1;
      const close = delimiter(value, start, ')');
      if (inspect) guardVarAdjacency(value.slice(start, close));
      tokens.push({ text: value.slice(i, close + 1), variable, numeric: false });
      i = close + 1;
    } else {
      tokens.push(adjacencyLiteral(value, i, opaque, token.text));
      i = opaque > i ? opaque : i + token.text.length;
    }
  }
  return tokens;
}

function guardVarAdjacency(value: string): void {
  const tokens = adjacencyTokens(value);
  tokens.forEach((token, index) => {
    if (!token.variable) return;
    const left = tokens[index - 1];
    const right = tokens[index + 1];
    if (
      (left && !left.numeric && ![',', '/', '('].includes(left.text)) ||
      (right && !right.numeric && ![',', '/', ')'].includes(right.text))
    )
      unknown('font substitution can join a family name');
  });
}

type FontComponent = ReturnType<typeof adjacencyTokens>[number];
type FontAdjacency = { components: FontComponent[]; pairs: number[] };
const PRESIZE = /^(normal|italic|oblique|small-caps|bold|bolder|lighter|(ultra-|extra-|semi-)?(condensed|expanded))$/i;
const MATH = /^(calc|min|max|clamp|round|mod|rem|abs|sign)\(/i;

function rejectedPair(left: FontComponent, right: FontComponent): boolean {
  const badRight = left.variable && !right.numeric && ![',', '/', ')'].includes(right.text);
  const badLeft = right.variable && !left.numeric && ![',', '/', '('].includes(left.text);
  return badRight || badLeft;
}

function fontAdjacency(value: string): FontAdjacency {
  const components = adjacencyTokens(value, true);
  const pairs = components.flatMap((component, index) =>
    components[index + 1] && rejectedPair(component, components[index + 1]) ? [index] : [],
  );
  return { components, pairs };
}

type FontPredicate = 'presize' | 'single' | 'left' | 'right';
function substitutions(component: FontComponent, values: [string, string][]): { name: string; values: string[] } {
  const start = component.text.indexOf('(') + 1;
  const body = component.text.slice(start, -1);
  const comma = delimiter(body, 0, ',');
  const name = varReads(component.text)[0];
  const candidates = values.filter(([property]) => property === name).map(([, value]) => value);
  if (comma < body.length) candidates.push(body.slice(comma + 1));
  return { name, values: candidates };
}

function allSubstitutions(
  component: FontComponent,
  predicate: FontPredicate,
  values: [string, string][],
  visited: ReadonlySet<string>,
): boolean {
  const subs = substitutions(component, values);
  if (visited.has(subs.name)) return false;
  const next = new Set([...visited, subs.name]);
  return subs.values.every((value) => fontPredicate(adjacencyTokens(value, true), predicate, values, next));
}

function componentPredicate(
  component: FontComponent,
  predicate: FontPredicate,
  values: [string, string][],
  visited: ReadonlySet<string>,
): boolean {
  if (component.variable) return allSubstitutions(component, predicate, values, visited);
  if (predicate === 'presize') return PRESIZE.test(component.text);
  const ident = /^(?:--|-?[_a-zA-Z\u0080-\uffff])[\w\u0080-\uffff-]*$/.test(component.text);
  if (predicate === 'single') return component.numeric || ident || MATH.test(component.text);
  return (
    component.numeric ||
    /^["']/.test(component.text) ||
    [',', '/'].includes(component.text) ||
    MATH.test(component.text)
  );
}

function fontPredicate(
  components: FontComponent[],
  predicate: FontPredicate,
  values: [string, string][],
  visited: ReadonlySet<string>,
): boolean {
  if (predicate === 'presize')
    return components.every((component) => componentPredicate(component, predicate, values, visited));
  if (predicate === 'single')
    return (
      !components.length || (components.length === 1 && componentPredicate(components[0], predicate, values, visited))
    );
  if (!components.length) return false;
  return componentPredicate(
    predicate === 'left' ? components[0] : components[components.length - 1],
    predicate,
    values,
    visited,
  );
}

function safeFontPair(
  components: FontComponent[],
  index: number,
  boundary: number,
  values: [string, string][],
): boolean {
  const left = components[index];
  const right = components[index + 1];
  if (index < boundary || (index === boundary && !left.variable)) return true;
  if (left.variable && components[index - 1]?.text === '/' && allSubstitutions(left, 'single', values, new Set()))
    return true;
  return fontPredicate([left], 'right', values, new Set()) || fontPredicate([right], 'left', values, new Set());
}

function guardFontShorthand(adjacency: FontAdjacency, values: [string, string][]): void {
  const { components, pairs } = adjacency;
  const first = components.findIndex((component) => !componentPredicate(component, 'presize', values, new Set()));
  const boundary = first < 0 ? components.length : first;
  if (pairs.some((index) => !safeFontPair(components, index, boundary, values)))
    unknown('font substitution can join a family name');
}

/** Identifiers in `animation`/`font` declarations: candidate @keyframes and @font-face names. */
function referencedNames(values: [string, string][]): {
  names: string[];
  vars: string[];
  adjacencies: FontAdjacency[];
} {
  const adjacencies: FontAdjacency[] = [];
  const vars: string[] = [];
  const names = values.flatMap(([property, value]) => {
    if (!/^(animation(?:-name)?|font(?:-family)?)$/i.test(property)) return [];
    if (/\\/.test(value)) unknown('unsupported font or animation dependency');
    const font = /^font/i.test(property);
    if (font) {
      if (/^font$/i.test(property)) adjacencies.push(fontAdjacency(value));
      else guardVarAdjacency(value);
      varReads(value).forEach((appended) => vars.push(appended));
    }
    const candidates = candidateNames(value, font);
    if (/^font-family$/i.test(property) && !/\/\*|\(/.test(value)) return commaValues(value).map(fontFamily);
    if (/^font/i.test(property)) return candidates;
    if (candidates.some((name) => !/^[-\w ]+$/.test(name)) || /["']/.test(value.replace(/\/\*[\s\S]*?\*\//g, '')))
      unknown('unsupported animation dependency');
    if (/\/\*|\(/.test(value)) return candidates;
    return value.split(/[\s,]+/).filter((t) => /^(?:--|-?[_a-zA-Z])[\w-]*$/.test(t));
  });
  return { names: [...new Set(names)], vars: [...new Set(vars)], adjacencies };
}

/**
 * Ledger entries for one stylesheet's text, marking a rule used when a matched range
 * from rule usage overlaps it. @keyframes and @font-face are never reported used:
 * rule usage only covers style rules, so their reach resolves through `refs`.
 */
export function servedRulesOf(text: string, used: readonly UsedRange[]): Omit<ServedRule, 'sheet'>[] {
  guardAmbiguousURLs(text);
  const entries = servedEntries(text, used);
  fontVarRefs(entries);
  return entries.map((entry) => entry.rule);
}

type ServedEntry = {
  rule: Omit<ServedRule, 'sheet'>;
  chain: string[];
  prelude: string;
  fontVars: string[];
  adjacencies: FontAdjacency[];
  customValues: [string, string][];
};

function servedEntries(text: string, used: readonly UsedRange[]): ServedEntry[] {
  return leafRules(text).map((rule) => {
    const keyframes = /^@(?:-\w+-)?keyframes\b/i.test(text.slice(rule.start));
    const values = keyframes
      ? leafRules(rule.body).flatMap((frame) => declarations(frame.body))
      : declarations(rule.body);
    const propertyName = /^@property\s+(--[\w-]+)$/i.exec(rule.prelude)?.[1];
    if (/^@property\b/i.test(rule.prelude) && !propertyName) unknown('unsupported property registration name');
    const { names: refs, vars: fontVars, adjacencies } = referencedNames(values);
    if (/^@font-face$/i.test(rule.prelude) && values.some(([property]) => /^font$/i.test(property)))
      unknown('unsupported font or animation dependency');
    return {
      chain: rule.chain,
      prelude: rule.prelude,
      fontVars,
      adjacencies,
      customValues: values.flatMap(([name, value]) =>
        name.startsWith('--')
          ? [[name, value] as [string, string]]
          : propertyName && name.toLowerCase() === 'initial-value'
            ? [[propertyName, value] as [string, string]]
            : [],
      ),
      rule: {
        key: [...rule.chain, rule.prelude].join(' > '),
        hash: digest(rule.body),
        ...(used.some((r) => r.startOffset < rule.end && r.endOffset > rule.start) ? { used: true as const } : {}),
        ...customProperties(rule.body, values),
        ...(refs.length ? { refs } : {}),
      },
    };
  });
}

/** Union every possible declaration and registration, never a cascade winner. */
function fontVarRefs(entries: ServedEntry[], registrations: [string, string][] = []): Set<string> {
  const values = [...entries.flatMap((entry) => entry.customValues), ...registrations];
  const closure = new Set<string>();
  for (const entry of entries) {
    entry.adjacencies.forEach((adjacency) => guardFontShorthand(adjacency, values));
    const visited = new Set<string>();
    const pending = [...entry.fontVars];
    const names = new Set(entry.rule.refs ?? []);
    while (pending.length) {
      const name = pending.pop()!;
      if (visited.has(name)) continue;
      visited.add(name);
      closure.add(name);
      // Undeclared variables are guaranteed-invalid: inherited/initial families
      // are covered by the other rules' refs, so no invented family is needed.
      for (const [, value] of values.filter(([property]) => property === name)) {
        guardVarAdjacency(value);
        candidateNames(value, true).forEach((candidate) => names.add(candidate));
        varReads(value).forEach((appended) => pending.push(appended));
      }
    }
    if (names.size) entry.rule.refs = [...names].sort();
  }
  return closure;
}

/** Guard every read stylesheet: unquoted URLs do not share the reader's boundaries. */
function guardAmbiguousURLs(text: string): void {
  if (/url\((?![ \t\n\r\f]*['"])(?:\\[\s\S]|[^)\\])*?(?:\/\*|['"(])/i.test(text))
    unknown('ambiguous unquoted URL dependency');
  for (let open = text.indexOf('('); open !== -1; open = text.indexOf('(', open + 1)) {
    const prefix = text.slice(Math.max(0, open - 32), open);
    if (!prefix.includes('\\')) continue;
    const ident = /(?:[\w\u0080-\uffff-]|\\(?:[\da-f]{1,6}(?:\r\n|[ \t\r\n\f])?|[^\r\n\f\da-f]))+$/i.exec(prefix)?.[0];
    if (!ident?.includes('\\')) continue;
    const decoded = ident.replace(
      /\\(?:([\da-f]{1,6})(?:\r\n|[ \t\r\n\f])?|([^\r\n\f\da-f]))/gi,
      (_escape, hex: string | undefined, literal: string) => {
        if (!hex) return literal;
        const point = Number.parseInt(hex, 16);
        return String.fromCodePoint(
          !point || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff) ? 0xfffd : point,
        );
      },
    );
    if (decoded.toLowerCase() === 'url') unknown('ambiguous unquoted URL dependency');
  }
}

type InlineRoot = { backendNodeId: number; count: number };
type InlineSummary = { names: string[]; reader: boolean; count: number };

/** Partition the pierced snapshot by document/shadow root; UA trees are excluded. */
function inlineRoots(root: DocumentNode): InlineRoot[] {
  const roots: InlineRoot[] = [];
  const collect = (scope: DocumentNode): void => {
    let count = 0;
    const visit = (node: DocumentNode): void => {
      if (node.attributes?.some((name, index) => index % 2 === 0 && name.toLowerCase() === 'style')) count++;
      node.children?.forEach(visit);
      node.shadowRoots?.filter((shadow) => shadow.shadowRootType !== 'user-agent').forEach(collect);
      if (node.contentDocument) collect(node.contentDocument);
    };
    visit(scope);
    if (!count) return;
    if (scope.backendNodeId === undefined) unknown('inline root identity unavailable');
    roots.push({ backendNodeId: scope.backendNodeId, count });
  };
  // Cross-process frames absent from the pierced snapshot remain outside coverage;
  // custom properties and inheritance cannot cross document boundaries.
  collect(root);
  return roots;
}

/** Serialized into Chromium: ask only about parsed names and possible readers. */
function parsedInlineStyles(this: Document | ShadowRoot): InlineSummary {
  const elements = [...this.querySelectorAll('[style]')];
  const names = new Set<string>();
  let reader = false;
  for (const element of elements) {
    const style = (element as HTMLElement | SVGElement | MathMLElement).style;
    if (!style) continue;
    const declared = new Set(Array.from(style));
    [...declared].filter((name) => name.startsWith('--')).forEach((name) => names.add(name));
    const longhandReader = ['font-family', 'animation-name'].some((property) => {
      const value = style.getPropertyValue(property);
      return declared.has(property) && (value === '' || /[(\\]/.test(value));
    });
    const shorthandReader = ['font', 'animation'].some((property) => style.getPropertyValue(property).includes('('));
    reader ||= longhandReader || shorthandReader;
  }
  return { names: [...names], reader, count: elements.length };
}

function inlineSummary(value: unknown, count: number): InlineSummary {
  if (!value || typeof value !== 'object') unknown('inline styles not returned by value');
  const summary = value as Partial<InlineSummary>;
  if (summary.count !== count) unknown('inline styles changed while reading');
  if (
    !Array.isArray(summary.names) ||
    !summary.names.every((name) => typeof name === 'string') ||
    typeof summary.reader !== 'boolean'
  )
    unknown('invalid inline styles result');
  return summary as InlineSummary;
}

async function inlineStyles(client: CDPSession, root: DocumentNode): Promise<InlineSummary[]> {
  const summaries: InlineSummary[] = [];
  for (const scope of inlineRoots(root)) {
    try {
      const { object } = await client.send('DOM.resolveNode', { backendNodeId: scope.backendNodeId });
      if (!object.objectId) unknown('inline root object unavailable');
      const response = await client.send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        functionDeclaration: captureExpression(parsedInlineStyles.toString()),
        returnByValue: true,
      });
      if (response.exceptionDetails || response.result.objectId) unknown('inline styles evaluation failed');
      summaries.push(inlineSummary(response.result.value, scope.count));
    } catch (error) {
      if (error instanceof Error && error.message.includes('inline styles changed while reading')) throw error;
      unknown('inline styles unavailable or changed while reading');
    }
  }
  return summaries;
}

/** Selector for the originating elements, or undefined when their scope cannot be attributed. */
export function comparedProbe(prelude: string, chain: readonly string[]): string | undefined {
  return selectorProbe(prelude, chain)?.selector;
}

type SelectorProbe = { selector: string; relaxed: boolean; nested: boolean };

// Shadow-only semantics, uncaptured pseudo-elements and names the ASCII scanner cannot safely transform.
function unattributablePseudo(rest: string): boolean {
  return (
    /^::?[\w-]*(?:\\|\P{ASCII})/u.test(rest) ||
    /^(?::host(?:-context)?|::(?:slotted|part))(?![\w-])/i.test(rest) ||
    (rest.startsWith('::') && !CAPTURED_PSEUDO_ELEMENTS.has(/^::[\w-]+/.exec(rest)?.[0]?.toLowerCase() ?? ''))
  );
}

/** End and normalised `::name` of a captured pseudo-element, including the legacy single-colon forms. */
function pseudoElementEnd(prelude: string, start: number): { end: number; name: string } | undefined {
  const element = /^::?[\w-]+/.exec(prelude.slice(start))?.[0];
  if (!element) return undefined;
  const name = `::${element.replace(/^::?/, '').toLowerCase()}`;
  const legacy = /^:(?:before|after|first-line|first-letter)$/i.test(element);
  if (!element.startsWith('::') && !legacy) return undefined;
  return CAPTURED_PSEUDO_ELEMENTS.has(name) ? { end: start + element.length, name } : undefined;
}

/** End of a forced state the capture read, including any balanced arguments. */
function forcedStateEnd(prelude: string, start: number, formStates: readonly string[]): number {
  const removed = /^:(hover|focus-visible|focus-within|focus|active|checked|disabled|placeholder-shown)(?![\w-])/i.exec(
    prelude.slice(start),
  );

  if (!removed) return start;

  const state = removed[1].toLowerCase();

  if (FORM_STATE_PSEUDO_CLASSES.some((name) => name === state) && !formStates.includes(state)) return start;

  const end = start + removed[0].length;

  return prelude[end] === '(' ? delimiter(prelude, end + 1, ')') + 1 : end;
}

/** Classify a pseudo token, leaving ordinary characters in place and rejecting unattributable state. */
function selectorPseudo(
  prelude: string,
  start: number,
  formStates: readonly string[],
  depth: number,
): { end: number; elements: string[]; forced: boolean } | undefined {
  const rest = prelude.slice(start);
  if (unattributablePseudo(rest)) return undefined;
  const element = pseudoElementEnd(prelude, start);
  if (element) {
    // A pseudo-element ends its selector; capture never reads what follows (`::before::marker`, `::before:hover`).
    const next = skipTrivia(prelude, element.end, prelude.length);
    if (next < prelude.length && prelude[next] !== ',') return undefined;
    return { end: element.end, elements: [element.name], forced: false };
  }

  // Nested form state remains an exact DOM-fingerprinted token. Relaxing it
  // inside :not(), :is() or :has() can change which branch supplies a match.
  const forcedEnd = forcedStateEnd(prelude, start, depth === 0 ? formStates : []);

  if (forcedEnd > start) return { end: forcedEnd, elements: [], forced: true };
  const pseudoClass = /^:([\w-]+)/.exec(rest);
  if (pseudoClass && !FINGERPRINTED_PSEUDO_CLASSES.has(pseudoClass[1].toLowerCase())) return undefined;
  return { end: start, elements: [], forced: false };
}

function selectorProbe(
  prelude: string,
  chain: readonly string[],
  formStates: readonly string[] = [],
): SelectorProbe | undefined {
  if (prelude.startsWith('@') || chain.some((part) => /^@(scope|container)\b/i.test(part))) return undefined;
  let probe = '';
  let standalone = true;
  let depth = 0;
  let relaxed = false;
  let nested = false;
  let forced = false;
  const elements: string[] = [];
  const remove = (end: number) => {
    relaxed = true;
    nested ||= depth > 0;
    if (standalone) probe += '*';
    standalone = false;
    return end;
  };
  for (let i = 0; i < prelude.length;) {
    const opaque = prelude[i] === '[' ? delimiter(prelude, i + 1, ']') + 1 : opaqueEnd(prelude, i);
    if (opaque > i) {
      standalone = standalone && prelude.startsWith('/*', i);
      probe += prelude.slice(i, opaque);
      i = opaque;
      continue;
    }

    const pseudo = selectorPseudo(prelude, i, formStates, depth);

    if (!pseudo) return undefined;
    if (pseudo.end > i) {
      forced ||= pseudo.forced;
      pseudo.elements.forEach((appended) => elements.push(appended));
      i = remove(pseudo.end);
      continue;
    }
    depth += Number(prelude[i] === '(') - Number(prelude[i] === ')');
    standalone = /[\s>+~(,]/.test(prelude[i]);
    probe += prelude[i++];
  }
  // Rule usage is per rule, so one forced state on an unread pseudo-element makes the whole rule unattributable.
  if (forced && elements.some((name) => !FORCED_PSEUDO_ELEMENTS.has(name))) return undefined;
  return { selector: probe, relaxed, nested };
}

/** Exact form-state proof plus any distinct, attributable top-level relaxation. */
function selectorProofs(prelude: string, chain: readonly string[], formStates: readonly string[]): SelectorProbe[] {
  const candidates = [
    selectorProbe(prelude, chain),
    formStates.length ? selectorProbe(prelude, chain, formStates) : undefined,
  ];

  return candidates.filter(
    (probe, index): probe is SelectorProbe =>
      probe !== undefined &&
      !probe.nested &&
      !candidates
        .slice(0, index)
        .some((prior) => prior?.selector === probe.selector && prior?.relaxed === probe.relaxed),
  );
}

type ComparedProbes = { probes: (string | null)[]; exclusive: boolean[]; compared: string[] };

/** Serialized in-page: fingerprint and selector matches observe the same DOM without an intervening await. */
export function comparedSnapshot(input?: ComparedProbes): { fingerprint: string; matched: boolean[] } {
  const walk = (element: Element): unknown[] => [
    element.tagName,
    [...element.attributes].map(({ name, value }) => `${name}=${JSON.stringify(value)}`),
    Boolean((element as HTMLInputElement).checked || (element as HTMLOptionElement).selected),
    element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.value === '' : null,
    [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && Boolean(node.nodeValue)),
    [...element.children].map(walk),
  ];
  const fingerprint = JSON.stringify([location.hash, walk(document.documentElement)]);
  if (!input) return { fingerprint, matched: [] };
  const { probes, exclusive, compared } = input;
  const pathOf = (window as unknown as { __spPathOf?: (el: Element) => string }).__spPathOf;
  if (!pathOf) throw new Error('styleproof: compared reach requires __spPathOf');
  const paths = new Set(compared);
  const elements = new Set(
    [document.documentElement, document.body, ...document.querySelectorAll('body *')].filter((el) =>
      paths.has(pathOf(el)),
    ),
  );
  const matched = probes.map((probe, index) => {
    if (probe === null) return false;
    try {
      // Mirror FRAMEWORK_IGNORE in capture.ts; this function is serialized into the page.
      const ignored =
        'head, meta, title, link, script, style, base, noscript, template, next-route-announcer, [id="__next-route-announcer__"], [data-styleproof-hover-sink]';
      const matches = [...document.querySelectorAll(probe)].filter((el) => !el.closest(ignored));
      // A relaxed selector cannot tell which candidate matched the original state.
      return matches.some((el) => elements.has(el)) && (!exclusive[index] || matches.every((el) => elements.has(el)));
    } catch {
      /* Invalid selectors cannot establish reach. */
    }
    return false;
  });
  return { fingerprint, matched };
}

// ── box declarations (#1569) ──────────────────────────────────────────────────

/** The size/position longhands the diff can tag as an element's own (`DERIVED_PROPS` in findings-clean). */
const BOX_LONGHANDS = [
  'width',
  'height',
  'inline-size',
  'block-size',
  'top',
  'right',
  'bottom',
  'left',
  'inset-block-start',
  'inset-block-end',
  'inset-inline-start',
  'inset-inline-end',
  'transform-origin',
  'perspective-origin',
];
/** An element is read when one of these computes to something other than a keyword. */
const SIZING_LONGHANDS = BOX_LONGHANDS.slice(0, 12);
const KEYWORD_VALUE = /^(?:auto|none|normal)$/;

type CssProperty = { name: string; value: string; important?: boolean; disabled?: boolean; parsedOk?: boolean };
type CssStyle = { cssProperties: CssProperty[] };
type MatchedRule = { rule: { origin: string; style: CssStyle; layers?: { text?: string }[] } };
type MatchedStyles = {
  cssPropertyRegistrations?: { propertyName: string }[];
  cssPropertyRules?: { propertyName: { text: string } }[];
  inlineStyle?: CssStyle;
  attributesStyle?: CssStyle;
  matchedCSSRules?: MatchedRule[];
  /** Each ancestor's matched rules and style attribute, nearest first. */
  inherited?: { inlineStyle?: CssStyle; matchedCSSRules?: MatchedRule[] }[];
};

/**
 * At most this many elements are read per capture; past it the map's box evidence is unknown and
 * every size/position row folds. A count, never a time budget: the same commits must give the same
 * evidence, tags and digest on any runner. About 0.6 ms per element read on a Mac Studio.
 */
export const BOX_DECLARATION_MAX_ELEMENTS = 1500;
/** Matched-style reads in flight at once. */
const BOX_DECLARATION_CONCURRENCY = 8;

/** Compared elements whose box the cascade, not the layout, sizes or places: a non-keyword computed value. */
export function boxCandidates(map: Pick<StyleMap, 'elements' | 'defaults'>): string[] {
  return Object.entries(map.elements)
    .filter(([, element]) => {
      const computed = element.computedValueStyle;
      if (!computed) return false;
      const changedOrigin = ['transform-origin', 'perspective-origin'].some((property) => {
        const value = computed[property];
        return value !== undefined && value !== '50% 50%' && value !== '50% 50% 0px';
      });
      return (
        changedOrigin ||
        SIZING_LONGHANDS.some((property) => {
          const value = computed[property] ?? element.style[property] ?? map.defaults[element.tag]?.[property];
          return value !== undefined && !KEYWORD_VALUE.test(value);
        })
      );
    })
    .map(([elementPath]) => elementPath);
}

/** Each longhand's cascade group in horizontal-tb: a logical longhand and its physical twin share one winner. */
function boxGroups(direction: string): Record<string, string> {
  const [start, end] = direction === 'rtl' ? ['right', 'left'] : ['left', 'right'];
  return {
    width: 'width',
    'inline-size': 'width',
    height: 'height',
    'block-size': 'height',
    top: 'top',
    'inset-block-start': 'top',
    bottom: 'bottom',
    'inset-block-end': 'bottom',
    left: 'left',
    right: 'right',
    'inset-inline-start': start,
    'inset-inline-end': end,
    'transform-origin': 'transform-origin',
    'perspective-origin': 'perspective-origin',
  };
}

/** Where a declaration came from. Script writes the style attribute and presentational attributes. */
type Source = 'user-agent' | 'attribute' | 'rule' | 'style-attribute';
type Declared = { value: string; layer: string; source: Source };

/** One element's declarations in ascending cascade order, with their source and cascade layer. */
function cascadeOf(styles: Pick<MatchedStyles, 'inlineStyle' | 'attributesStyle' | 'matchedCSSRules'>) {
  const rules = styles.matchedCSSRules ?? [];
  const layerOf = (r: MatchedRule) => (r.rule.layers ?? []).map((l) => l.text ?? '').join('.');
  return [
    ...rules
      .filter((r) => r.rule.origin === 'user-agent')
      .map((r) => ({ style: r.rule.style, layer: 'user-agent', source: 'user-agent' as const })),
    { style: styles.attributesStyle, layer: '', source: 'attribute' as const },
    ...rules
      .filter((r) => r.rule.origin !== 'user-agent')
      .map((r) => ({ style: r.rule.style, layer: layerOf(r), source: 'rule' as const })),
    { style: styles.inlineStyle, layer: '', source: 'style-attribute' as const },
  ];
}

/**
 * The winning declaration of each name in `group(name)`, from one element's cascade: the last
 * normal declaration unless an `!important` one exists. `null` when `!important` declarations come
 * from more than one cascade layer (or the user agent), which reverse in ways this does not model.
 */
/** Each declaration of a name in `group(name)`, keyed by its group, in ascending cascade order. */
function declarationsOf(
  styles: Pick<MatchedStyles, 'inlineStyle' | 'attributesStyle' | 'matchedCSSRules'>,
  group: (name: string) => string | undefined,
): [string, Declared & { important: boolean }][] {
  return cascadeOf(styles).flatMap(({ style, layer, source }) =>
    (style?.cssProperties ?? [])
      .filter((property) => !property.disabled && property.parsedOk !== false && group(property.name))
      .map((property): [string, Declared & { important: boolean }] => [
        group(property.name)!,
        {
          value: property.value.replace(/\s*!\s*important\s*$/i, '').trim(),
          layer,
          source,
          important: property.important === true,
        },
      ]),
  );
}

function winners(
  styles: Pick<MatchedStyles, 'inlineStyle' | 'attributesStyle' | 'matchedCSSRules'>,
  group: (name: string) => string | undefined,
): Map<string, Declared | null> {
  const out = new Map<string, Declared | null>();
  const important = new Map<string, Declared[]>();
  for (const [key, { important: isImportant, ...declared }] of declarationsOf(styles, group)) {
    if (isImportant) important.set(key, [...(important.get(key) ?? []), declared]);
    else out.set(key, declared);
  }
  for (const [key, list] of important) out.set(key, new Set(list.map((d) => d.layer)).size > 1 ? null : list.at(-1)!);
  return out;
}

/** True when the nearest declaration of a custom property `value` reads is a style attribute. */
function readsScriptToken(value: string, styles: MatchedStyles, depth = 0): boolean {
  const names = [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]!);
  if (!names.length || depth > 4) return false;
  const levels = [styles, ...(styles.inherited ?? [])];
  return names.some((name) => {
    // A registered length token resolves to px, so a font-size change alone
    // can alter its computed value without changing the authored declaration.
    if (
      styles.cssPropertyRegistrations?.some((item) => item.propertyName === name) ||
      styles.cssPropertyRules?.some((item) => item.propertyName.text === name)
    )
      return true;
    for (const level of levels) {
      const declared = winners(level, (property) => (property === name ? name : undefined)).get(name);
      if (declared === undefined) continue;
      return (
        declared === null ||
        declared.source === 'style-attribute' ||
        readsScriptToken(declared.value, styles, depth + 1)
      );
    }
    return false;
  });
}

/**
 * The winning declared value of each box longhand, from Chromium's matched styles in ascending
 * cascade order: user-agent rules, presentational attributes, author rules, then the style
 * attribute. `''` means no declaration applies. `null` is no evidence: a winner from the style
 * attribute or a presentational attribute (page script usually writes those from a measurement:
 * a dropdown's `top`, an autosized textarea's `height`, an SVG `<rect width>`), a `var()` whose
 * token is set in a style attribute, a value Chromium leaves empty (a longhand of a shorthand
 * that reads `var()`), or `!important` across cascade layers.
 */
export function winningBoxValues(styles: MatchedStyles, direction: string): Record<string, string | null> {
  const groups = boxGroups(direction);
  const won = winners(styles, (name) => groups[name]);
  return Object.fromEntries(
    BOX_LONGHANDS.map((longhand) => {
      const declared = won.get(groups[longhand]!);
      if (declared === undefined) return [longhand, ''];
      if (declared === null || declared.source === 'attribute' || declared.source === 'style-attribute')
        return [longhand, null];
      if (declared.value === '' || readsScriptToken(declared.value, styles)) return [longhand, null];
      return [longhand, declared.value];
    }),
  );
}

/** Serialized in-page: document-order indexes of the elements at `candidates`, and the element count. */
function candidateIndexes(candidates: string[]): { count: number; found: [number, string][] } {
  const helpers = window as unknown as { __spCreatePathOf?: () => (el: Element) => string };
  // One path function for the whole read: it caches each element's path as it walks.
  const pathOf = helpers.__spCreatePathOf?.();
  if (!pathOf) throw new Error('styleproof: box declarations require __spCreatePathOf');
  const wanted = new Set(candidates);
  const all = [...document.querySelectorAll('*')];
  const found: [number, string][] = [];
  all.forEach((element, index) => {
    const elementPath = pathOf(element);
    if (wanted.has(elementPath)) found.push([index, elementPath]);
  });
  return { count: all.length, found };
}

export type BoxDeclarationLimits = { maxElements: number };

/**
 * Read the winning box declarations of every candidate element, a few at a time. More candidates
 * than `maxElements`, or any failure, leaves the whole map unknown, so its size/position rows fold
 * as without evidence.
 */
async function readBoxDeclarations(
  client: CDPSession,
  page: Page,
  captured: Pick<StyleMap, 'elements' | 'defaults'>,
  limits: BoxDeclarationLimits = { maxElements: BOX_DECLARATION_MAX_ELEMENTS },
): Promise<BoxDeclarations> {
  try {
    const candidates = boxCandidates(captured);
    if (!candidates.length) return { elements: {} };
    if (candidates.length > limits.maxElements)
      return { unknown: `${candidates.length} elements to read, over the ${limits.maxElements} limit`, elements: {} };
    const { root } = await client.send('DOM.getDocument', { depth: 0 });
    const { nodeIds } = await client.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '*' });
    const { count, found } = await page.evaluate(candidateIndexes, candidates);
    if (count !== nodeIds.length) return { unknown: 'the document changed during the read', elements: {} };
    const elements: BoxDeclarations['elements'] = {};
    const queue = [...found];
    const worker = async (): Promise<void> => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [index, elementPath] = next;
        const element = captured.elements[elementPath]!;
        if ((element.style['writing-mode'] ?? 'horizontal-tb') !== 'horizontal-tb') {
          elements[elementPath] = null;
          continue;
        }
        const styles = (await client.send('CSS.getMatchedStylesForNode', { nodeId: nodeIds[index]! })) as MatchedStyles;
        elements[elementPath] = winningBoxValues(styles, element.style.direction ?? 'ltr');
      }
    };
    await Promise.all(Array.from({ length: Math.min(BOX_DECLARATION_CONCURRENCY, found.length) }, worker));
    for (const elementPath of candidates) if (!(elementPath in elements)) elements[elementPath] = null;
    return { elements: Object.fromEntries(Object.entries(elements).sort(([a], [b]) => (a < b ? -1 : 1))) };
  } catch (error) {
    return { unknown: error instanceof Error ? error.message : String(error), elements: {} };
  }
}

/** A stable label for where a stylesheet came from: its URL path, `inline`, or `constructed`. */
function sheetLabel(header: SheetHeader): string {
  if (header.isConstructed) return 'constructed';
  if (header.isInline || !header.sourceURL) return 'inline';
  try {
    return new URL(header.sourceURL).pathname;
  } catch {
    return header.sourceURL.split(/[?#]/)[0];
  }
}

export type ServedRuleTracker = {
  /** Start recording rule usage and DOM state. Forces a style recalculation, so existing matches count. */
  start: () => Promise<void>;
  /**
   * Scope matches to `compared` paths, omitting `ownCss`. A DOM change makes all matches outside, and selectors
   * that depend on state outside the DOM fingerprint or recorded forced layers are never attributed. Can start again.
   */
  stop: (
    ownCss: readonly string[],
    compared: readonly string[],
    captured?: Pick<StyleMap, 'stateLayers' | 'stateTargets'> & Partial<Pick<StyleMap, 'elements' | 'defaults'>>,
  ) => Promise<ServedRules>;
  /** Release the CDP session. Safe after a failed capture and safe to repeat. */
  dispose: () => Promise<void>;
};

type ReadSheet = { label: string; text: string; header: SheetHeader };

/** Each regular stylesheet's text in a stable order; linked sheets with no retained text are counted unreadable. */
async function readSheets(
  client: CDPSession,
  headers: Iterable<SheetHeader>,
  ownCss: readonly string[],
  owners: ReturnType<typeof stylesheetOwners>,
  mainFrame: string,
  navigatedSheets: ReadonlySet<string>,
  sheetsWithUsage: ReadonlySet<string>,
): Promise<{ read: ReadSheet[]; unreadable: number }> {
  const read: ReadSheet[] = [];
  let unreadable = 0;
  for (const header of headers) {
    if (header.origin !== 'regular') continue;
    if (header.ownerNode !== undefined && owners.browser.has(header.ownerNode)) continue;
    const text = await client
      .send('CSS.getStyleSheetText', { styleSheetId: header.styleSheetId })
      .then((r) => r.text)
      .catch((error: unknown) => {
        // Chromium can invalidate a sheet on navigation without emitting styleSheetRemoved.
        // Keep read failures for sheets with recorded usage, live owners, and unverifiable frames.
        const liveOwner = header.ownerNode !== undefined && owners.present.has(header.ownerNode);
        const adopted = owners.adopted.has(header.styleSheetId);
        if (
          error instanceof Error &&
          error.message.endsWith('No style sheet with given id found') &&
          !sheetsWithUsage.has(header.styleSheetId) &&
          !liveOwner &&
          !adopted &&
          (navigatedSheets.has(header.styleSheetId) ||
            (header.frameId === mainFrame &&
              (header.ownerNode !== undefined || (header.isConstructed && owners.adopted.size > 0))))
        )
          return null;
        return undefined;
      });
    if (text === null) continue;
    const label = sheetLabel(header);
    // Chromium keeps a linked sheet's text only when the CSS domain was enabled before it loaded.
    if (text === undefined || (!text && label !== 'inline' && label !== 'constructed')) unreadable++;
    else if (!ownCss.includes(text.trim())) read.push({ label, text, header });
  }
  // Discovery order varies between runs; the ledger must not.
  const order = (s: ReadSheet): string => JSON.stringify([s.label, s.text]);
  read.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  if (read.some((sheet, i) => i > 0 && order(sheet) === order(read[i - 1]))) unknown('ambiguous identical stylesheets');
  return { read, unreadable };
}

type DocumentNode = {
  nodeId?: number;
  nodeName?: string;
  attributes?: string[];
  backendNodeId?: number;
  adoptedStyleSheets?: string[];
  children?: DocumentNode[];
  shadowRoots?: DocumentNode[];
  shadowRootType?: string;
  contentDocument?: DocumentNode;
};

function stylesheetOwners(root: DocumentNode): { present: Set<number>; browser: Set<number>; adopted: Set<string> } {
  const present = new Set<number>();
  const browser = new Set<number>();
  const adopted = new Set<string>();
  const visit = (node: DocumentNode, inside: boolean): void => {
    const inBrowserTree = inside || node.shadowRootType === 'user-agent';
    if (node.backendNodeId !== undefined) {
      present.add(node.backendNodeId);
      if (inBrowserTree) browser.add(node.backendNodeId);
    }
    node.adoptedStyleSheets?.forEach((sheet) => adopted.add(sheet));
    node.children?.forEach((child) => visit(child, inBrowserTree));
    node.shadowRoots?.forEach((child) => visit(child, inBrowserTree));
    if (node.contentDocument) visit(node.contentDocument, inBrowserTree);
  };
  visit(root, false);
  return { present, browser, adopted };
}

function hasShadowRoot(node: DocumentNode): boolean {
  return Boolean(
    node.shadowRoots?.some((root) => root.shadowRootType !== 'user-agent' || hasShadowRoot(root)) ||
    node.children?.some(hasShadowRoot) ||
    (node.contentDocument && hasShadowRoot(node.contentDocument)),
  );
}

/** Missing ownership information is safe only on a document with no author shadow roots. */
async function documentSheet(
  client: CDPSession,
  header: SheetHeader,
  mainFrame: string,
  shadow: boolean,
): Promise<boolean> {
  if (!header.frameId || header.frameId !== mainFrame) return false;
  if (header.isConstructed && shadow) return false;
  if (!header.ownerNode) return !shadow;
  try {
    const { object } = await client.send('DOM.resolveNode', { backendNodeId: header.ownerNode });
    if (!object.objectId) return false;
    const { result } = await client.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: captureExpression('function () { return this.getRootNode() === document; }'),
      returnByValue: true,
    });
    return result.value === true;
  } catch {
    return false;
  }
}

async function resolveFontVars(
  client: CDPSession,
  root: DocumentNode,
  read: ReadSheet[],
  entries: ServedEntry[][],
  mainFrame: string,
): Promise<void> {
  const allEntries = entries.flat();
  const inline = await inlineStyles(client, root);
  if (inline.some((summary) => summary.reader)) unknown('inline font or animation variable reference');
  if (allEntries.some((entry) => entry.fontVars.length)) {
    if (
      read.some(
        (sheet, index) => sheet.header.frameId !== mainFrame && entries[index].some((entry) => entry.fontVars.length),
      )
    )
      unknown('font variable in another frame');
    const element = root.children?.find((node) => node.nodeName === 'HTML');
    const registrations = await client
      .send('CSS.getMatchedStylesForNode', { nodeId: element?.nodeId ?? root.nodeId ?? 0 })
      .catch(() => unknown('font property registrations unavailable'));
    const values: [string, string][] = [
      ...(registrations.cssPropertyRegistrations ?? []).flatMap((registration) =>
        registration.initialValue
          ? [[registration.propertyName, registration.initialValue.text] as [string, string]]
          : [],
      ),
      ...(registrations.cssPropertyRules ?? []).flatMap((registration) =>
        registration.style.cssProperties
          .filter((property) => property.name.toLowerCase() === 'initial-value')
          .map((property) => [registration.propertyName.text, property.value] as [string, string]),
      ),
    ];
    const closure = fontVarRefs(allEntries, values);
    if (inline.some((summary) => summary.names.some((name) => closure.has(name))))
      unknown('font family set through an inline custom property');
  }
}

/**
 * Track the stylesheets a page serves. Arm it BEFORE navigating, like
 * `trackInflightRequests`: Chromium keeps a linked stylesheet's text, and reports its
 * rule usage, only when the CSS domain was enabled before the sheet loaded. A tracker
 * armed later still reads inline and constructed sheets and counts the rest unreadable.
 */
export async function trackServedRules(
  page: Page,
  options: {
    prepareSession?: (session: CDPSession) => Promise<void>;
    /** Internal: limits for the box-declaration read (#1569); the defaults otherwise. */
    boxDeclarationLimits?: BoxDeclarationLimits;
  } = {},
): Promise<ServedRuleTracker> {
  const client = registerStyleProofSession(await page.context().newCDPSession(page));
  const sheets = new Map<string, SheetHeader>();
  const navigatedSheets = new Set<string>();
  // Order of sheet announcements and navigation starts, so a commit marks only older sheets.
  let sequence = 0;
  const addedAt = new Map<string, number>();
  const navigationStartedAt = new Map<string, number>();
  client.on('CSS.styleSheetAdded', ({ header }) => {
    navigatedSheets.delete(header.styleSheetId);
    sheets.set(header.styleSheetId, header);
    addedAt.set(header.styleSheetId, ++sequence);
  });
  client.on('CSS.styleSheetRemoved', ({ styleSheetId }) => {
    navigatedSheets.delete(styleSheetId);
    sheets.delete(styleSheetId);
    addedAt.delete(styleSheetId);
  });
  const parents = new Map<string, string>();
  const rememberFrame = (id: string, parentId?: string): void => {
    if (parentId) parents.set(id, parentId);
  };
  const rememberTree = ({ frame, childFrames }: FrameTree): void => {
    rememberFrame(frame.id, frame.parentId);
    childFrames?.forEach(rememberTree);
  };
  // `before` is the sequence number of the navigation's start; sheets announced after it are live.
  const markSubtree = (frameId: string, before: number | undefined): void => {
    const subtree = new Set([frameId]);
    const visit = (parent: string): void => {
      for (const [id, ancestor] of parents) {
        if (ancestor !== parent) continue;
        subtree.add(id);
        visit(id);
      }
    };
    visit(frameId);
    for (const [id, header] of sheets) {
      if (!header.frameId || !subtree.has(header.frameId)) continue;
      // Without the start, an import has no owner to show which document announced it: keep main's count.
      if (
        before === undefined
          ? header.ownerNode === undefined && !header.isConstructed
          : (addedAt.get(id) ?? 0) >= before
      )
        continue;
      navigatedSheets.add(id);
    }
  };
  client.on('Page.frameAttached', ({ frameId, parentFrameId }) => rememberFrame(frameId, parentFrameId));
  client.on('Page.frameDetached', ({ frameId, reason }) => {
    if (reason !== 'remove') return;
    markSubtree(frameId, Infinity);
    parents.delete(frameId);
  });
  client.on('Page.frameStartedNavigating', ({ frameId, navigationType }) => {
    if (navigationType === 'sameDocument' || navigationType === 'historySameDocument') return;
    navigationStartedAt.set(frameId, ++sequence);
  });
  client.on('Page.frameNavigated', ({ frame }) => {
    rememberFrame(frame.id, frame.parentId);
    // Restore can announce the live sheets before frameNavigated. When the navigation's
    // start was seen, only sheets announced before it belong to the previous document;
    // a sheet announced after it is live, so a failed read of it still counts unreadable.
    // Without the start, only sheets with an owner node or a constructed sheet are marked.
    markSubtree(frame.id, navigationStartedAt.get(frame.id));
    navigationStartedAt.delete(frame.id);
  });
  const dispose = (): Promise<void> => client.detach().catch(() => undefined);
  try {
    await client.send('Page.enable');
    rememberTree((await client.send('Page.getFrameTree')).frameTree);
    await client.send('DOM.enable');
    await client.send('CSS.enable');
    // Armed before navigation, a caller may need this session to carry state across process swaps.
    await options.prepareSession?.(client);
  } catch (error) {
    await dispose();
    throw error;
  }
  let started: string | undefined;
  const start = async (): Promise<void> => {
    await client.send('CSS.startRuleUsageTracking');
    started = digest((await page.evaluate(comparedSnapshot, undefined)).fingerprint);
  };
  const stop: ServedRuleTracker['stop'] = async (ownCss, compared, captured) => {
    const { ruleUsage } = await client.send('CSS.stopRuleUsageTracking');
    const sheetsWithUsage = new Set(ruleUsage.map((rule) => rule.styleSheetId));
    const comparedPaths = new Set(compared);

    // Form forcing is optional and can be omitted after a partial read. Only relax
    // layers recorded with an applicable owner the diff compares; legacy callers stay exact.
    const formStates = FORM_STATE_PSEUDO_CLASSES.filter(
      (state) =>
        captured?.stateLayers?.includes(state) &&
        captured.stateTargets?.[state]?.some((owner) => comparedPaths.has(owner)),
    );

    const readLedger = async (): Promise<ServedRules> => {
      const { root } = await client.send('DOM.getDocument', { depth: -1, pierce: true });
      const { frameTree } = await client.send('Page.getFrameTree');
      const { read, unreadable } = await readSheets(
        client,
        [...sheets.values()],
        ownCss,
        stylesheetOwners(root),
        frameTree.frame.id,
        navigatedSheets,
        sheetsWithUsage,
      );
      read.forEach((sheet) => guardAmbiguousURLs(sheet.text));
      const shadow = hasShadowRoot(root);
      const rules: ServedRule[] = [];
      const probes: (string | null)[] = [];
      const exclusive: boolean[] = [];
      const ruleProbes: number[][] = [];
      const entries = read.map((sheet) =>
        servedEntries(
          sheet.text,
          ruleUsage.filter((r) => r.used && r.styleSheetId === sheet.header.styleSheetId),
        ),
      );
      await resolveFontVars(client, root, read, entries, frameTree.frame.id);
      for (const [index, sheet] of read.entries()) {
        const inDocument = await documentSheet(client, sheet.header, frameTree.frame.id, shadow);
        for (const { rule, chain, prelude } of entries[index]) {
          const candidates = rule.used && inDocument ? selectorProofs(prelude, chain, formStates) : [];

          ruleProbes.push(
            candidates.map((probe) => {
              const index = probes.length;
              probes.push(probe.selector);
              // Action states and pseudo-elements retain their original exclusivity checks.
              exclusive.push(probe.relaxed);

              return index;
            }),
          );
          rules.push({ ...rule, sheet: index });
        }
      }
      const { fingerprint, matched } = await page.evaluate(comparedSnapshot, {
        probes,
        exclusive,
        compared: [...compared],
      });
      const same = started !== undefined && digest(fingerprint) === started;
      started = undefined;
      const seen = new Map<string, number>();
      rules.forEach((rule, index) => {
        const n = (seen.get(rule.key) ?? 0) + 1;
        seen.set(rule.key, n);
        if (n > 1) rule.key += ` #${n}`;

        if (rule.used && (!same || !ruleProbes[index].some((probe) => matched[probe]))) {
          delete rule.used;
          rule.outside = true;
        }
      });
      return {
        version: 2,
        sheets: read.map((s) => s.label),
        rules,
        scope: 'compared',
        ...(unreadable ? { unreadable } : {}),
      };
    };
    const boxDeclarations = async (): Promise<Pick<ServedRules, 'boxDeclarations'>> =>
      captured?.elements && captured.defaults
        ? {
            boxDeclarations: await readBoxDeclarations(
              client,
              page,
              { elements: captured.elements, defaults: captured.defaults },
              options.boxDeclarationLimits,
            ),
          }
        : {};
    try {
      return { ...(await readLedger()), ...(await boxDeclarations()) };
    } catch (error) {
      if (!(error instanceof ReachUnknownError)) throw error;
      started = undefined;
      // Matched declarations are independent of the served-rule parser.
      return {
        version: 2,
        scope: 'compared',
        sheets: [],
        rules: [],
        unknown: error.reason,
        ...(await boxDeclarations()),
      };
    }
  };
  return { start, stop, dispose };
}
