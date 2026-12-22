import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

/** Resolve the same explicit config (or default config directory) the Playwright CLI uses. */
export function capturePlaywrightConfig(args: readonly string[], cwd: string): string | undefined {
  let configPath = '.';
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--config' || arg === '-c') configPath = args[++i];
    else if (arg.startsWith('--config=')) configPath = arg.slice('--config='.length);
    else if (arg.startsWith('-c')) configPath = arg.slice(2);
  }
  const location = path.resolve(cwd, configPath);
  if (!fs.existsSync(location)) throw new Error(`Playwright config does not exist: ${location}`);
  if (!fs.statSync(location).isDirectory()) return location;
  return ['ts', 'js', 'mts', 'mjs', 'cts', 'cjs']
    .map((ext) => path.join(location, `playwright.config.${ext}`))
    .find((file) => fs.existsSync(file));
}

/** Translate Playwright's webServer ownership error without exposing URL credentials or query data. */
export function captureServerRefusal(output: string): string | undefined {
  const match = /\b(https?:\/\/\S+) is already used\b/.exec(stripVTControlCharacters(output));
  if (!match) return undefined;
  const address = new URL(match[1]);
  return (
    `a server is already running at ${address.origin}${address.pathname}, so this commit's build would not be the one captured; ` +
    'stop that server or pass --external-server to capture it deliberately. ' +
    'For styleproof ci or the Action, set BASE_URL to opt into that server.'
  );
}

/** How many of the server command's last output lines a failed start shows. */
const SERVER_OUTPUT_TAIL_LINES = 50;
/** The longest a shown server line may be before it is cut. */
const SERVER_OUTPUT_LINE_CHARS = 500;
/** How much of the end of the server's output file is read for the tail. */
const SERVER_OUTPUT_TAIL_BYTES = 256 * 1024;

type WebServerOptions = {
  command?: unknown;
  stdout?: unknown;
  wait?: { stdout?: unknown };
  gracefulShutdown?: unknown;
};

/** True when `DEBUG` turns on Playwright's `pw:webserver` channel, which prints the server's output. */
function webServerDebugEnabled(debug: string | undefined): boolean {
  let enabled = false;
  for (const pattern of (debug ?? '').split(/[\s,]+/).filter(Boolean)) {
    const skip = pattern.startsWith('-');
    const source = (skip ? pattern.slice(1) : pattern).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
    if (new RegExp(`^${source}$`).test('pw:webserver')) {
      if (skip) return false;
      enabled = true;
    }
  }
  return enabled;
}

/**
 * Inside the capture's Playwright config: send each server command's standard output, which
 * Playwright ignores by default, to `outputFile` instead, so a server that fails to start can
 * show its own error (#1615). Nothing of it reaches Playwright's reporter, so a run whose server
 * starts logs exactly what it always did. The config keeps its choice when any server sets
 * `stdout` or waits on `wait.stdout`, when `DEBUG` makes Playwright print that output, and on
 * Windows, whose shell is left as it is.
 *
 * A server whose configured `gracefulShutdown` (`configured`, the config before StyleProof's own
 * coverage settings) is set is left as it is too: Playwright then signals the command's process
 * group and waits for its pipes to close, and only the command itself, unwrapped, stops exactly as
 * it does without StyleProof (#1620 review). Without it Playwright kills the group outright, which
 * the wrap does not change. StyleProof's coverage adds a `gracefulShutdown` only to a single
 * program with no redirect, which keeps Playwright's pipes itself, so wrapping it stops as before.
 */
export function captureServerOutput<T>(
  webServer: T,
  outputFile: string,
  {
    configured = webServer,
    platform = process.platform,
    debug = process.env.DEBUG,
  }: { configured?: unknown; platform?: string; debug?: string } = {},
): T {
  const servers = (Array.isArray(webServer) ? webServer : [webServer]) as unknown[];
  const options = servers.filter((server): server is WebServerOptions => typeof server === 'object' && server !== null);
  const configuredServers = (Array.isArray(configured) ? configured : [configured]) as unknown[];
  const unchanged =
    platform === 'win32' ||
    configuredServers.some(
      (server) =>
        typeof server === 'object' && server !== null && (server as WebServerOptions).gracefulShutdown !== undefined,
    ) ||
    webServerDebugEnabled(debug) ||
    options.length === 0 ||
    options.some(
      (server) =>
        typeof server.command !== 'string' || server.stdout !== undefined || server.wait?.stdout !== undefined,
    );
  if (unchanged) return webServer;
  const quotedFile = `'${outputFile.replaceAll("'", "'\\''")}'`;
  // A newline before the closing parenthesis ends any trailing comment in the command.
  const redirected = options.map((server) => ({
    ...server,
    command: `(\n${String(server.command)}\n) >> ${quotedFile}`,
  }));
  return (Array.isArray(webServer) ? redirected : redirected[0]) as T;
}

/** Why no server's output went to the capture's file. */
type LeftAsConfigured = 'windows' | 'graceful-shutdown';

/** The file that says why the servers ran as configured, with output Playwright does not print. */
export const leftAsConfiguredMarker = (outputFile: string): string => `${outputFile}.left-as-configured`;

/**
 * Inside the capture's Playwright config, next to {@link captureServerOutput}: when a server whose
 * config sets `gracefulShutdown`, or Windows, leaves the whole config as configured, and at least one server has
 * no `stdout` of its own (so Playwright does not print its output) and `DEBUG` does not print it
 * either, write the reason to {@link leftAsConfiguredMarker}, so a failed start says how to see that
 * output (#1621, #1632).
 * Writes nothing else and changes no config.
 */
