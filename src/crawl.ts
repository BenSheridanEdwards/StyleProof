/**
 * Link-crawl surface discovery for apps whose surfaces aren't filesystem routes (a single-route
 * SPA exposes its views only as the rendered nav's links). Pure: raw hrefs → deduped, keyed,
 * navigable surfaces; `defineCrawlCapture` in `runner.ts` does the navigation.
 */

/** A discovered surface: a filename-safe key and the same-origin path+query to navigate. */
export type CrawlLink = { key: string; url: string };

/** Keep only links whose resolved URL matches a substring, RegExp, or predicate. Omit to keep every same-origin link. */
export type LinkMatch = string | RegExp | ((url: URL) => boolean);

export type SelectLinksOptions = {
  /** Absolute URL of the crawled page. Relative hrefs resolve against it; only same-origin links are kept. */
  base: string;
  match?: LinkMatch;
  /** Derive the surface key from a link URL. Default: {@link defaultLinkKey}. */
  key?: (url: URL) => string;
  /** Also capture the crawled page itself as the first surface (a SPA with no links at all). */
  includeSelf?: boolean;
};

/** Shared frontier state for {@link selectObservedNavs}; `seen` and `usedKeys` are mutated so repeated drains stay deduped. */
export type ObservedNavOptions = Pick<SelectLinksOptions, 'base' | 'match' | 'key'> & {
  seen: Set<string>;
  usedKeys: Set<string>;
};

const EMPTY_HASH_ROUTE = /^#!?\/(?:\?.*)?$/s;
const HASH_ROUTE = /^#!?(\/[^?]*)(\?.*)?$/s;

/** Path segments, then query-param values sorted by param name. */
function routeParts(pathname: string, params: URLSearchParams): string[] {
  const values = [...params]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, v]) => v)
    .filter(Boolean);
  return [...pathname.split('/').filter(Boolean), ...values];
}

/**
 * Filename-safe key from a link URL: path segments plus query-param VALUES (the discriminator
 * for a tab SPA — `/?tab=overview` → `overview`; `/blog/post` → `blog-post`). Params are sorted
 * by name first, so the same logical route keys identically whatever order the nav rendered.
 * A hash-router fragment (`#/route`, `#!/route`) adds its route the same way (`/#/settings` →
 * `settings`), so a hash route keeps its key whatever order it was discovered in. A plain
 * `#anchor` is not a route and stays out of the key.
 */
export function defaultLinkKey(url: URL): string {
  const hashRoute = EMPTY_HASH_ROUTE.test(url.hash) ? null : HASH_ROUTE.exec(url.hash);
  const hashParts = hashRoute ? routeParts(hashRoute[1], new URLSearchParams(hashRoute[2])) : [];
  const slug = [...routeParts(url.pathname, url.searchParams), ...hashParts]
    .join('-')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return slug || 'index';
}

/**
 * Parse one `--route` value into a crawl link. `key=path` applies only when the
 * text before the first `=` is a plain key (no `/`, `?`, `#` or `:`); any other
 * input is a whole path or URL, kept unchanged with a derived key, so a query
 * string such as `/?tab=reports` is never split at its own `=` (#967).
 */
