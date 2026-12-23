/**
 * Storybook mode: one surface per story, read from the `index.json` a static
 * `storybook build` writes. StyleProof has no dependency on Storybook; it reads that
 * file and drives Storybook's own `iframe.html`, listening to the preview's events.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import type { Surface } from './runner.js';

export type StorybookSurfaceOptions = {
  /** The folder `storybook build` wrote, relative to `cwd`. Default `storybook-static`. */
  staticDir?: string;
  /** Project root `staticDir` is resolved against. Defaults to the current working directory. */
  cwd?: string;
  /** URL path the static build is served under, relative to the capture's base URL. Default `/`. */
  basePath?: string;
  /** Viewport widths for every story. Default `[1280]`; never detected from Storybook's own CSS. */
  widths?: number[];
  /** Viewport height: a number, or a function of the width (default 800). */
  height?: Surface['height'];
  /** Extra selectors to skip in every story, on top of Storybook's own frame elements. */
  ignore?: string[];
  /**
   * Story ids deliberately not captured, each with a reason. An excluded id is never checked as a capture
   * key. An id that is not in `index.json` fails the coverage guard test, which runs when the spec runs
   * under Playwright (`npx playwright test -c playwright.styleproof.config.ts`), not under `styleproof capture`.
   */
  exclude?: Record<string, string>;
};

/** Spread into `defineStyleMapCapture`: the stories to capture, every story id as `expected`, and `exclude`. */
export type StorybookSurfaces = {
  surfaces: Surface[];
  expected: string[];
  exclude: Record<string, string>;
};

/** The `index.json` versions this release reads (Storybook 8 and later write version 5). */
const KNOWN_INDEX_VERSIONS = [5];
const DEFAULT_WIDTH = 1280;
/** The one statement of supported versions, used in every message that needs it. */
export const STORYBOOK_SUPPORT =
  "StyleProof's Storybook mode has been run against Storybook 8.6.19, 10.6.10 and 11.0.4; Storybook before 8.5 is not supported.";
/** Added to a navigate timeout: the story never sent `storyFinished`. */
const NEVER_FINISHED =
  'Storybook never signalled that this story finished. The likely causes: a Storybook older than 8.5, ' +
  'which does not send that signal, or a play function that never ends.';

/**
 * Storybook's own elements in `iframe.html` and the roots its preview adds to the body.
 * Everything else in the body is the story's, including what a
 * story mounts on `body` outside `#storybook-root` (dialogs, popovers, menus).
 */
export const STORYBOOK_FRAME_SELECTORS = [
  // The loading, docs-loading, "No Preview" and error blocks.
  'body > .sb-wrapper',
  // The docs root, the highlights root (Storybook 10 and later) and any other Storybook root.
  'body > [id^="storybook-"]:not(#storybook-root)',
];

type IndexEntry = { id: string; title: string; name: string; type?: string; subtype?: string };

/**
 * The text of Storybook's own `<style>` blocks in the build's `iframe.html` (its frame and layout
 * CSS, which Storybook 8 writes with CSS nesting). The capture leaves them out of the Change Reach
 * ledger, so they never make the changed-rule count unknown; their effect on the body still shows
 * in the computed styles. Styles a project adds through `preview-head.html` stay in the ledger.
 */
function storybookFrameCss(staticDir: string, shown: string): string[] {
  let html: string;
  try {
    html = fs.readFileSync(path.join(staticDir, 'iframe.html'), 'utf8');
  } catch {
    fail(`${shown} has no iframe.html beside it. Rebuild the Storybook with storybook build.`);
  }
  return styleBlocks(html).filter((css) => css.includes('.sb-show-main'));
}

/** The trimmed text of each `<style …>…</style>` block, found in one forward pass (no backtracking). */
export function styleBlocks(html: string): string[] {
  // Case-insensitive patterns on the original string: lower-casing it first can change its length
  // (`İ` becomes two code units), which would shift every position found after it.
  const open = /<style(?=[\s/>])/gi;
  const close = /<\/style>/gi;
  const blocks: string[] = [];
  for (let found = open.exec(html); found; found = open.exec(html)) {
    const start = html.indexOf('>', found.index + 6);
    if (start === -1) return blocks;
    close.lastIndex = start + 1;
    const end = close.exec(html);
    if (!end) return blocks;
    blocks.push(html.slice(start + 1, end.index).trim());
    open.lastIndex = end.index + end[0].length;
  }
  return blocks;
}

/**
 * The Storybook version the build states in its `project.json`, when it states one as data.
 * A build from before 8.5 fails here once, instead of every story waiting for a signal it never sends.
 */
