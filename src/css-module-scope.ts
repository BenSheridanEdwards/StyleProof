const STRING = String.raw`"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n\f])*"|'(?:\\(?:\r\n|[\s\S])|[^'\\\r\n\f])*'`;
const COMMENT = String.raw`\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/`;
const URL = String.raw`url\([ \t\r\n\f]*(?:(?:${STRING})(?:[ \t\r\n\f]|${COMMENT})*|(?:\\[^\r\n\f]|\/(?!\*)|[^()"'\\/\s])*[ \t\r\n\f]*)\)`;
const GROUP = /^@(?:media|supports|container)[ \t\r\n\f]+[\w \t\r\n\f():./%<>=,+-]+$/i;
const PROPERTY = /^[-a-z_][\w-]*\s*:/i;
const LOCAL = /^[.#]-?[a-z_][\w-]*/i;
const NESTED = /^&(?=$|[:.# \t\r\n\f>])/;

function localSelector(selector: string, nested: boolean, scss: boolean): boolean {
  const trimmed = selector.trim();
  if (!/^[\w.#:&(),*> \t\r\n\f-]+$/.test(trimmed) || /:\s*global\b/i.test(trimmed)) return false;
  return LOCAL.test(trimmed) || (nested && (NESTED.test(trimmed) || (scss && /^&-[\w-]+/.test(trimmed))));
}

type Block = { nested: boolean; declarations: boolean };

function ruleBlock(header: string, selectors: string[], parent: Block, scss: boolean): Block | undefined {
  if (GROUP.test(header.replaceAll('\x02', ','))) return { nested: parent.nested, declarations: false };
  if (selectors.every((selector) => localSelector(selector, parent.nested, scss))) {
    return { nested: true, declarations: true };
  }
}

function declaration(statement: string, block: Block): boolean {
  if (!statement) return true;
  return (
    block.declarations && PROPERTY.test(statement) && !/@|:\s*global\b|^compose[sd]?\s*:.*\bfrom\b/is.test(statement)
  );
}

function readToken(tokens: RegExp, src: string, scss: boolean): string | undefined {
  const offset = tokens.lastIndex;
  const token = tokens.exec(src)?.[0];
  if (!token || (token.startsWith('//') && !scss)) return undefined;
  if (token === '/' && src.startsWith('/*', offset)) return undefined;
  if (/^url\(\s*[^\s"']/i.test(token) && token.includes('//')) return undefined;
  if (/^u$/i.test(token) && /^url\(/i.test(src.slice(offset, offset + 4))) return undefined;
  return token;
}

type Statement = { text: string; end: string };

function* statements(src: string, scss: boolean): Generator<Statement> {
  const tokens = new RegExp(
    String.raw`${COMMENT}|//[^\n\r\f]*|(?<![\w-])(?:${URL})|${STRING}|[{};(),]|[ \t\r\n\f]+|[\w@.#:&*>%+=!$~|\/?<-]`,
    'giy',
  );
  let depth = 0;
  let text = '';
  while (tokens.lastIndex < src.length) {
    const token = readToken(tokens, src, scss);
    if (!token) break;
    depth += parenthesisDelta(token);
    const boundary = '{};'.includes(token);
    if (depth < 0 || (boundary && depth !== 0)) break;
    if (boundary) {
      yield { text: text.trim(), end: token };
      text = '';
    } else {
      text += statementToken(token, depth);
    }
    if (tokens.lastIndex === src.length && depth === 0 && text.trim() === '') return;
  }
  if (src) yield { text: '', end: 'invalid' };
}

function parenthesisDelta(token: string): number {
  if (token === '(') return 1;
  return token === ')' ? -1 : 0;
}

function statementToken(token: string, depth: number): string {
  if (token.startsWith('/*') || token.startsWith('//')) return ' ';
  if (/^(?:["']|url\()/i.test(token)) return '\x01';
  return token === ',' && depth === 0 ? '\x02' : token;
}

/** Recognize only local rule lists and ordinary declarations. Literal tokens
 * get a marker so they cannot be mistaken for selector or property text. */
export function moduleIsLocal(src: string, file: string): boolean {
  const scss = file.endsWith('.scss');
  if ((!scss && !file.endsWith('.css')) || /#\{/.test(src)) return false;
  const stack: Block[] = [{ nested: false, declarations: false }];
  for (const statement of statements(src, scss)) {
    if (!acceptStatement(statement, stack, scss)) return false;
  }
  return stack.length === 1;
}

function acceptStatement({ text, end }: Statement, stack: Block[], scss: boolean): boolean {
  const block = stack[stack.length - 1]!;
  if (end === '{') {
    const next = ruleBlock(text, text.split('\x02'), block, scss);
    if (!next) return false;
    stack.push(next);
    return true;
  }
  if (end === 'invalid' || !declaration(text, block)) return false;
  if (end === '}') return stack.length > 1 && Boolean(stack.pop());
  return true;
}
