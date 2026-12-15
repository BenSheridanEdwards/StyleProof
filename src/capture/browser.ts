// Functions serialized into the page (page.evaluate / CDP Runtime.evaluate).
// Each must stay self-contained: no module-scope helpers, imports, or closures.
import type { CapturedOverlay, ElementEntry, LiveRegionCandidate, Props } from './types.js';
import type { PseudoReferences } from '../pseudo-references.js';

/** In-page shape of the window after {@link injectPathOf} runs. */
type WithPathOf = { __spPathOf?: (el: Element) => string; __spCreatePathOf?: () => (el: Element) => string };

/** In-page shape of the window once {@link freezeMotion} has run. */
type WithFreeze = { __spFreeze?: CSSStyleSheet; __spAssertFrozen?: () => void };

// StyleProof's own styles go through CSSOM, which a page's style CSP does not govern;
// an inline <style> or style attribute is blocked without 'unsafe-inline' (#977).
export function installHoverSink(): void {
  let sink = document.querySelector<HTMLElement>('[data-styleproof-hover-sink]');
  if (!sink) {
    sink = document.createElement('div');
    sink.setAttribute('data-styleproof-hover-sink', '');
    document.body.appendChild(sink);
  }
  sink.style.cssText =
    'position:fixed;left:0;top:0;width:1px;height:1px;z-index:2147483647;pointer-events:auto;opacity:0';
}

/**
 * Adopt the motion-freeze sheet. One sheet per window, so a reused page never piles them up.
 * No `?? []` guard: every Playwright engine has constructed sheets (Firefox 101, WebKit 16.4).
 */
export function freezeMotion(css: string): void {
  const w = window as unknown as WithFreeze;
  const sheet = (w.__spFreeze ??= new CSSStyleSheet());
  sheet.replaceSync(css);
  const others = document.adoptedStyleSheets.filter((s) => s !== sheet);
  document.adoptedStyleSheets = [...others, sheet];
  w.__spAssertFrozen = (): void => {
    if (!document.adoptedStyleSheets.includes(sheet) || sheet.disabled) {
      throw new Error('styleproof: motion freeze was removed or disabled during capture');
    }
  };
  w.__spAssertFrozen();
}

export function unfreezeMotion(validate = false): void {
  const w = window as unknown as WithFreeze;
  if (validate) w.__spAssertFrozen!();
  const sheet = w.__spFreeze;
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
  delete w.__spAssertFrozen;
}

/** Define the structural-path helper on `window` once so every serialized function shares it. */
export function injectPathOf(generatedIdSources: string[]): void {
  const generatedIdPatterns = generatedIdSources.map((source) => new RegExp(source, 'i'));
  const createPathOf = (): ((el: Element) => string) => {
    const paths = new Map<Element, string>();
    const siblingIdentities = new Map<Element, Map<string, number>>();
    // The caller supplies the same rule table inventory uses; no module closure in the page.
    const stableId = (id: string | null): string | null => {
      const v = id?.trim();

      if (!v || v.length > 80 || generatedIdPatterns.some((pattern) => pattern.test(v))) return null;
      return id;
    };
    const identityCandidates = (element: Element): string[] => {
      const tag = element.tagName.toLowerCase();
      const attributes: Array<[string, string | null]> = [
        ['styleproof', element.getAttribute('data-styleproof-key')],
        ['id', stableId(element.getAttribute('id'))],
        ['testid', element.getAttribute('data-testid')],
        ['test', element.getAttribute('data-test')],
        // First `data-style` token only: later tokens carry dynamic state and must not churn the path.
        ['style', element.getAttribute('data-style')?.trim().split(/\s+/)[0] ?? null],
        ...(tag === 'a' ? ([['href', element.getAttribute('href')]] as Array<[string, string | null]>) : []),
        ...(['input', 'select', 'textarea'].includes(tag)
          ? ([['name', element.getAttribute('name')]] as Array<[string, string | null]>)
          : []),
      ];
      return attributes.flatMap(([name, value]) => (value ? [`${name}:${value}`] : []));
    };
    const privacySafeHash = (value: string): string => {
      let hash = 2166136261;
      for (let characterIndex = 0; characterIndex < value.length; characterIndex++) {
        hash = Math.imul(hash ^ value.charCodeAt(characterIndex), 16777619);
      }
      return (hash >>> 0).toString(36);
    };
    const stableSegment = (element: Element, parent: Element): string => {
      let counts = siblingIdentities.get(parent);

      if (!counts) {
        counts = new Map<string, number>();

        for (const sibling of Array.from(parent.children)) {
          for (const identity of identityCandidates(sibling)) counts.set(identity, (counts.get(identity) ?? 0) + 1);
        }

        siblingIdentities.set(parent, counts);
      }

      const candidate = identityCandidates(element).find((identity) => counts.get(identity) === 1);
      if (candidate) return `${element.tagName.toLowerCase()}:sp-key(${privacySafeHash(candidate)})`;
      return `${element.tagName.toLowerCase()}:nth-child(${Array.prototype.indexOf.call(parent.children, element) + 1})`;
    };

    return (el: Element): string => {
      if (el === document.documentElement) return 'html';

      if (el === document.body) return 'body';
      const parts: Array<{ element: Element; segment: string }> = [];
      let element: Element | null = el;

      while (element && element !== document.body && !paths.has(element)) {
        const parent: Element | null = element.parentElement;

        if (!parent) break;
        parts.push({ element, segment: stableSegment(element, parent) });
        element = parent;
      }

      let path = (element && paths.get(element)) ?? 'body';
      // Preserve the existing prefix even for detached elements.

      if (!parts.length && !paths.has(el)) path += ' > ';

      for (const part of parts.reverse()) {
        path += ' > ' + part.segment;
        paths.set(part.element, path);
      }

      return path;
    };
  };
  // Each synchronous reader owns its cache; standalone calls must see DOM mutations.
  // SAFETY: this initializer installs both helpers on the page window.

  const target = window as Window & WithPathOf;
  target.__spCreatePathOf = createPathOf;
  target.__spPathOf = (el) => createPathOf()(el);
}

