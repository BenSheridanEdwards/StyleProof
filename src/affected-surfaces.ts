/**
 * Selective remap: given the files a change touched, which declared surfaces
 * could have rendered differently? An OPT-IN speed-up, never the default gate.
 *
 * SOUNDNESS: in the committed-map model a wrong "unaffected" is silent and fatal
 * (a stale base map matches, the diff is empty, the regression ships green), so
 * this OVER-APPROXIMATES. Every uncertainty resolves to the sentinel `'all'`:
 * a global style change, a vanilla (non-module) stylesheet, a computed
 * `import(x)` with no static prefix, or a changed file the graph cannot place.
 *
 * The module graph is an INPUT in the {@link ModuleEdge} shape (dependency-cruiser
 * maps directly); the caller owns graph production. Pure: I/O is injected via `readFile`.
 */

/** One resolved import edge: `from` imports `to`. Mirrors a dependency-cruiser
 *  `modules[].dependencies[]` entry (use `module.source` as `from`, dependency
 *  `resolved` as `to`). `dynamic` is informational; resolution already happened. */
export type ModuleEdge = { from: string; to: string; dynamic?: boolean };

export type AffectedSurfacesInput = {
  /** Repo-relative paths the change touched (as they appear in the graph).
   *  If this and `files` are different objects and neither is an Array or Set,
   *  the verdict is `'all'` because they may share a cursor. The same object is read once. */
  changedFiles: Iterable<string>;
  /** Declared surfaces: capture key → the surface's entry module path. */
  surfaces: Record<string, string>;
  /** Resolved import edges for the source tree (node_modules edges are ignored). */
  graph: Iterable<ModuleEdge>;
  /** Every candidate source file path — the universe a context-module glob can
   *  resolve within. Typically the graph's node set. */
  files: Iterable<string>;
  /** Read a source file's text (for style classification and dynamic-import
   *  recovery). Throwing/returning nothing is treated as "unknown" → `'all'`. */
  readFile: (path: string) => string;
};

/** `'all'` means "re-capture everything" (some change could not be bounded). A
 *  `Set` of surface keys means exactly those surfaces can be affected; any not
 *  listed are provably unaffected and may reuse their committed base map. */
export type AffectedSurfaces = Set<string> | 'all';

// CSS-in-JS global APIs. Soundness depends on this list being complete for the
// libraries in use: an unlisted global API in a .tsx would be misread as scoped.
const CSSJS_GLOBAL = /\b(createGlobalStyle|injectGlobal|globalStyle|globalCss|createGlobalTheme)\b/;

const isConfig = (f: string) =>
  /(?:^|\/)(?:tailwind|postcss|theme|tokens?|panda|uno)\.config\.[cm]?[jt]s$/.test(f) ||
  /(?:^|\/)theme\.[cm]?[jt]s$/.test(f);