export function parseCrawlRoute(input: string, baseUrl: string | URL): CrawlLink {
  const eq = input.indexOf('=');
  const key = eq > 0 ? input.slice(0, eq) : '';
  if (key && !/[/?#:]/.test(key)) return { key, url: input.slice(eq + 1) };
  return { key: defaultLinkKey(new URL(input, baseUrl)), url: input };
}

function matches(url: URL, match?: LinkMatch): boolean {
  if (match === undefined) return true;
  if (typeof match === 'string') return url.href.includes(match);
  if (match instanceof RegExp) return match.test(url.href);
  return match(url);
}

/** Resolve one href to a same-origin http(s) URL passing `match`, or null (malformed, mailto:/tel:/javascript:, external). */
function resolveLink(href: string, base: URL, match?: LinkMatch): URL | null {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null; // malformed href — skip, never throw into a spec
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return url.origin === base.origin && matches(url, match) ? url : null;
}

/** Path+query to navigate, plus the fragment when it is a hash-router route (`#/…`, `#!/…`); a plain `#anchor` is dropped. */
export function navigablePath(url: URL): string {
  return url.pathname + url.search + (HASH_ROUTE.test(url.hash) && !EMPTY_HASH_ROUTE.test(url.hash) ? url.hash : '');
}

function toLink(href: string, base: URL, keyFor: (url: URL) => string, match?: LinkMatch): CrawlLink | null {
  const url = resolveLink(href, base, match);
  if (!url) return null;
  if (HASH_ROUTE.test(url.hash) && !EMPTY_HASH_ROUTE.test(url.hash))
    return { key: keyFor(url), url: navigablePath(url) }; // a hash-router route is its own surface
  const path = url.pathname + url.search;
  if (url.hash && path === base.pathname + base.search) return null; // a bare fragment of the crawl root is the same page
  url.hash = ''; // navigate the surface, not a scroll anchor within it
  return { key: keyFor(url), url: path };
}

/** A URL the app navigated to PROGRAMMATICALLY (history API). The fragment is KEPT: a pushState
 *  to `/#/route` is a deliberate navigation (hash routers), and in-page anchors never reach here. */
function toObservedLink(href: string, base: URL, keyFor: (url: URL) => string, match?: LinkMatch): CrawlLink | null {
  const url = resolveLink(href, base, match);
  return url ? { key: keyFor(url), url: url.pathname + url.search + url.hash } : null;
}

/** `?b=2&a=1` → `?a=1&b=2`: params sorted by name (stable, so repeated names keep their order), as `defaultLinkKey` does. */
function sortedSearch(search: string): string {
  const name = (pair: string): string => pair.split('=')[0];
  const pairs = search.slice(1).split('&');
  return `?${pairs.sort((a, b) => (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0)).join('&')}`;
}

/** Dedup identity for a navigable path+query, so two forms of one route never capture twice: a
 *  trailing slash is stripped (never from the root `/`, nor from the query), a trailing
 *  `index.html` collapses to its directory, and query params are sorted. A real `about.html`
 *  stays distinct from `about`. All of this applies to the real path and query only: a
 *  `#fragment` (kept for hash routers) is compared verbatim, so `#/a` and `#/a/index.html`
 *  stay two surfaces. An empty hash route (`#/`, `#!/`, with or without a query)
 *  equals no fragment. */
export function dedupIdentity(pathAndSearch: string): string {
  const h = pathAndSearch.indexOf('#');
  const hash = h === -1 ? '' : pathAndSearch.slice(h);
  const fragment = EMPTY_HASH_ROUTE.test(hash) ? '' : hash;
  const beforeHash = h === -1 ? pathAndSearch : pathAndSearch.slice(0, h);
  const q = beforeHash.indexOf('?');
  const path = q === -1 ? beforeHash : beforeHash.slice(0, q);
  const search = q === -1 ? '' : sortedSearch(beforeHash.slice(q));
  const withoutIndex = path.replace(/(^|\/)index\.html$/, '$1');
  let end = withoutIndex.length;
  while (end > 1 && withoutIndex.charCodeAt(end - 1) === 47) end--;
  return withoutIndex.slice(0, end) + search + fragment;
}

/** First wins bare, the next collider gets `-2`, `-3`, … — deterministic in discovery order. */
export function uniqueKeyFor(key: string, usedKeys: Set<string>): string {
  let k = key;
  for (let i = 2; usedKeys.has(k); i++) k = `${key}-${i}`;
  usedKeys.add(k);
  return k;
}

/** Dedupe by {@link dedupIdentity} (first-seen href wins) and disambiguate colliding keys so two
 *  genuinely different surfaces never overwrite the same `<key>@<width>.json.gz`. */
function collectUnique(links: Iterable<CrawlLink | null>, seen: Set<string>, usedKeys: Set<string>): CrawlLink[] {
  const out: CrawlLink[] = [];
  for (const link of links) {
    if (!link) continue;
    const id = dedupIdentity(link.url);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ key: uniqueKeyFor(link.key, usedKeys), url: link.url });
  }
  return out;
}