export type CaptureArgs = {
  skipSel: string;
  frameworkSkipSel?: string;
  captureClassPresence?: boolean;
  routeAnnouncerSel?: string;
  motionOnly: boolean;
  captureText: boolean;
  captureComponent?: boolean;
  pseudoReferences: PseudoReferences;
};

export type PageCapture = {
  defaults: Record<string, Props>;
  elements: Record<string, ElementEntry>;
  shadowHosts: number;
  sameOriginFrames: number;
  frames: number;
  ignored: boolean;
  outsideBody: number;
  scrollX: number;
  scrollY: number;
  documentHeight: number;
};

// Pre-existing, grandfathered in the health baseline.
// fallow-ignore-next-line complexity
export function capturePage({
  skipSel,
  frameworkSkipSel,
  captureClassPresence = false,
  routeAnnouncerSel = '',
  motionOnly,
  captureText,
  captureComponent,
  pseudoReferences,
}: CaptureArgs): PageCapture {
  const assertFrozen = motionOnly ? (): void => {} : (window as unknown as Required<WithFreeze>).__spAssertFrozen;
  assertFrozen();
  // Keep the document origin in the same browser snapshot as every bounding box.
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const documentHeight = (document.scrollingElement ?? document.documentElement).scrollHeight;
  const MOTION = /^(transition|animation)/;
  const PSEUDOS = ['::before', '::after', '::marker', '::placeholder'];
  const inherited = new Set(pseudoReferences.inherited);
  const currentColor = new Set(pseudoReferences.currentColor);
  const BLOCK_CONTAINER = new Set(['block', 'inline-block', 'list-item', 'flow-root', 'table-cell', 'table-caption']);
  // SAFETY: injectPathOf installs both helpers before snapshot readers run.
  const pathWindow = window as Window & WithPathOf;
  const pathOf = pathWindow.__spCreatePathOf?.() ?? pathWindow.__spPathOf!;

  // Per-tag (and per-tag-per-pseudo) UA defaults from a stylesheet-free iframe prune the maps.
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:absolute;left:-9999px;width:100px;height:100px;border:0';
  document.body.appendChild(frame);
  const fdoc = frame.contentDocument as Document;
  // Null-prototype lookups: page-supplied tag names become keys, and `in`/`[]` on a
  // plain object inherits names like 'constructor'/'hasOwnProperty' — such an element
  // would return an inherited function instead of a probe (or poison __proto__ on write).
  const defaults: Record<string, Props> = Object.create(null);
  const probeCache: Record<string, Element> = Object.create(null);
  const probeFor = (tag: string, type?: string): Element => {
    // A space never occurs in a tag name, so the typed key cannot collide with a page tag.
    const key = type ? `${tag} ${type}` : tag;
    if (!(key in probeCache)) {
      const probe = fdoc.createElement(tag);
      if (type) probe.setAttribute('type', type);
      fdoc.body.appendChild(probe);
      probeCache[key] = probe;
    }
    return probeCache[key];
  };
  const readDefault = (tag: string, pseudo?: string): Props => {
    // ::file-selector-button exists only on a file input, so its UA defaults need one.
    const probe = pseudo === '::file-selector-button' ? probeFor(tag, 'file') : probeFor(tag);
    const cs = fdoc.defaultView!.getComputedStyle(probe, pseudo ?? null);
    const o: Props = {};
    for (let i = 0; i < cs.length; i++) o[cs.item(i)] = cs.getPropertyValue(cs.item(i));
    return o;
  };
  const defaultFor = (tag: string, pseudo?: string): Props => {
    const key = pseudo ? `${tag}${pseudo}` : tag;
    if (!(key in defaults)) defaults[key] = readDefault(tag, pseudo);
    return defaults[key];
  };
  // Prune each property against exactly one reference that diff can reconstruct: the
  // host for inherited properties, the pseudo's colour for currentcolor, or its UA default.
  // A default joins the map only once an entry uses it (#979).
  const unusedDefaults: Record<string, Props> = Object.create(null);
  const overridesOf = (el: Element, tag: string, pseudo: string, origin: CSSStyleDeclaration): Props => {
    const key = `${tag}${pseudo}`;
    const def = defaults[key] ?? (unusedDefaults[key] ??= readDefault(tag, pseudo));
    const cs = getComputedStyle(el, pseudo);
    const color = cs.getPropertyValue('color');
    const own = snap(cs, (p) => (inherited.has(p) ? origin.getPropertyValue(p) : currentColor.has(p) ? color : def[p]));
    if (Object.keys(own).length) defaults[key] = def;
    return own;
  };
  const matchesSafely = (el: Element, selector: string): boolean => {
    try {
      return el.matches(selector);
    } catch {
      return false; // a browser without this pseudo-class has no such box
    }
  };
  // A ::first-letter/::first-line read costs a full style read per block box, so it runs only
  // when some stylesheet could hold such a rule. An unreadable sheet counts as one.
  const sheetMayStyleFirstBoxes = (sheet: CSSStyleSheet | null): boolean => {
    if (!sheet) return false;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      return true;
    }
    return Array.from(rules).some((rule) =>
      rule instanceof CSSImportRule ? sheetMayStyleFirstBoxes(rule.styleSheet) : /:first-l/i.test(rule.cssText),
    );
  };
  const adopted = (document as Document & { adoptedStyleSheets?: CSSStyleSheet[] }).adoptedStyleSheets ?? [];
  const readFirstBoxes = [...Array.from(document.styleSheets), ...adopted].some(sheetMayStyleFirstBoxes);
  const keyframes: [string, string][] = [];
  const collectKeyframes = (sheet: CSSStyleSheet | null): void => {
    if (!sheet) return;
    const visit = (rules: CSSRuleList): void => {
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSKeyframesRule) keyframes.push([rule.name, rule.cssText]);
        else if (rule instanceof CSSImportRule) collectKeyframes(rule.styleSheet);
        else if ('cssRules' in rule) visit((rule as CSSGroupingRule).cssRules);
      }
    };
    try {
      visit(sheet.cssRules);
    } catch {
      // Cross-origin sheets, including imports, expose no body; shadow-root sheets are out of scope.
    }
  };
  for (const sheet of [...Array.from(document.styleSheets), ...adopted]) collectKeyframes(sheet);
  const generates = (el: Element, pseudo: string, display: string): boolean => {
    if (pseudo === '::backdrop') return matchesSafely(el, ':modal') || matchesSafely(el, ':popover-open');
    if (pseudo === '::file-selector-button') return el instanceof HTMLInputElement && el.type === 'file';
    return readFirstBoxes && display.split(' ').some((keyword) => BLOCK_CONTAINER.has(keyword)); // ::first-letter, ::first-line
  };

  const snap = (
    cs: CSSStyleDeclaration,
    reference: Props | null | ((property: string) => string | undefined),
  ): Props => {
    const o: Props = {};
    for (let i = 0; i < cs.length; i++) {
      const p = cs.item(i);
      if (motionOnly !== MOTION.test(p)) continue;
      const v = cs.getPropertyValue(p);
      const baseline = typeof reference === 'function' ? reference(p) : reference?.[p];
      if (baseline !== v) o[p] = v;
    }
    return o;
  };

  // React keeps the fiber on each DOM node under a hashed key; walk up to the nearest component fiber.
  type Fiber = { type: unknown; return: Fiber | null; memoizedProps?: Record<string, unknown> };
  const nameOfType = (t: unknown): string => {
    if (typeof t === 'function') {
      const f = t as { displayName?: string; name?: string };
      return f.displayName || f.name || '';
    }
    if (t && typeof t === 'object') {
      const w = t as {
        displayName?: string;
        render?: { displayName?: string; name?: string };
        type?: { displayName?: string; name?: string };
      };
      const inner = w.render || w.type;
      return w.displayName || inner?.displayName || inner?.name || '';
    }
    return '';
  };
  const sanitizeProps = (mp: Record<string, unknown>): Record<string, string> => {
    const props: Record<string, string> = {};
    for (const k of Object.keys(mp)) {
      if (k === 'children' || k === 'className' || k === 'style') continue;
      const ty = typeof mp[k];
      if (ty === 'string' || ty === 'number' || ty === 'boolean') props[k] = String(mp[k]).slice(0, 80);
    }
    return props;
  };
  const reactComponent = (el: Element): ElementEntry['component'] => {
    const fiberKey = Object.keys(el).find(
      (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'),
    );
    if (!fiberKey) return undefined;
    let fiber = (el as unknown as Record<string, Fiber | undefined>)[fiberKey] ?? null;
    for (let hops = 0; fiber && hops < 30; fiber = fiber.return, hops++) {
      const name = nameOfType(fiber.type);
      if (!name || name === 'Symbol(react.fragment)') continue;
      const out: { name: string; props?: Record<string, string> } = { name };
      const mp = fiber.memoizedProps;
      if (mp && typeof mp === 'object') {
        const props = sanitizeProps(mp);
        if (Object.keys(props).length) out.props = props;
      }
      return out;
    }
    return undefined;
  };
  const elements: Record<string, ElementEntry> = {};
  const all = [document.documentElement, document.body, ...document.querySelectorAll('body *')];
  let shadowHosts = 0;
  let sameOriginFrames = 0;
  let ignored = false;
  for (const el of all) {
    if (el === frame) continue;
    if (skipSel && el.matches(skipSel)) {
      if (captureClassPresence && (!frameworkSkipSel || !el.matches(frameworkSkipSel))) ignored = true;
      continue;
    }
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'link' || tag === 'noscript') continue;
    if (!motionOnly && (el as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot) shadowHosts++;
    if (!motionOnly && ['iframe', 'frame', 'object', 'embed'].includes(tag)) {
      try {
        if ((el as HTMLIFrameElement).contentDocument) sameOriginFrames++;
      } catch {
        // cross-origin: genuinely untraversable, not counted
      }
    }
    const usedStyle = getComputedStyle(el);
    const entry: ElementEntry = {
      tag,
      cls: el.getAttribute('class') || '',
      style: snap(usedStyle, defaultFor(tag)),
    };
    if (el.tagName.toLowerCase() === 'img' && 'currentSrc' in el) {
      const source = String(el.currentSrc);
      const u = source ? new URL(source) : null;
      entry.style['currentSrc'] =
        u?.protocol === 'blob:' ? 'blob:' : u && u.origin === location.origin ? `${u.pathname}${u.search}` : source;
    }
    const animationNames = (usedStyle.animationName ?? 'none').split(',').map((name) => name.trim());
    if (animationNames.some((name) => name !== 'none')) {
      entry.style['animation-keyframes'] = keyframes
        .filter(([name]) => animationNames.includes(name))
        .map(([, body]) => body)
        .join('\n');
    }
    if (!motionOnly) {
      const typedComputedStyle = el.computedStyleMap?.();
      if (typedComputedStyle) {
        const computedValueStyle: Props = {};
        for (let propertyIndex = 0; propertyIndex < usedStyle.length; propertyIndex++) {
          const propertyName = usedStyle.item(propertyIndex);
          const usedValue = usedStyle.getPropertyValue(propertyName);
          const computedValue = typedComputedStyle.get(propertyName)?.toString();
          if (computedValue && computedValue !== usedValue) computedValueStyle[propertyName] = computedValue;
        }
        if (Object.keys(computedValueStyle).length > 0) entry.computedValueStyle = computedValueStyle;
      }
      // Document-space box so report crops locate the element regardless of scroll position.
      const r = el.getBoundingClientRect();
      entry.rect = [Math.round(r.x + scrollX), Math.round(r.y + scrollY), Math.round(r.width), Math.round(r.height)];
      // Own text only (direct text nodes), so a parent and child never both report the same string.
      let ownText = '';
      for (const node of Array.prototype.slice.call(el.childNodes)) {
        if (node.nodeType === 3 /* TEXT_NODE */) ownText += node.textContent ?? '';
      }
      ownText = ownText.replace(/\s+/g, ' ').trim();
      entry.ownTextLength = ownText.length;
      if (captureText && ownText) entry.text = ownText;
      if (captureComponent) {
        try {
          const comp = reactComponent(el);
          if (comp) entry.component = comp;
        } catch {
          // non-React node or inaccessible fiber — component stays absent
        }
      }
    }
    for (const ps of PSEUDOS) {
      if (ps === '::marker' && !usedStyle.display.split(' ').includes('list-item')) continue;
      if (ps === '::placeholder' && !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) continue;
      const cs = getComputedStyle(el, ps);
      if ((ps === '::before' || ps === '::after') && cs.getPropertyValue('content') === 'none') continue;
      const props = snap(cs, defaultFor(tag, ps));
      if (Object.keys(props).length) (entry.pseudo ??= {})[ps] = props;
    }
    for (const ps of pseudoReferences.generated) {
      if (!generates(el, ps, usedStyle.display)) continue;
      const props = overridesOf(el, tag, ps, usedStyle);
      if (Object.keys(props).length) (entry.pseudo ??= {})[ps] = props;
    }
    elements[pathOf(el)] = entry;
  }
  frame.remove();
  assertFrozen();
  const frames = captureClassPresence ? document.querySelectorAll('iframe, frame, object, embed').length : 0;
  const omitted = new Set<Element>();
  if (captureClassPresence) {
    for (const el of document.querySelectorAll('html > :not(head):not(body)')) omitted.add(el);
    for (const el of document.querySelectorAll('head, head *')) {
      const author =
        el !== document.head &&
        !el.matches('meta, link, script, style, title, base, noscript, template') &&
        (!frameworkSkipSel || !el.matches(frameworkSkipSel));
      if (author || getComputedStyle(el).display !== 'none') omitted.add(el);
    }
    // Framework ownership covers the announcer host and shadow tree, not author light DOM.
    if (routeAnnouncerSel) for (const el of document.querySelectorAll(`:is(${routeAnnouncerSel}) *`)) omitted.add(el);
  }
  const outsideBody = omitted.size;
  return {
    defaults,
    elements,
    shadowHosts,
    sameOriginFrames,
    frames,
    ignored,
    outsideBody,
    scrollX,
    scrollY,
    documentHeight,
  };
}