const isStyleSheet = (f: string) => /\.(?:css|scss|sass|less|styl|stylus|pcss|postcss|sss)$/i.test(f);
// Any `.module.<ext>` that is not code or JSON is a stylesheet module under some loader
// (CSS, Sass, Less, Stylus, PostCSS, custom); letter case does not change what it is.
export const isCssModule = (f: string) => {
  // A plain index search on the file name keeps this linear for any input.
  const name = f.slice(f.lastIndexOf('/') + 1).toLowerCase();
  const at = name.indexOf('.module.');
  return at >= 0 && at + '.module.'.length < name.length && !/\.(?:[cm]?[jt]sx?|json)$/.test(name);
};
const isCode = (f: string) => /\.[cm]?[jt]sx?$/.test(f);
// Conventional wrappers can render around pages without an import from a page: Next
// (`layout`, `template`, `_app`, `_document`), SPA `App` and its `main` mount, Remix /
// React Router 7 `root`, Gatsby `gatsby-browser` / `gatsby-ssr`, SvelteKit `+layout`
// (including `+layout@` resets and its load modules), and Vue / Nuxt `App.vue`,
// `app.vue` and `layouts/*.vue`.
const WRAPPERS = [
  /(?:^|\/)(?:layout|template|_app|_document|App|main|root|gatsby-browser|gatsby-ssr)\.[cm]?[jt]sx?$/,
  /(?:^|\/)\+layout(?:@[^/.]*)?(?:\.server)?\.(?:svelte|[cm]?[jt]s)$/,
  /(?:^|\/)(?:App|app|layouts\/[^/]+)\.vue$/,
];
// Next also names its wrappers with a custom `pageExtensions` (`_app.page.tsx`, `layout.page.tsx`,
// `_app.mdx`), which only the config, a file that runs code, can confirm. So a name with any
// extension chain that ends in a code or MDX extension counts where Next looks for it: `_app` or
// `_document` in a `pages/` folder, `layout` or `template` in an `app/` folder, at any depth.
// Elsewhere `layout.css.ts` or `App.test.tsx` stays ordinary code.
const NEXT_EXT = String.raw`\.(?:[^/]*\.)?(?:[cm]?[jt]sx?|mdx?)$`;
const NEXT_PAGES_WRAPPER = new RegExp(`^_(?:app|document)${NEXT_EXT}`);
const NEXT_APP_WRAPPER = new RegExp(`^(?:layout|template)${NEXT_EXT}`);
const isNextWrapper = (f: string) => {
  const dirs = f.split('/');
  const name = dirs.pop()!;
  return (
    (dirs.includes('pages') && NEXT_PAGES_WRAPPER.test(name)) || (dirs.includes('app') && NEXT_APP_WRAPPER.test(name))
  );
};
const isWrapper = (f: string) => WRAPPERS.some((wrapper) => wrapper.test(f)) || isNextWrapper(f);
// A single-file component's `<style>` can be global (unscoped Vue, Svelte `:global`, Astro `is:global`).
const isSfc = (f: string) => /\.(vue|svelte|astro)$/.test(f);

/** Per file kind: does this source's style scope stay bounded to its importers? No test → never. */
const SCOPED_WHEN: [matches: (file: string) => boolean, scoped?: (src: string) => boolean][] = [
  [isConfig], // design-system config cascades to every surface
  [isCode, (src) => !CSSJS_GLOBAL.test(src)], // .tsx: global CSS-in-JS or colocated scope
  [isStyleSheet], // CSS Modules and vanilla stylesheets can style elements outside their importers
];

/**
 * `'scope'` (follow the import graph) only for provably-scoped changes — code
 * with no global CSS-in-JS API. Everything else, including unreadable or
 * unrecognized files, is `'all'`.
 */
export function classifyStyleChange(file: string, readFile: (p: string) => string): 'scope' | 'all' {
  const scoped = SCOPED_WHEN.find(([matches]) => matches(file))?.[1];
  if (!scoped) return 'all';
  let src: string;
  try {
    src = readFile(file);
  } catch {
    return 'all';
  }
  return src != null && scoped(src) ? 'scope' : 'all';
}

/** Git gives raw names; escape control characters and line or paragraph separators as
 *  \uXXXX, so a name cannot break the log line in any viewer. */
export const logSafeName = (file: string): string =>
  file.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** Explain why a changed file with an unbounded classification requires a full re-capture. */
export function describeUnboundedStyleChange(file: string): string {
  const name = logSafeName(file);
  return isCssModule(file)
    ? `${name} is treated as a CSS Module (a .module.* file that is not JavaScript, TypeScript or JSON; its rules can reach elements outside its importers)`
    : `${name} could not be proven local (global/config/unreadable)`;
}

// `import(` with a non-string-literal argument, capturing the argument text.
const DYNAMIC_IMPORT = /import\(\s*([^)]+?)\s*\)/g;

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const isSource = (p: string) => !p.includes('node_modules');

/**
 * One spelling for a repo-relative path (`./pages/Home.tsx` = `pages//Home.tsx`)
 * so a reverse-reachability hit cannot miss a differently-spelled surface entry.
 * Pure string math: no realpath, no resolution.
 */