function assertSupportedStorybook(staticDir: string): void {
  let version: unknown;
  try {
    const project = JSON.parse(fs.readFileSync(path.join(staticDir, 'project.json'), 'utf8'));
    version = project?.storybookPackages?.storybook?.version;
  } catch {
    return; // no readable project.json: do not guess
  }
  const match = typeof version === 'string' ? /^v?(\d+)\.(\d+)(?:[.+-]|$)/.exec(version) : null;
  if (!match) return;
  if (typeof version === 'string' && /^v?0\.0\.0-/.test(version))
    fail(
      `Cannot verify the Storybook version of canary build ${version}. Use a numbered release. ${STORYBOOK_SUPPORT}`,
    );
  const [major, minor] = [Number(match[1]), Number(match[2])];
  if (major < 8 || (major === 8 && minor < 5))
    fail(
      `this build was made by Storybook ${version} (its project.json says so), which does not send the signal ` +
        `StyleProof waits for when a story has finished. ${STORYBOOK_SUPPORT}`,
    );
}

function fail(message: string): never {
  throw new Error(`StyleProof Storybook: ${message}`);
}

function readIndex(file: string, shown: string): { v: unknown; entries: unknown } {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    fail(
      code === 'ENOENT'
        ? `${shown} was not found. Build the Storybook first (storybook build --output-dir ${path.dirname(shown)}), ` +
            'or set staticDir to the folder your build writes.'
        : `${shown} could not be read (${code ?? String(error)}). Rebuild the Storybook with storybook build.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail(`${shown} is not valid JSON. Rebuild the Storybook with storybook build.`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    fail(`${shown} is not a Storybook index (expected a JSON object). Rebuild the Storybook with storybook build.`);
  return parsed as { v: unknown; entries: unknown };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A `title` or `name` as text; anything else is not something Storybook writes. */
function textField(value: Record<string, unknown>, field: 'title' | 'name', key: string, shown: string): string {
  const text = value[field] ?? '';
  if (typeof text !== 'string')
    fail(`${shown} entry '${key}' has a ${field} that is not text. Rebuild the Storybook with storybook build.`);
  return text;
}

/** One index entry as a story, or undefined for a docs page or a story's test entry. */
function storyOf(key: string, value: unknown, shown: string): IndexEntry | undefined {
  if (!isObject(value) || value.id !== key || typeof value.type !== 'string')
    fail(`${shown} entry '${key}' is not a Storybook index entry. Rebuild the Storybook with storybook build.`);
  if (value.type !== 'story' || (value.subtype ?? 'story') !== 'story') return undefined;
  return { id: key, title: textField(value, 'title', key, shown), name: textField(value, 'name', key, shown) };
}

// Longest artifact suffix a capture writes after the key (`@<width>.placeholder-shown.png`), for the name limit.
const LONGEST_SUFFIX = '@99999.placeholder-shown.png';

/** Why `id` cannot name a capture file or travel in a URL, or undefined when it can. */
export function unsafeStoryIdReason(id: string): string | undefined {
  if (!id.length) return 'is empty';
  if (id.includes('/') || id.includes('\\')) return 'contains a path separator';
  if (id === '.' || id === '..' || id.includes('..')) return "contains '..' or is a dot name";
  const isControl = (code: number) => code < 0x20 || (code >= 0x7f && code <= 0x9f); // NUL included
  if ([...id].some((character) => isControl(character.codePointAt(0) ?? 0))) return 'contains a control character';
  // ASCII whitespace only: Storybook keeps U+3000 and U+00A0 in ids, and a file name holds them.
  if (/[ \t\n\v\f\r]/.test(id)) return 'contains whitespace';
  if (id.startsWith('-') || id.startsWith('.')) return 'starts with a hyphen or a dot';
  if (id.endsWith('.')) return 'ends with a dot';
  if (/[<>:"|?*]/.test(id)) return 'contains a character file systems do not allow (< > : " | ? *)';
  if (id === '__proto__' || Object.hasOwn(Object.prototype, id)) return 'is a reserved JavaScript name';
  if (Buffer.byteLength(id + LONGEST_SUFFIX) > 255) return 'is too long for a file name';
  return undefined;
}

/** Stories to capture: every safe id, and no two that one case-insensitive file system would merge. */
function capturedStories(stories: IndexEntry[], exclude: Record<string, string>, shown: string): IndexEntry[] {
  const captured = stories.filter((story) => !Object.hasOwn(exclude, story.id));
  const byFileName = new Map<string, string>();
  for (const { id } of captured) {
    const reason = unsafeStoryIdReason(id);
    if (reason)
      fail(
        `${shown} story id ${JSON.stringify(id)} cannot name a capture file: it ${reason}. Rename the story ` +
          `(its title or name) so the id has none of that, or leave it out with exclude: { ${JSON.stringify(id)}: 'why' }.`,
      );
    const fileName = id.normalize('NFC').toLowerCase();
    const other = byFileName.get(fileName);
    if (other)
      fail(
        `${shown} story ids ${JSON.stringify(other)} and ${JSON.stringify(id)} would share one capture file name on ` +
          'a case-insensitive file system (macOS, Windows). Rename one of the stories, or leave one out with exclude.',
      );
    byFileName.set(fileName, id);
  }
  return captured;
}

/** Stories only: docs pages and any other entry kind are not visual states of a component. */
function storyEntries(index: { v: unknown; entries: unknown }, shown: string): IndexEntry[] {
  if (!KNOWN_INDEX_VERSIONS.includes(index.v as number))
    fail(
      `${shown} has index version ${JSON.stringify(index.v)}, which this StyleProof release does not know ` +
        `(it reads version ${KNOWN_INDEX_VERSIONS.join(', ')}). ${STORYBOOK_SUPPORT}`,
    );
  if (!isObject(index.entries)) fail(`${shown} has no entries object. Rebuild the Storybook with storybook build.`);
  const stories = Object.entries(index.entries).flatMap(([key, value]) => storyOf(key, value, shown) ?? []);
  if (!stories.length)
    fail(
      `${shown} lists no stories (docs pages are left out). Add a story, or check the stories glob in .storybook/main.`,
    );
  // Code-unit order: the same on every machine, whatever its locale.
  return stories.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

type StoryEvent = { name: string; storyId?: string; status?: string; message?: string };
type StoryOutcome = { state: 'rendered' | 'missing' | 'error' | 'play-error'; message?: string };

/**
 * Runs before Storybook's scripts: record the preview channel's render events, so the
 * capture knows the story finished (play function included) or why it did not.
 */
function recordStorybookEvents(): void {
  const w = window as unknown as Record<string, unknown> & { __styleproofStorybook?: StoryEvent[] };
  if (w.__styleproofStorybook) return;
  const events: StoryEvent[] = [];
  w.__styleproofStorybook = events;
  const names = [
    'storyFinished',
    'storyMissing',
    'storyErrored',
    'storyThrewException',
    'playFunctionThrewException',
    'unhandledErrorsWhilePlaying',
  ];
  const messageOf = (payload: unknown): string | undefined => {
    const first = (Array.isArray(payload) ? payload[0] : payload) as Record<string, unknown> | undefined;
    const text = first?.message ?? first?.title ?? first?.description;
    return typeof text === 'string' ? text : undefined;
  };
  let channel: unknown;
  Object.defineProperty(window, '__STORYBOOK_ADDONS_CHANNEL__', {
    configurable: true,
    get: () => channel,
    set: (value: { on?: (name: string, listener: (payload: unknown) => void) => void } | undefined) => {
      channel = value;
      for (const name of names) {
        value?.on?.(name, (payload) => {
          const record = (payload ?? {}) as Record<string, unknown>;
          events.push({
            name,
            storyId: typeof record.storyId === 'string' ? record.storyId : undefined,
            status: typeof record.status === 'string' ? record.status : undefined,
            message: messageOf(payload),
          });
        });
      }
    },
  });
}

/** Polled in the page: the story's outcome once Storybook has one, else null. The first event decides. */
function storyOutcome(id: string): StoryOutcome | null {
  const failures: Record<string, StoryOutcome['state']> = {
    storyMissing: 'missing',
    playFunctionThrewException: 'play-error',
    unhandledErrorsWhilePlaying: 'play-error',
    storyErrored: 'error',
    storyThrewException: 'error',
  };
  const events = (window as unknown as { __styleproofStorybook?: StoryEvent[] }).__styleproofStorybook ?? [];
  const event = events.find((e) => Object.hasOwn(failures, e.name) || (e.name === 'storyFinished' && e.storyId === id));
  if (event) {
    const state = failures[event.name] ?? (event.status === 'success' ? 'rendered' : 'error');
    return { state, ...(event.message ? { message: event.message } : {}) };
  }
  const shown = document.body?.classList;
  if (shown?.contains('sb-show-nopreview')) return { state: 'missing' };
  if (shown?.contains('sb-show-errordisplay'))
    return { state: 'error', message: document.getElementById('error-message')?.textContent?.trim() || undefined };
  return null;
}

/**
 * Name what the story mounted straight on `body` (dialogs, popovers, menus) by its order among the
 * story's own body children, so its capture path does not shift when a Storybook release adds or
 * removes a frame element beside it. Elements that already carry an identity StyleProof keys on
 * keep it. `data-styleproof-key` is StyleProof's own identity attribute; it styles nothing.
 */
function nameStoryBodyChildren(frameSelectors: string[]): void {
  let order = 0;
  for (const element of Array.from(document.body.children)) {
    if (element.id === 'storybook-root' || frameSelectors.some((selector) => element.matches(selector))) continue;
    if (['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE', 'NOSCRIPT'].includes(element.tagName)) continue;
    order++;
    if (['data-styleproof-key', 'id', 'data-testid', 'data-test'].some((name) => element.hasAttribute(name))) continue;
    element.setAttribute('data-styleproof-key', `storybook-body-${order}`);
  }
}

function outcomeError(story: IndexEntry, outcome: StoryOutcome): Error {
  const name = `'${story.id}' (${[story.title, story.name].filter(Boolean).join(' › ')})`;
  const detail = outcome.message ? `: ${outcome.message}` : '';
  if (outcome.state === 'missing')
    return new Error(
      `StyleProof Storybook: Storybook could not find story ${name}. index.json lists it, so the build is stale ` +
        'or its story file failed to load. Rebuild with storybook build and check the browser console.',
    );
  if (outcome.state === 'play-error')
    return new Error(`StyleProof Storybook: the play function of story ${name} threw${detail}`);
  return new Error(`StyleProof Storybook: story ${name} showed Storybook's error page${detail}`);
}

async function openStory(page: Page, story: IndexEntry, basePath: string): Promise<void> {
  await page.addInitScript(recordStorybookEvents);
  await page.goto(`${basePath}iframe.html?id=${encodeURIComponent(story.id)}&viewMode=story`);
  const handle = await page.waitForFunction(storyOutcome, story.id, { polling: 50, timeout: 0 });
  const outcome = (await handle.jsonValue()) as StoryOutcome;
  await handle.dispose();
  if (outcome.state !== 'rendered') throw outcomeError(story, outcome);
  await page.evaluate(nameStoryBodyChildren, STORYBOOK_FRAME_SELECTORS);
}

/**
 * Every story in a static Storybook build as a StyleProof surface keyed by its story id.
 * Docs pages are left out. Spread the result into `defineStyleMapCapture`:
 * `defineStyleMapCapture({ ...storybookSurfaces(), dir: process.env.STYLEMAP_DIR })`.
 */
/** `value` without leading and trailing slashes (a loop, not a regex: the input is the caller's). */
function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === '/') start++;
  while (end > start && value[end - 1] === '/') end--;
  return value.slice(start, end);
}