/** Turn a page's raw `<a href>` values into a deduped, keyed surface list, in nav order. */
export function selectCrawlLinks(hrefs: Iterable<string | null | undefined>, opts: SelectLinksOptions): CrawlLink[] {
  const base = new URL(opts.base);
  const keyFor = opts.key ?? defaultLinkKey;
  const self = opts.includeSelf ? [{ key: keyFor(base), url: navigablePath(base) }] : [];
  const links = Array.from(hrefs, (href) => (href ? toLink(href, base, keyFor, opts.match) : null));
  return collectUnique([...self, ...links], new Set(), new Set());
}

/** Turn URLs observed through the history API into surface links, deduped against the shared frontier. */
export function selectObservedNavs(hrefs: Iterable<string | null | undefined>, opts: ObservedNavOptions): CrawlLink[] {
  const base = new URL(opts.base);
  const keyFor = opts.key ?? defaultLinkKey;
  const links = Array.from(hrefs, (href) => (href ? toObservedLink(href, base, keyFor, opts.match) : null));
  return collectUnique(links, opts.seen, opts.usedKeys);
}

/** Set by `styleproof-ci` on a base capture that runs the pull request's changed capture spec
 *  (#1624). That spec's page list describes the head, so the base's own links are not held to it:
 *  a page the pull request adds is missing on the base, and one it removes is still linked there.
 *  The head capture keeps the full check: a capture into `head` never honours the variable, which a
 *  pull request's own Playwright config can set. Any other capture that honours it logs that it did. */
export const HEAD_SPEC_ON_BASE_ENV = 'STYLEPROOF_HEAD_SPEC_ON_BASE';

/**
 * Whether this crawl's links are not held to the spec's page list: only a base capture that runs the
 * head's spec. The head is always held to its own list, whatever its Playwright config sets (#1628).
 */
export const pageListRelaxed = (env: NodeJS.ProcessEnv): boolean =>
  env[HEAD_SPEC_ON_BASE_ENV] === '1' && env.STYLEMAP_DIR !== 'head';

/** Reconciliation of a rendered nav against a declared `expected` universe, strict in BOTH directions:
 *  `missing` = a nav regression, `unexpected` = a route with no owner, `staleExclusions` = a rotted opt-out. */
export type CrawlCoverageGaps = { missing: string[]; unexpected: string[]; staleExclusions: string[] };

export function crawlCoverageGaps(
  discoveredKeys: Iterable<string>,
  expected: Iterable<string>,
  exclude: Record<string, string> = {},
): CrawlCoverageGaps {
  const discovered = new Set(discoveredKeys);
  const expectedSet = new Set(expected);
  // Own keys only: `k in exclude` would read `constructor` / `toString` as reviewed opt-outs.
  const missing = [...expectedSet].filter((k) => !discovered.has(k) && !Object.hasOwn(exclude, k));
  const unexpected = [...discovered].filter((k) => !expectedSet.has(k) && !Object.hasOwn(exclude, k));
  const staleExclusions = Object.keys(exclude).filter((k) => !expectedSet.has(k) && !discovered.has(k));
  return { missing, unexpected, staleExclusions };
}

/** Render the crawl coverage failure, or `null` when the nav reconciles. `from` names the crawl root. */
export function crawlCoverageError(
  from: string,
  discoveredKeys: Iterable<string>,
  expected: Iterable<string>,
  exclude: Record<string, string> = {},
): string | null {
  const { missing, unexpected, staleExclusions } = crawlCoverageGaps(discoveredKeys, expected, exclude);
  const problems: [string[], string][] = [
    [
      missing,
      `nav regression — expected route(s) no longer linked from ${from}: ${missing.join(', ')}. ` +
        `Restore the link, or move the key to \`exclude\` with a reason.`,
    ],
    [
      unexpected,
      `new route(s) with no owner — link(s) rendered at ${from} but absent from \`expected\`: ` +
        `${unexpected.join(', ')}. Add each to \`expected\`, or to \`exclude\` with a reason.`,
    ],
    [
      staleExclusions,
      `stale \`exclude\` — key(s) in neither \`expected\` nor the rendered nav ` +
        `(renamed or removed?): ${staleExclusions.join(', ')}.`,
    ],
  ];
  const lines = problems.filter(([keys]) => keys.length).map(([, message]) => message);
  return lines.length ? `styleproof crawl coverage gap:\n${lines.join('\n')}` : null;
}