export function canonicalPath(p: string): string {
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    // A leading `..` names a file outside the root; keep it, so `../shared/x` never aliases `shared/x`.
    if (seg === '..' && out.length > 0 && out[out.length - 1] !== '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

/** Read a source file, mapping any throw/nullish result to `undefined`. */
function safeRead(readFile: (p: string) => string, path: string): string | undefined {
  try {
    return readFile(path) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Directory a computed `import()` argument is rooted at: null for a string literal, `'unbounded'` without a static relative prefix, or when the prefix ends in a `.`/`..` segment. */
function contextDir(arg: string, fromDir: string): string | null | 'unbounded' {
  if (/^(['"])[^'"]*\1$/.test(arg)) return null; // the whole argument is one plain string literal
  const prefix = arg.match(/^`([^$`]*)/)?.[1]; // static head of a template literal
  // import(name), import('../x/' + name), or an alias (`@/x/${n}`) the graph cannot place: fail closed.
  if (!prefix || !prefix.includes('/') || !/^\.\.?\//.test(prefix)) return 'unbounded';
  const cut = prefix.lastIndexOf('/') + 1;
  // A head ending in a `.`/`..` segment (`../widgets/..${s}`) can climb out of any directory: fail closed.
  if (/^\.{1,2}$/.test(prefix.slice(cut))) return 'unbounded';
  // A head that ends inside a filename (`../widgets/card-`) is rooted at its directory.
  const dir = normalizeDir(fromDir, prefix.slice(0, cut));
  // A directory above the root (`..`) can lead back into it under any name: fail closed.
  return dir === '..' || dir.startsWith('../') ? 'unbounded' : dir;
}

/** Recover computed `import()`s the resolver dropped as bundler context-module edges; `'unbounded'` when any has no static prefix. */
function recoverContextEdges(from: string, src: string, files: string[]): ModuleEdge[] | 'unbounded' {
  const edges: ModuleEdge[] = [];
  const fromDir = dirOf(from);
  for (const m of src.matchAll(DYNAMIC_IMPORT)) {
    const base = contextDir(m[1], fromDir);
    if (base === 'unbounded') return 'unbounded';
    if (base === null) continue;
    // Any file kind under the directory is a possible target (`${t}.module.css`), not only code.
    for (const f of files) {
      if (base === '' || f.startsWith(`${base}/`)) edges.push({ from, to: f, dynamic: true });
    }
  }
  return edges;
}

/** Resolve a `../a/b/` style prefix against a source file's directory, without fs. */
const normalizeDir = (fromDir: string, prefix: string): string => canonicalPath(`${fromDir}/${prefix}`);

/** Reverse-import adjacency (`imported → importers`) plus recovered context edges; `'all'` when an unbounded dynamic import taints it. */
function buildReverseGraph(
  graph: Iterable<ModuleEdge>,
  files: string[],
  read: (p: string) => string | undefined,
): Map<string, Set<string>> | 'all' {
  const rev = new Map<string, Set<string>>();
  const link = (e: ModuleEdge) => rev.set(e.to, (rev.get(e.to) ?? new Set()).add(e.from));
  for (const e of graph) if (isSource(e.from) && isSource(e.to)) link(e);
  for (const f of files) {
    const src = isCode(f) ? read(f) : undefined;
    if (src === undefined) continue;
    const extra = recoverContextEdges(f, src, files);
    if (extra === 'unbounded') return 'all';
    extra.forEach(link);
  }
  return rev;
}

function isIndependentCollection(iterable: Iterable<string>): boolean {
  return Array.isArray(iterable) || iterable instanceof Set;
}

/**
 * The declared surfaces a change could have altered, or `'all'`. Any surface not
 * in the returned set is provably unaffected and may reuse its committed base map.
 */
export function affectedSurfaces(input: AffectedSurfacesInput): AffectedSurfaces {
  return explainedAffectedSurfaces(input).result;
}

/** An {@link affectedSurfaces} verdict, with the reason when a change reaches a conventional wrapper. */
export type ExplainedAffectedSurfaces = { result: AffectedSurfaces; reason?: string };

/**
 * {@link affectedSurfaces}, plus the reason when the verdict is `'all'` because a change reaches a
 * conventional wrapper. Other `'all'` reasons come from {@link unboundedStyleChange} and the caller.
 */
export function explainedAffectedSurfaces(input: AffectedSurfacesInput): ExplainedAffectedSurfaces {
  const all = { result: 'all' } as const;
  const sameInput = input.changedFiles === input.files;
  // Distinct iterables may share a cursor. Arrays and sets can be read independently.
  if (!sameInput && !isIndependentCollection(input.files) && !isIndependentCollection(input.changedFiles)) return all;

  // Every path goes through one spelling; `readFile` is keyed on the caller's
  // ORIGINAL spellings, so resolve a canonical path back before reading.
  // The dependency scan needs every file. Reuse that list when both inputs are the same object.
  const files = [...input.files];
  const changedFiles = sameInput ? files : [...input.changedFiles];
  const canonFiles = files.map((f) => canonicalPath(f));
  const originalByCanon = new Map<string, string>();
  for (const orig of [...files, ...changedFiles]) {
    const c = canonicalPath(orig);
    if (!originalByCanon.has(c)) originalByCanon.set(c, orig);
  }
  const changed = changedFiles.map(canonicalPath);
  const surfaces = Object.fromEntries(Object.entries(input.surfaces).map(([k, f]) => [k, canonicalPath(f)]));
  const graph = [...input.graph].map((e) => ({ ...e, from: canonicalPath(e.from), to: canonicalPath(e.to) }));
  const read = (canon: string): string | undefined => safeRead(input.readFile, originalByCanon.get(canon) ?? canon);

  // 1. A style change that escapes its importers forces a full re-capture.
  if (changed.some((f) => escapesImporters(f, read))) return all;

  // 2. Reverse reachability (+ recovered context edges; unbounded dynamic → all).
  const rev = buildReverseGraph(graph, canonFiles, read);
  if (rev === 'all') return all;

  // 3. Map each changed file to the surfaces that transitively import it.
  const entryFiles = new Set(Object.values(surfaces));
  // An entry path in neither `files` nor any graph edge is unplaceable: reverse
  // reachability could never route a change to it, so fail closed.
  const placeable = new Set<string>([...canonFiles, ...graph.flatMap((e) => [e.from, e.to])]);
  if ([...entryFiles].some((f) => !placeable.has(f))) return all;

  const staticTargets = new Set(graph.filter((e) => isSource(e.from) && isSource(e.to)).map((e) => e.to));
  return surfacesReached(changed, surfaces, (f) => changeReach(f, entryFiles, staticTargets, rev));
}

/** The surfaces whose entries the changed files reach, or `'all'` (with the reason when a wrapper causes it). */
function surfacesReached(
  changed: string[],
  surfaces: Record<string, string>,
  reachOf: (f: string) => ReturnType<typeof changeReach>,
): ExplainedAffectedSurfaces {
  const affectedFiles = new Set<string>();
  for (const f of changed) {
    const reach = reachOf(f);
    if (reach === 'all') return { result: 'all' };
    if ('wrapper' in reach) return { result: 'all', reason: wrapperReason(f, reach.wrapper, surfaces) };
    for (const src of reach.files) affectedFiles.add(src);
  }
  return {
    result: new Set(
      Object.entries(surfaces)
        .filter(([, file]) => affectedFiles.has(file))
        .map(([key]) => key),
    ),
  };
}

/** Why a change that reaches a conventional wrapper re-captures every surface, naming any surface it is the entry of. */
function wrapperReason(changed: string, wrapper: string, surfaces: Record<string, string>): string {
  const keys = Object.keys(surfaces)
    .filter((key) => surfaces[key] === wrapper)
    .sort()
    .map(logSafeName);
  const entry = keys.length > 0 ? ` and the entry of surface ${keys.join(', ')}` : '';
  const subject =
    changed === wrapper ? `${logSafeName(wrapper)} is` : `${logSafeName(changed)} reaches ${logSafeName(wrapper)},`;
  return `${subject} a conventional wrapper${entry}, which can render around every page without a page importing it, so every surface is re-captured`;
}

/** The changed file and every file that transitively imports it, or `'all'` when the graph cannot bound where it renders. */
function changeReach(
  f: string,
  entryFiles: Set<string>,
  staticTargets: Set<string>,
  rev: Map<string, Set<string>>,
): { files: Set<string> } | { wrapper: string } | 'all' {
  // A changed wrapper renders around every page whether or not anything imports it (Next loads
  // `pages/_app.tsx` by convention), so name it before the ownership checks below.
  if (isWrapper(f)) return { wrapper: f };
  // Context recovery may widen a resolved dependency, but cannot establish
  // ownership of an otherwise unplaced change (including CSS url()/font assets).
  if (!entryFiles.has(f) && !staticTargets.has(f)) return 'all';
  const reach = reverseReach(f, rev);
  if (reach.size === 0 && !entryFiles.has(f)) return 'all';
  // Only conventional wrappers imply rendering outside declared import paths.
  // Stop at surfaces for this check: page → routes → App → main is bounded by
  // the page, while a separate dependency → App/layout path remains unbounded.
  // A wrapper counts even when it is a surface entry itself: it still renders around every other page.
  const wrapper = [f, ...reverseReach(f, rev, entryFiles)].find(isWrapper);
  if (wrapper !== undefined) return { wrapper };
  return { files: new Set([f, ...reach]) };
}

/** A changed file whose kind participates in style scope (stylesheet, code, config, or single-file component). */
const isStyleOrCode = (f: string) => isStyleSheet(f) || isCode(f) || isConfig(f) || isSfc(f);

/** Step 1's test: a CSS Module, or a style/code change whose scope escapes its importers. */
function escapesImporters(file: string, read: (p: string) => string | undefined): boolean {
  return isCssModule(file) || (isStyleOrCode(file) && classifyCanon(file, read) === 'all');
}

/** The first changed file that forces a full re-capture by itself, for the explanation. */
export function unboundedStyleChange(changedFiles: string[], readFile: (p: string) => string): string | undefined {
  const read = (p: string) => safeRead(readFile, p);
  return changedFiles.find(isCssModule) ?? changedFiles.find((f) => escapesImporters(f, read));
}

/**
 * Changed paths from `git diff --name-status -z`. A rename or copy lists its destination.
 * A rename also lists its source when that was a stylesheet or a conventional wrapper: a
 * stylesheet renamed away still changed every page it styled, and a wrapper such as
 * `app/shop/layout.tsx` renamed away no longer wraps pages that never imported it. A copy
 * leaves its source in place, unchanged.
 */
export function changedPathsFromNameStatus(output: string): string[] {
  const fields = output.split('\0');
  const paths: string[] = [];
  for (let i = 0; i < fields.length - 1;) {
    const status = fields[i++]!;
    if (!status) continue;
    if (/^[RC]/.test(status)) {
      const from = fields[i++]!;
      const to = fields[i++]!;
      if (status.startsWith('R') && (isStyleSheet(from) || isCssModule(from) || isWrapper(from))) paths.push(from);
      paths.push(to);
    } else {
      paths.push(fields[i++]!);
    }
  }
  return paths;
}

/** {@link classifyStyleChange} against a reader that returns `undefined` for a missing
 *  file (rather than throwing), matching the reverse-graph reader shape. */
function classifyCanon(file: string, read: (p: string) => string | undefined): 'scope' | 'all' {
  return classifyStyleChange(file, (p) => {
    const src = read(p);
    if (src == null) throw new Error('unreadable');
    return src;
  });
}

function reverseReach(file: string, rev: Map<string, Set<string>>, stopAt?: Set<string>): Set<string> {
  const seen = new Set<string>();
  const stack = [file];
  while (stack.length) {
    const cur = stack.pop()!;
    if (stopAt?.has(cur)) continue;
    for (const importer of rev.get(cur) ?? []) {
      if (!seen.has(importer)) {
        seen.add(importer);
        stack.push(importer);
      }
    }
  }
  return seen;
}

/**
 * Render an {@link affectedSurfaces} verdict as lines a CI log can print.
 * `allSurfaces` names what is reused from base; `reason` optionally explains an
 * `'all'` verdict.
 */
export function explainAffectedSurfaces(
  result: AffectedSurfaces,
  allSurfaces: Iterable<string>,
  reason?: string,
): string {
  const all = [...allSurfaces].sort();
  if (result === 'all') {
    const why = reason ? ` — ${reason}` : '';
    return [
      `selective remap: OFF → re-capture all ${all.length} surface(s)${why}`,
      ...all.map((k) => `  ↻ ${k} (re-capture)`),
    ].join('\n');
  }
  const recapture = [...result].sort();
  const reused = all.filter((k) => !result.has(k));
  return [
    `selective remap: ON → re-capture ${recapture.length}, reuse ${reused.length} from base`,
    ...recapture.map((k) => `  ↻ ${k} (re-capture — a changed file reaches it)`),
    ...reused.map((k) => `  ✓ ${k} (reuse base map — no changed file reaches it)`),
  ].join('\n');
}