/** Poll using the capture function installed in this settle's non-enumerable window store. */
export function capturePageChanges({ key, args }: { key: string; args: CaptureArgs }): string[] | null {
  type SnapshotEntry = { entry: ElementEntry; full: string };
  const store = (
    window as unknown as Record<
      string,
      { capture: typeof capturePage; entries?: Map<string, SnapshotEntry>; last?: PageCapture } | undefined
    >
  )[key];
  if (!store) return null;
  store.last = store.capture(args);

  const current = new Map<string, SnapshotEntry>();

  for (const [path, entry] of Object.entries(store.last.elements)) {
    // Playwright preserves numeric specials; stringify normalizes -0 and non-finite
    // numbers identically here and after transfer, and omits undefined object fields.
    current.set(path, { entry, full: JSON.stringify(entry) });
  }
  const previous = store.entries;
  store.entries = current;
  if (!previous) return [];
  const changed = [...new Set([...previous.keys(), ...current.keys()])].filter(
    (path) => previous.get(path)?.full !== current.get(path)?.full,
  );
  // The box and resolved longhands that follow it when a descendant grows or shrinks.
  const FOLLOWED_GEOMETRY = new Set(
    'width height inline-size block-size perspective-origin transform-origin'.split(' '),
  );
  const withoutGeometry = (entry: ElementEntry): string => {
    const style = Object.entries(entry.style).filter(([prop]) => !FOLLOWED_GEOMETRY.has(prop));
    return JSON.stringify({ ...entry, rect: undefined, style });
  };
  // Resizing ancestors must not exclude static siblings. Test against every changed
  // path before pruning; html is an ancestor even though body paths omit its prefix.
  return changed.filter((path) => {
    const before = previous.get(path);
    const after = current.get(path);
    return !(
      before &&
      after &&
      withoutGeometry(before.entry) === withoutGeometry(after.entry) &&
      changed.some((other) => other !== path && (path === 'html' || other.startsWith(`${path} > `)))
    );
  });
}

