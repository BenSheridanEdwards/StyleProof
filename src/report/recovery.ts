import { CONTROL_CHARACTERS } from '../code-span.js';

/** The map directories a report compared, when it can name them in a capped notice. */
export type RecoveryDirs = { beforeDir: string; afterDir: string };

/** A directory as one shell word: plain paths as written, anything else single-quoted. */
function shellWord(dir: string): string {
  const flat = dir.replace(CONTROL_CHARACTERS, ' ');
  return /^[\w@%+=:,./-]+$/.test(flat) ? flat : `'${flat.replace(/'/g, `'\\''`)}'`;
}

/** A Markdown code span wide enough for any backtick run, with `<!--` kept from opening a marker. */
function markdownCode(text: string): string {
  const safe = text.split('<!--').join('<!\u200b--');
  let longest = 0;
  for (const run of safe.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const fence = '`'.repeat(longest + 1);
  const pad = /^`|`$/.test(safe) ? ' ' : '';
  return `${fence}${pad}${safe}${pad}${fence}`;
}

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The one recovery path every capped notice names (#1564): rerun the compare on the original
 * captures to get every finding back. It names the compared directories when the report knows
 * them, and `<beforeDir> <afterDir>` otherwise.
 */
export function recoveryPath(dirs?: RecoveryDirs, format: 'markdown' | 'html' = 'markdown'): string {
  const [before, after] = dirs ? [shellWord(dirs.beforeDir), shellWord(dirs.afterDir)] : ['<beforeDir>', '<afterDir>'];
  const command = `styleproof compare ${before} ${after} --json <file>`;
  return `rerun ${format === 'html' ? `<code>${escapeHtml(command)}</code>` : markdownCode(command)} on the original captures`;
}
