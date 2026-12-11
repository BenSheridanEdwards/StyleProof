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

/** Playwright's own prefix when a webServer has no `name`. */
const DEFAULT_SERVER_NAME = 'WebServer';
/** How many of the server command's last output lines a failed start shows. */
const SERVER_OUTPUT_TAIL_LINES = 50;

type WebServerOptions = { stdout?: unknown; name?: unknown };

/**
 * Inside the capture's Playwright config: pipe each server command's standard output, which
 * Playwright drops by default, so a server that fails to start can show its own error (#1615).
 * A config that sets `stdout` on any server keeps its choice for all of them. The prefixes of
 * the piped lines go to `heldPrefixesFile`, so the capture can hold those lines back and print
 * only the last of them when the start fails: a run that works logs what it always did.
 */
export function pipeServerOutput<T>(webServer: T, heldPrefixesFile: string): T {
  const servers = (Array.isArray(webServer) ? webServer : [webServer]) as unknown[];
  const options = servers.filter((server): server is WebServerOptions => typeof server === 'object' && server !== null);
  if (options.length === 0 || options.some((server) => server.stdout !== undefined)) return webServer;
  const names = options.map((server) => server.name).filter((name): name is string => typeof name === 'string');
  fs.writeFileSync(heldPrefixesFile, JSON.stringify([...new Set([...names, DEFAULT_SERVER_NAME])]));
  const piped = options.map((server) => ({ ...server, stdout: 'pipe' }));
  return (Array.isArray(webServer) ? piped : piped[0]) as T;
}

/**
 * The capture side of {@link pipeServerOutput}: `hold` keeps a piped server output line out of
 * the log (true when it took the line), `see` notes Playwright's own webServer start failure, and
 * `failureLines` gives what to print once the capture has failed — the server command's last
 * lines and a one-line pointer — or nothing when the server started.
 */
export function serverOutputTail(heldPrefixesFile: string) {
  let prefixes: string[] | undefined;
  const held: string[] = [];
  let heldCount = 0;
  let startFailed = false;
  const heldPrefixes = (): string[] => {
    if (prefixes) return prefixes;
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(heldPrefixesFile, 'utf8'));
      if (Array.isArray(parsed)) prefixes = parsed.filter((name): name is string => typeof name === 'string');
    } catch {
      // Not written yet, or this config sets stdout itself: hold nothing.
    }
    return prefixes ?? [];
  };
  return {
    hold(line: string): boolean {
      const prefix = /^\[([^\]\n]+)\] /.exec(stripVTControlCharacters(line))?.[1];
      if (prefix === undefined || !heldPrefixes().includes(prefix)) return false;
      held.push(line.endsWith('\n') ? line : `${line}\n`);
      if (held.length > SERVER_OUTPUT_TAIL_LINES) held.shift();
      heldCount += 1;
      return true;
    },
    see(line: string): void {
      if (/\bfrom config\.webServer\b/.test(stripVTControlCharacters(line))) startFailed = true;
    },
    failureLines(command: string): string[] {
      if (!startFailed || heldPrefixes().length === 0) return [];
      const pointer = `${command}: the server command did not start; its own error is in its output above`;
      if (heldCount === 0)
        return [`${command}: the server command did not start and printed nothing on its standard output\n`];
      const lines = `line${heldCount === 1 ? '' : 's'}`;
      const shown = held.length < heldCount ? `last ${held.length} of ${heldCount} ${lines}` : `${heldCount} ${lines}`;
      return [`${command}: the server command's output (${shown}):\n`, ...held, `${pointer}.\n`];
    },
  };
}