export type SkipArgs = { skipSel: string };

export function detectLiveCandidates({ skipSel }: SkipArgs): LiveRegionCandidate[] {
  // SAFETY: injectPathOf installs both helpers before snapshot readers run.
  const pathWindow = window as Window & WithPathOf;
  const pathOf = pathWindow.__spCreatePathOf?.() ?? pathWindow.__spPathOf!;
  const reasonsFor = (role: string, ariaLive: string, ariaBusy: string): string[] => {
    const reasons: string[] = [];
    if (ariaLive && ariaLive !== 'off') reasons.push(`aria-live=${ariaLive}`);
    if (['alert', 'log', 'marquee', 'status', 'timer'].includes(role)) reasons.push(`role=${role}`);
    if (ariaBusy === 'true') reasons.push('aria-busy=true');
    return reasons;
  };
  return [document.documentElement, document.body, ...document.querySelectorAll('body *')]
    .filter((el) => !skipSel || !el.matches(skipSel))
    .flatMap((el): LiveRegionCandidate[] => {
      const role = (el.getAttribute('role') ?? '').trim().toLowerCase();
      const ariaLive = (el.getAttribute('aria-live') ?? '').trim().toLowerCase();
      const ariaBusy = (el.getAttribute('aria-busy') ?? '').trim().toLowerCase();
      const reasons = reasonsFor(role, ariaLive, ariaBusy);
      return reasons.length
        ? [
            {
              path: pathOf(el),
              tag: el.tagName.toLowerCase(),
              cls: el.getAttribute('class') || '',
              reason: reasons.join(', '),
              ...(role ? { role } : {}),
              ...(ariaLive ? { ariaLive } : {}),
              ...(ariaBusy ? { ariaBusy } : {}),
            },
          ]
        : [];
    });
}