export function markLeftAsConfigured(
  configured: unknown,
  outputFile: string,
  { platform = process.platform, debug = process.env.DEBUG }: { platform?: string; debug?: string } = {},
): boolean {
  const servers = (Array.isArray(configured) ? configured : [configured]).filter(
    (server): server is WebServerOptions => typeof server === 'object' && server !== null,
  );
  const reason: LeftAsConfigured | undefined =
    platform === 'win32'
      ? 'windows'
      : servers.some((server) => server.gracefulShutdown !== undefined)
        ? 'graceful-shutdown'
        : undefined;
  if (!reason || webServerDebugEnabled(debug) || servers.every((server) => server.stdout !== undefined)) return false;
  fs.writeFileSync(leftAsConfiguredMarker(outputFile), reason);
  return true;
}

/** C0 and C1 control characters other than tab: a terminal or log viewer may act on them. */
function isControlCharacter(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return (code < 0x20 && code !== 0x09) || (code >= 0x7f && code <= 0x9f);
}

/** A server output line made safe to print: escape sequences and other control bytes out, length capped. */
function printableServerLine(line: string): string {
  // Whole characters, so the cut never splits an emoji.
  const plain = [...stripVTControlCharacters(line)].filter((character) => !isControlCharacter(character));
  return plain.length > SERVER_OUTPUT_LINE_CHARS
    ? `${plain.slice(0, SERVER_OUTPUT_LINE_CHARS).join('')}… (${plain.length - SERVER_OUTPUT_LINE_CHARS} more characters)`
    : plain.join('');
}

/** The last lines of the server's output file and how many lines it holds in all. */
function serverOutputTailOf(outputFile: string): { lines: string[]; total: number } | undefined {
  let descriptor: number;
  try {
    descriptor = fs.openSync(outputFile, 'r');
  } catch {
    return undefined;
  }
  try {
    const { size } = fs.fstatSync(descriptor);
    let total = 0;
    const chunk = Buffer.alloc(64 * 1024);
    let lastByte = 0x0a;
    for (let position = 0; position < size; position += chunk.length) {
      const read = fs.readSync(descriptor, chunk, 0, chunk.length, position);
      for (let index = 0; index < read; index += 1) if (chunk[index] === 0x0a) total += 1;
      if (read > 0) lastByte = chunk[read - 1];
    }
    if (lastByte !== 0x0a) total += 1;
    const start = Math.max(0, size - SERVER_OUTPUT_TAIL_BYTES);
    const tail = Buffer.alloc(size - start);
    fs.readSync(descriptor, tail, 0, tail.length, start);
    const lines = tail.toString('utf8').replace(/\n$/, '').split('\n');
    // The first line read may start mid-line: drop it, unless it is the only one (its end is shown).
    if (start > 0 && lines.length > 1) lines.shift();
    else if (start > 0) lines[0] = `…${lines[0]}`;
    return { lines: size === 0 ? [] : lines.slice(-SERVER_OUTPUT_TAIL_LINES), total: size === 0 ? 0 : total };
  } finally {
    fs.closeSync(descriptor);
  }
}

/** The wrapped servers' last output lines and the pointer to them, or nothing when none was wrapped. */
function wrappedServerLines(outputFile: string, command: string, failure: 'start' | 'timeout'): string[] {
  const tail = serverOutputTailOf(outputFile);
  if (!tail) return [];
  const what =
    failure === 'timeout' ? 'the server command was not ready before its timeout' : 'the server command did not start';
  if (tail.total === 0) return [`${command}: ${what} and printed nothing on its standard output\n`];
  const lines = `line${tail.total === 1 ? '' : 's'}`;
  const shown =
    tail.lines.length < tail.total ? `last ${tail.lines.length} of ${tail.total} ${lines}` : `${tail.total} ${lines}`;
  return [
    `${command}: the server command's output (${shown}):\n`,
    ...tail.lines.map((line) => `[WebServer] ${printableServerLine(line)}\n`),
    `${command}: ${what}; its own error is in its output above.\n`,
  ];
}

/** The pointer for servers left as configured, read from the marker (#1621, #1632). */
function leftAsConfiguredLines(outputFile: string, command: string): string[] {
  const marker = leftAsConfiguredMarker(outputFile);
  if (!fs.existsSync(marker)) return [];
  const why =
    fs.readFileSync(marker, 'utf8') === 'windows'
      ? 'on Windows StyleProof runs the configured servers exactly as configured, so'
      : 'this config has a server that sets `gracefulShutdown`, so its servers run exactly as configured and';
  return [
    `${command}: ${why} their standard output is not shown here. ` +
      "To see it, add `stdout: 'pipe'` to the `webServer` entry that did not start or was not ready in time, and run again " +
      'with a reporter that prints to the terminal (`list`, `line` or `dot`) and without `quiet: true`: Playwright then prints that output.\n',
  ];
}

/**
 * The capture side of {@link captureServerOutput}: `see` notes Playwright's own report that the
 * server did not start or was not ready in time, and `failureLines` gives what to print once the
 * capture has failed — the server command's last lines and a one-line pointer — or nothing when
 * the server started or its output was left to Playwright.
 */
export function serverOutputTail(outputFile: string) {
  let failure: 'start' | 'timeout' | undefined;
  return {
    see(line: string): void {
      const plain = stripVTControlCharacters(line);
      if (/\bTimed out waiting \d+ms from config\.webServer\b/.test(plain)) failure = 'timeout';
      else if (/\bfrom config\.webServer (?:was not able to start|exited early)\b/.test(plain)) failure ??= 'start';
    },
    failureLines(command: string): string[] {
      if (!failure) return [];
      // A server left as configured kept its output to itself: say how to see it, whichever server failed.
      return [...wrappedServerLines(outputFile, command, failure), ...leftAsConfiguredLines(outputFile, command)];
    },
  };
}