export function storybookSurfaces(options: StorybookSurfaceOptions = {}): StorybookSurfaces {
  const staticDir = options.staticDir ?? 'storybook-static';
  const shownDir = staticDir.split('\\').join('/');
  const shown = `${shownDir.startsWith('/') ? '/' : ''}${trimSlashes(shownDir)}/index.json`;
  // An empty list would fall through to widths detected from the page, whose @media rules are Storybook's.
  if (options.widths?.length === 0)
    fail('widths is empty. Give at least one width, such as widths: [1280], or leave the option out for 1280.');
  if (
    options.widths !== undefined &&
    (!Array.isArray(options.widths) || !options.widths.every((width) => Number.isSafeInteger(width) && width > 0))
  )
    fail('widths must be a list of positive whole numbers, such as widths: [1280].');
  const buildDir = path.resolve(options.cwd ?? process.cwd(), staticDir);
  assertSupportedStorybook(buildDir);
  const stories = storyEntries(readIndex(path.join(buildDir, 'index.json'), shown), shown);
  const frameCss = storybookFrameCss(buildDir, shown);
  const basePathInner = trimSlashes(options.basePath ?? '/');
  const basePath = basePathInner ? `/${basePathInner}/` : '/';
  const exclude = options.exclude ?? {};
  const ignore = [...STORYBOOK_FRAME_SELECTORS, ...(options.ignore ?? [])];
  return {
    surfaces: capturedStories(stories, exclude, shown).map((story) => ({
      key: story.id,
      go: (page) => openStory(page, story, basePath),
      widths: options.widths ?? [DEFAULT_WIDTH],
      ...(options.height !== undefined ? { height: options.height } : {}),
      ignore,
      ...(frameCss.length ? { frameCss } : {}),
      timeoutHint: NEVER_FINISHED,
    })),
    expected: stories.map((story) => story.id),
    exclude,
  };
}