export function detectOverlayCandidates({
  skipSel,
  captureText = true,
}: SkipArgs & { captureText?: boolean }): CapturedOverlay[] {
  // SAFETY: injectPathOf installs both helpers before snapshot readers run.
  const pathWindow = window as Window & WithPathOf;
  const pathOf = pathWindow.__spCreatePathOf?.() ?? pathWindow.__spPathOf!;
  const visible = (el: Element): boolean => {
    if ((el as HTMLElement).hidden || el.getAttribute('aria-hidden') === 'true') return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const textOf = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const toastish = (el: Element): boolean => {
    const haystack = [
      el.id,
      el.getAttribute('class'),
      el.getAttribute('data-testid'),
      el.getAttribute('data-hot-toast'),
      el.getAttribute('data-sonner-toast'),
      el.getAttribute('data-toast'),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return /\b(toast|hot-toast|sonner)\b/.test(haystack);
  };
  const reasonsFor = (el: Element, role: string, ariaModal: string): string[] => {
    const reasons: string[] = [];
    if (el instanceof HTMLDialogElement && el.open) reasons.push('dialog[open]');
    if (el.hasAttribute('popover')) reasons.push('popover');
    if (['dialog', 'alertdialog', 'menu', 'listbox', 'tooltip'].includes(role)) reasons.push(`role=${role}`);
    if (ariaModal === 'true') reasons.push('aria-modal=true');
    if (toastish(el)) reasons.push('toast');
    if (el.hasAttribute('data-hot-toast')) reasons.push('data-hot-toast');
    if (el.hasAttribute('data-sonner-toast')) reasons.push('data-sonner-toast');
    if ((role === 'status' || role === 'alert') && toastish(el)) reasons.push(`role=${role}`);
    return [...new Set(reasons)];
  };

  return [document.documentElement, document.body, ...document.querySelectorAll('body *')]
    .filter((el) => (!skipSel || !el.matches(skipSel)) && visible(el))
    .flatMap((el): CapturedOverlay[] => {
      const role = (el.getAttribute('role') ?? '').trim().toLowerCase();
      const ariaModal = (el.getAttribute('aria-modal') ?? '').trim().toLowerCase();
      const ariaLive = (el.getAttribute('aria-live') ?? '').trim().toLowerCase();
      const reasons = reasonsFor(el, role, ariaModal);
      if (!reasons.length) return [];
      const text = captureText ? textOf(el) : undefined;
      return [
        {
          path: pathOf(el),
          tag: el.tagName.toLowerCase(),
          cls: el.getAttribute('class') || '',
          reason: reasons.join(', '),
          ...(role ? { role } : {}),
          ...(ariaModal ? { ariaModal } : {}),
          ...(ariaLive ? { ariaLive } : {}),
          ...(text ? { text } : {}),
        },
      ];
    });
}

/** Which elements one forced-state read compares: see {@link analyzeForcedStateScope}. */
export type ForcedStateReadScope = 'subtree' | 'parent' | 'document';

export type StateScopeArgs = {
  selector: string;
  skipSel: string;
  skipPaths: string[];
  maxElements: number;
  baselineKey: string;
  saveBaseline: boolean;
  /** Charge the usual target-first budget without reading or replacing styles. */
  countOnly?: boolean;
  /** Elements beyond the target's own subtree to read (default `'document'`). */
  scope?: ForcedStateReadScope;
};

export type ForcedStateScopeAnalysis = {
  scope: ForcedStateReadScope;
  reason: string;
  legacy?: { scope: ForcedStateReadScope; reason: string };
};

/**
 * Derive the smallest sound forced-state read scope from the page's own state selectors.
 * A forced pseudo-class on control X can only restyle elements a selector reaches FROM X:
 * descendant/child combinators reach X's subtree (inheritance stays there too), sibling
 * combinators reach X's following siblings (inside X's parent subtree), and `:has()`,
 * `:focus-within`, shadow selectors, `:nth-*(… of S)` and `@scope` preludes can reach
 * ancestors or anything, so they (and any unreadable stylesheet) fall back to the document.
 * The UA stylesheet's state rules only restyle the control itself. Serialized into the page.
 */
// fallow-ignore-next-line complexity
export function analyzeForcedStateScope(includeFormStates = true): ForcedStateScopeAnalysis {
  const state = includeFormStates
    ? /:(?:hover|focus|focus-visible|active|checked|disabled|placeholder-shown)(?![\w-])/i
    : /:(?:hover|focus|focus-visible|active)(?![\w-])/i;

  const legacyState = /:(?:hover|focus|focus-visible|active)(?![\w-])/i;
  const focusWithin = /:focus-within(?![\w-])/i;
  const rank: Record<ForcedStateReadScope, number> = { subtree: 0, parent: 1, document: 2 };
  const result: ForcedStateScopeAnalysis = {
    scope: 'subtree',
    reason: 'every state selector restyles only the control and its descendants',
  };

  const legacyResult = { ...result };

  const widen = (scope: ForcedStateReadScope, reason: string, legacy = true): void => {
    if (rank[scope] > rank[result.scope]) Object.assign(result, { scope, reason });

    if (legacy && rank[scope] > rank[legacyResult.scope]) Object.assign(legacyResult, { scope, reason });
  };
  // Escapes, strings and attribute selectors can spell `~`, `+` or `:hover` without being syntax.
  const syntax = (selector: string): string =>
    selector
      .replace(/\\[0-9a-fA-F]{1,6}\s?/g, '_')
      .replace(/\\[\s\S]/g, '_')
      .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')
      .replace(/\[[^\]]*\]/g, '[]');
  const classify = (selector: string): void => {
    const text = syntax(selector);
    if (focusWithin.test(text)) return widen('document', `\`${selector}\` uses :focus-within`);
    if (!state.test(text)) return;
    const legacy = legacyState.test(text);

    if (/:has\(/i.test(text)) return widen('document', `\`${selector}\` uses :has()`, legacy);

    if (/:host|::slotted|::part/i.test(text))
      return widen('document', `\`${selector}\` crosses a shadow boundary`, legacy);

    if (/:nth-[\w-]*\([^)]*:/i.test(text))
      return widen('document', `\`${selector}\` uses an :nth-*(… of S) list`, legacy);
    if (/[~+]/.test(text.replace(/:nth-[\w-]*\([^)]*\)/gi, ':nth()')))
      widen('parent', `\`${selector}\` restyles following siblings`, legacy);
  };

  const classifyPrelude = (prelude: string): void => {
    if (state.test(prelude) || focusWithin.test(prelude))
      widen(
        'document',
        `\`${prelude.trim()}\` names a state outside a style rule`,
        legacyState.test(prelude) || focusWithin.test(prelude),
      );
  };
  const visitRules = (rules: CSSRuleList | undefined, context: string): void => {
    for (const rule of Array.from(rules ?? [])) {
      if (legacyResult.scope === 'document') return;
      if (rule instanceof CSSImportRule) {
        visitSheet(rule.styleSheet);
      } else if (rule instanceof CSSStyleRule) {
        // Nested rules are analysed with their parents' selectors in front (conservative for `&`).
        const selector = context ? `${context} ${rule.selectorText}` : rule.selectorText;
        classify(selector);
        visitRules((rule as CSSStyleRule & { cssRules?: CSSRuleList }).cssRules, selector);
      } else {
        const prelude = syntax(rule.cssText.slice(0, Math.max(0, rule.cssText.indexOf('{'))));
        classifyPrelude(prelude);
        visitRules((rule as CSSRule & { cssRules?: CSSRuleList }).cssRules, context);
      }
    }
  };
  const visitSheet = (sheet: CSSStyleSheet | null): void => {
    if (!sheet || legacyResult.scope === 'document') return;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      widen('document', `stylesheet ${sheet.href ?? '(inline)'} is unreadable`);
      return;
    }
    visitRules(rules, '');
  };
  const adopted = (document as Document & { adoptedStyleSheets?: CSSStyleSheet[] }).adoptedStyleSheets ?? [];
  for (const sheet of [...Array.from(document.styleSheets), ...adopted]) visitSheet(sheet);

  return includeFormStates ? { ...result, legacy: legacyResult } : result;
}
export type StateScopeResult = {
  delta: Record<string, Props>;
  truncated: boolean;
  scanned: number;
  /** Forced Typed OM horizontal margins per changed target; absent when Typed OM was unavailable for the read. */
  typedMargins?: Record<string, Props>;
};

/**
 * Read a target-first, bounded scope (the document by default, else the target's or its
 * parent's subtree); baselines stay in-page so each forced read returns only its delta
 * over CDP. Serialized via Runtime.evaluate.
 */
// fallow-ignore-next-line complexity
export function snapSubtree(
  {
    selector,
    skipSel,
    skipPaths,
    maxElements,
    baselineKey,
    saveBaseline,
    countOnly = false,
    scope = 'document',
  }: StateScopeArgs,
  root?: Element | null,
) {
  const assertFrozen = (window as unknown as WithFreeze).__spAssertFrozen;
  assertFrozen?.();
  const target = root === undefined ? document.querySelector(selector) : root;
  // SAFETY: injectPathOf installs both helpers before snapshot readers run.
  const pathWindow = window as Window & WithPathOf;
  const pathOf = pathWindow.__spCreatePathOf?.() ?? pathWindow.__spPathOf!;
  const stateWindow = window as unknown as Record<string, Record<string, Record<string, string>> | undefined>;

  if (!target || target.isConnected === false) return { delta: {}, truncated: true, scanned: 0 };

  const seen = new Set<Element>();
  const elements: Array<{ element: Element; path: string }> = [];
  const targetFirst = [target, ...target.querySelectorAll('*')];
  const parent = target.parentElement;
  const wider =
    scope === 'document'
      ? [document.documentElement, document.body, ...document.querySelectorAll('body *')]
      : scope === 'parent' && parent
        ? [parent, ...parent.querySelectorAll('*')]
        : [];
  let truncated = false;
  for (const element of [...targetFirst, ...wider]) {
    if (seen.has(element)) continue;
    seen.add(element);
    const elementPath = pathOf(element);
    if (
      (skipSel && element.matches(skipSel)) ||
      skipPaths.some((root) => elementPath === root || elementPath.startsWith(root + ' > '))
    )
      continue;
    if (elements.length >= maxElements) {
      truncated = true;
      break;
    }
    elements.push({ element, path: elementPath });
  }
  if (countOnly) {
    assertFrozen?.();
    return { delta: {}, truncated, scanned: elements.length };
  }

  const baseline = stateWindow[baselineKey];
  const result: Record<string, Record<string, string>> = {};
  // Typed OM computed horizontal margins prove an `auto` margin whose used px only echoes a
  // state's width change (#917). One unsupported element drops the proof for the whole read.
  const typedKey = `${baselineKey}-typed-margins`;
  const restingTyped = stateWindow[typedKey];
  const marginProperties = ['margin-left', 'margin-right', 'margin-inline-start', 'margin-inline-end'];
  let typedMargins: Record<string, Record<string, string>> | undefined = saveBaseline || restingTyped ? {} : undefined;
  const recordTypedMargins = (element: Element, elementPath: string): void => {
    if (!typedMargins) return;
    let forced: Record<string, string>;
    try {
      const typed = element.computedStyleMap?.();
      if (!typed) throw new Error('no Typed OM');
      forced = Object.fromEntries(
        marginProperties.map((property) => [property, typed.get(property)?.toString() ?? '']),
      );
    } catch {
      // A missing map or a property the browser's StylePropertyMap rejects drops the proof.
      typedMargins = undefined;
      return;
    }
    const resting = restingTyped?.[elementPath];
    const changed = !resting || marginProperties.some((property) => resting[property] !== forced[property]);
    if (saveBaseline || result[elementPath] || changed) typedMargins[elementPath] = forced;
  };
  for (const { element, path: elementPath } of elements) {
    const field = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
    const usedStyle = getComputedStyle(element);
    const listItem = usedStyle.display.split(' ').includes('list-item');
    for (const pseudo of [null, '::before', '::after', field ? '::placeholder' : '::marker']) {
      const key = elementPath + (pseudo || '');
      // Fields read ::placeholder, other elements ::marker, which exists only on a list item
      // (#979); a ::before/::after exists only with content.
      const style = pseudo === '::marker' && !listItem ? null : pseudo ? getComputedStyle(element, pseudo) : usedStyle;
      const absent =
        !style || ((pseudo === '::before' || pseudo === '::after') && style.getPropertyValue('content') === 'none');
      if (absent) {
        if (!saveBaseline && baseline?.[key]) {
          result[key] = Object.fromEntries(Object.keys(baseline[key]).map((property) => [property, '(gone)']));
        }
        continue;
      }
      const resting = baseline?.[key] ?? {};
      const properties: Record<string, string> = {};
      const present = new Set<string>();
      for (let index = 0; index < style.length; index++) {
        const property = style.item(index);
        if (/^(transition|animation)/.test(property)) continue;
        const value = style.getPropertyValue(property);
        present.add(property);
        if (saveBaseline || resting[property] !== value) properties[property] = value;
      }
      if (!saveBaseline) {
        for (const property of Object.keys(resting)) {
          if (!present.has(property)) properties[property] = '(gone)';
        }
      }
      if (saveBaseline || Object.keys(properties).length) result[key] = properties;
    }
    recordTypedMargins(element, elementPath);
  }

  assertFrozen?.();
  if (saveBaseline) {
    stateWindow[baselineKey] = result;
    stateWindow[typedKey] = typedMargins;
    return { delta: {}, truncated, scanned: elements.length };
  }
  if (!baseline) return { delta: {}, truncated: true, scanned: elements.length };
  return { delta: result, truncated, scanned: elements.length, ...(typedMargins ? { typedMargins } : {}) };
}

/** Plan and save/check a shared scope baseline. Serialized with its snapshot reader over CDP. */
export function snapSessionBaseline(
  args: StateScopeArgs,
  maxElements: number,
  check: boolean,
  snap: (typeof snapSubtree & { restingTargets?: Array<Element | null> }) | undefined,
  formSweep = false,
): boolean | number[] {
  if (!snap) return false;

  const stateWindow = window as unknown as Record<string, unknown>;
  const typedKey = `${args.baselineKey}-typed-margins`;
  const previousBaseline = JSON.stringify([stateWindow[args.baselineKey], stateWindow[typedKey]]);

  const sharedCountsFit = (counts: number[], targetCount: number): boolean => {
    const bounded = counts.every((count) => count > 0 && count <= maxElements);
    if (check) return bounded;
    const total = counts.reduce((sum, count) => sum + count, 0);
    return (formSweep || targetCount > 2) && bounded && total * (formSweep ? 3 : 4) <= args.maxElements;
  };

  // Once any scope lacks Typed OM, later scopes cannot restore proof for the whole baseline.
  const mergeTypedBaseline = (
    current: Record<string, Props> | undefined,
    incoming: unknown,
  ): Record<string, Props> | undefined => (current && incoming ? Object.assign(current, incoming) : undefined);

  // Keep the subtree planner local: this function is serialized over CDP.
  const subtreeBaseline = (): number[] | false => {
    const selectors = args.selector.split(',');
    // Keep references on the session reader: losing a mark alone is not resting drift.
    const targets = check ? snap.restingTargets : selectors.map((selector) => document.querySelector(selector));

    if (!targets) return false;

    const counts = selectors.map(
      (selector, index) =>
        snap({ ...args, selector, maxElements: maxElements + 1, countOnly: true }, targets[index]).scanned,
    );

    if (!sharedCountsFit(counts, selectors.length)) return false;

    const baseline = {};
    let typed: Record<string, Props> | undefined = {};

    if (!check) snap.restingTargets = targets;

    for (const [index, selector] of selectors.entries()) {
      const target = targets[index];

      // Move the per-target baseline's liveness/style flush into the session save.
      if (!check && target) getComputedStyle(target).getPropertyValue('display');
      snap({ ...args, selector, maxElements }, target);

      // Mixed Typed OM retains the per-scope availability rule.
      if (!formSweep && !stateWindow[typedKey]) return false;

      Object.assign(baseline, stateWindow[args.baselineKey]);
      typed = mergeTypedBaseline(typed, stateWindow[typedKey]);
    }

    stateWindow[args.baselineKey] = baseline;
    stateWindow[typedKey] = typed;

    return !check || previousBaseline === JSON.stringify([baseline, typed]) ? counts : false;
  };

  if (args.scope === 'subtree' || (formSweep && args.scope === 'parent')) return subtreeBaseline();

  if (!check) {
    const documentCount = snap({ ...args, countOnly: true });
    // Every document baseline has the same count. Never replace a limited prefix;
    // saving work after the shared save + end check requires a third baseline.
    // Two complete targets consume eight reads (baseline + three forced states).
    if (
      documentCount.truncated ||
      documentCount.scanned === 0 ||
      documentCount.scanned > maxElements ||
      (!formSweep && (args.selector.split(',').length <= 2 || args.maxElements <= documentCount.scanned * 8))
    )
      return false;
  }
  const read = snap(args);
  return (
    !read.truncated &&
    (formSweep || !!stateWindow[typedKey]) &&
    (!check || previousBaseline === JSON.stringify([stateWindow[args.baselineKey], stateWindow[typedKey]]))
  );
}

export function clearStateBaseline(baselineKey: string): void {
  delete (window as unknown as Record<string, unknown>)[baselineKey];
  delete (window as unknown as Record<string, unknown>)[`${baselineKey}-typed-margins`];
}

export type MarkArgs = { selector: string; skipSel: string; attr: string };
export type MarkedInteractive = {
  id: string;
  path: string;
  pointerFocus?: 'read' | 'no-focus-rules';
  formStateLayers?: Array<'checked' | 'disabled' | 'placeholder-shown'>;
};

/**
 * Mark interactive elements once so CDP and page.evaluate address the same node
 * (positional nodeId ↔ querySelectorAll alignment is flaky on hydrated apps).
 * `path` is empty when {@link injectPathOf} has not run (screenshot-only callers).
 */
export function markInteractiveElements({ selector, skipSel, attr }: MarkArgs): MarkedInteractive[] {
  // SAFETY: screenshot-only callers may omit the injected helpers.
  const pathWindow = window as Window & WithPathOf;
  const pathOf = pathWindow.__spCreatePathOf?.() ?? pathWindow.__spPathOf ?? ((): string => '');
  let i = 0;
  // SAFETY: freezeMotion owns this optional sheet. It contains no focus rules.
  const freeze = (window as Window & WithFreeze).__spFreeze;
  // Only skip proven plain sheets with no pointer focus selectors. Imports, nesting,
  // escapes and unreadable rules must still go through the browser probe.
  const mayStyleFocus = [...document.styleSheets, ...document.adoptedStyleSheets].some((sheet) => {
    if (sheet === freeze) return false;
    try {
      for (const rule of sheet.cssRules) {
        if (
          !(rule instanceof CSSStyleRule) ||
          rule.cssRules?.length ||
          /:focus(?!-visible\b)|\\/i.test(rule.selectorText)
        )
          return true;
      }
      return false;
    } catch {
      return true;
    }
  });
  return [...document.querySelectorAll(selector)].flatMap((el) => {
    if (el.matches('input[type="hidden"]') || (skipSel && el.matches(skipSel))) return [];
    const id = `sp-${i++}`;
    el.setAttribute(attr, id);
    const formStateLayers: NonNullable<MarkedInteractive['formStateLayers']> = [];

    if (el.matches('input[type="checkbox"], input[type="radio"]') && !el.matches(':checked'))
      formStateLayers.push('checked');

    if (el.matches('button, input, select, textarea') && !el.matches(':disabled')) formStateLayers.push('disabled');
    const supportsPlaceholder =
      el.matches('textarea') ||
      (el.matches('input') &&
        // SAFETY: the input guard makes type the browser-normalized input type, including invalid values as text.
        ['text', 'search', 'url', 'tel', 'email', 'password', 'number'].includes((el as HTMLInputElement).type));
    // SAFETY: supportsPlaceholder restricts value access to placeholder-supporting controls.
    if (
      supportsPlaceholder &&
      el.getAttribute('placeholder') &&
      (el as HTMLInputElement | HTMLTextAreaElement).value.length > 0 &&
      !el.matches(':placeholder-shown')
    )
      formStateLayers.push('placeholder-shown');

    const pointerFocus =
      el.matches(
        'button, a[href], summary, input:is([type=button],[type=submit],[type=reset],[type=checkbox],[type=radio]), [role=button][tabindex]',
      ) &&
      // ARIA communicates availability but does not prevent browser focus.
      !el.matches(':disabled, :focus') &&
      !el.closest('[inert]');
    const marked: MarkedInteractive = { id, path: pathOf(el), formStateLayers };
    if (pointerFocus) marked.pointerFocus = mayStyleFocus ? 'read' : 'no-focus-rules';
    return [marked];
  });
}

export function clearInteractiveMarks(attr: string): void {
  for (const el of document.querySelectorAll(`[${attr}]`)) el.removeAttribute(attr);
}

/** Colour-valued `:root` custom properties, normalised via a probe to the browser's `rgb(...)` form. */
export function capturePageTokens(): Record<string, string> {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;left:-9999px';
  document.body.appendChild(probe);
  const tokens: Record<string, string> = {};
  for (let i = 0; i < cs.length; i++) {
    const name = cs.item(i);
    if (!name.startsWith('--')) continue;
    const raw = cs.getPropertyValue(name).trim();
    if (!raw) continue;
    probe.style.color = '';
    probe.style.color = raw; // invalid (non-colour) values leave it empty
    if (!probe.style.color) continue;
    tokens[name] = getComputedStyle(probe).color;
  }
  probe.remove();
  return tokens;
}

// Stable callback identities survive function renaming and browser serialization.
Object.defineProperty(freezeMotion, 'captureCallbackTag', { value: 'freezeMotion' });
Object.defineProperty(unfreezeMotion, 'captureCallbackTag', { value: 'unfreezeMotion' });
Object.defineProperty(capturePage, 'captureCallbackTag', { value: 'capturePage' });
Object.defineProperty(capturePageChanges, 'captureCallbackTag', { value: 'capturePageChanges' });
Object.defineProperty(detectLiveCandidates, 'captureCallbackTag', { value: 'detectLiveCandidates' });
Object.defineProperty(detectOverlayCandidates, 'captureCallbackTag', { value: 'detectOverlayCandidates' });
Object.defineProperty(capturePageTokens, 'captureCallbackTag', { value: 'capturePageTokens' });
Object.defineProperty(installHoverSink, 'captureCallbackTag', { value: 'installHoverSink' });
Object.defineProperty(injectPathOf, 'captureCallbackTag', { value: 'injectPathOf' });
