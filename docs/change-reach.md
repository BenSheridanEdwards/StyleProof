# Change Reach

Change Reach is optional. It answers one question: **did any captured state use the CSS and code this pull request
changed?** A clean visual diff cannot answer that, because a branch the capture never opened looks the same on both
sides.

- `captureReach: true` in the capture spec records which served CSS rules matched a compared element. Setup turns it on.
- `changeReach: 'warn'` is the default. It adds a section to the report and never changes the result.
- `changeReach: 'gate'` holds the result when a changed rule matched nothing, or when the evidence is incomplete.
- `captureScriptReach: true` adds script evidence. It only ever warns.

Reaching a rule does not prove that it changed anything a person can see. The rest of this page is the exact contract.

## Limits

StyleProof compares the states it captured. A conditional branch the fixture
never drove can still produce identical base and head maps, but **Change Reach
names the un-exercised-state gap when reach evidence is collected**. A clean
visual diff alone does not establish that changed code was exercised.

The reach report separates changed CSS rules (J1), script execution (J2), and
class-token occurrences (J3). It names unresolved evidence and residuals;
reaching a rule or running code does not prove a visible style change. Missing
ledgers, unreadable stylesheets, missing source maps, unsupported changed files,
and capture omissions remain named limits, not evidence of completeness.
Every conditional branch whose styling matters still needs a surface that
exercises it; see [the reach contract](#served-css-rules-j1)
and [what the crawler can and cannot reach](REFERENCE.md#what-the-crawler-can-and-cannot-reach--honestly).

With `captureReach` and `changeReach: 'gate'`, a changed CSS rule no captured
state matched fails certify mode and needs approval in review-gate mode.
Captured forced `:checked`, `:disabled`, and `:placeholder-shown` reads count as reached
when their layer and a compared owner are recorded; omitted layers do not establish forced reach.
Exact resting form-state matches remain valid with layer metadata present, including inside
selector functions. Only top-level form-state tokens are relaxed, with every relaxed candidate compared.
A changed stylesheet no capture loaded, such as a lazy route's or code-split chunk's CSS, is not checked yet: the report labels it **Not checked**, gives capture guidance, and the gate does not hold it.
A matched rule whose declarations lost the cascade, or changed no computed value StyleProof records, in every captured state still reads reached.
Reader failures preserve the capture and record reach unknown with no rule evidence, listed under `changeReach: 'warn'` and held only under opt-in `changeReach: 'gate'`.
When self-check is enabled, a missing or changing reach ledger no longer fails capture (#1565): the map keeps its ledger, marked unknown with the difference (`not reproducible across self-check reads: …`), so the report has no changed-CSS-rules count, and only `changeReach: 'gate'` holds it as an evidence gap.
Rules matched only outside compared elements stay `unmeasured` and also hold
the opt-in gate. Global state and pseudo-element probes exclude the head subtree and
framework-ignored elements, including the hover sink. Full-page capture preserves inline style attributes, including
on nested scrollers under strict style CSP, so its temporary expansion does not invalidate reach.
`captureScriptReach: true` separately opts into J2 script evidence (off by default):
`defineStyleMapCapture({ surfaces: SURFACES, captureScriptReach: true })`. Each
capture recognises Playwright bindings and clock scripts on Playwright 1.61.x
(verified with 1.61.1), including init wrappers and direct evaluations carrying stack traces.
Init scripts injected into frames created by capture or by app code carry that caller's stack.
On other versions, unrecognised injected scripts stay listed as named unmeasured entries.
StyleProof init scripts and reads are excluded by their source URL.
App anonymous and eval scripts stay named unmeasured. Each
surface@width stores original-source executed, mixed and unexecuted anchors plus
content hashes, stable source keys and the captured git-relative `projectRootPrefix` in `StyleMap.scriptReach`. An executed anchor means its block was entered; code after any expression that threw in that block is not proved.
Calling a generator or async generator can mark its body executed without iteration. A file whose raw text contains a generator-like pattern has its ran evidence downgraded to unmeasured; this may include files with no generator. The raw patterns are the word `\byield\b`, `function GAP *`, or `* GAP KEY GAP ? GAP <GENERIC> GAP (` with `?` and `<GENERIC>` optional. `GAP` permits whitespace, block comments and line comments. `KEY` accepts optional `#` plus `(?:[\p{ID_Continue}$\\]|\{[\dA-Fa-f]+\})+` with Unicode semantics, including fixed and braced escapes with arbitrarily many leading hex zeros, numeric literals including `.5` and `0x…`, quoted keys `'(?:\\[^]|[^'\\])*'` / `"(?:\\[^]|[^"\\])*"`, or computed keys equivalent to `\[[^]{0,512}?\]`. Generic contents are equivalent to `<[^]{0,512}?>`, including parentheses and newlines. Bounds count Unicode characters. A generator with no `yield` whose computed key or type-parameter list exceeds 512 characters is not detected. Quoted keys accept escaped CR, LF, CRLF, U+2028 and U+2029 line continuations. All source positions are considered; strings, comments, regex bodies and templates are not excluded. Matching raw text, including yield in a string/comment or multiplication-like text, intentionally flags. The whole-file downgrade applies before corroboration, including changes outside a generator and actually iterated bodies. Negative or missing evidence retains its existing status. Whitespace/comment gap ends are precomputed once; key and suffix results are cached, and computed/generic lookaheads inspect at most 512 characters. The scan is linear in file size with those fixed bounds, without a backtracking whole-header regex.
TypeScript `.ts`, `.mts`, `.cts` sources and embedded `lang="ts"`/`lang="typescript"` or `type="text/typescript"` scripts (and Astro script blocks by default) use TypeScript token boundaries; angle assertions cannot create JSX text execution proof.
It does not prove every expression evaluated. J2 residuals are default parameter values,
destructuring defaults, logical assignment RHS (`||=`, `&&=`, `??=`), and later links
of short-circuited optional chains. The J2 join keeps these limits visible as unknown when execution is the only proof. Unmapped code supplies no execution proof. Project-root-relative source keys preserve package directories (config directory, then git root);
outside-root sources and collisions read unknown. Relative map sources that climb above
the URL root drop only the escaping `..` segments if their own `sourcesContent` entry
is present and `sourceRoot` is absent or relative, yielding a content hash.
`sourceRoot` itself cannot climb above the URL root. A clipped key requires a regular
local project file inside the real project root whose SHA-256 matches that source's
embedded content. Only clipped original files are read, locally and with an 8 MiB
cap. Captures without the matching project files, including remote URL captures
with a different project root, record clipped sources as unknown. Missing content,
hash mismatches and scheme-prefixed traversal stay unknown. Clipped keys still invalidate on collision. Any script-evidence drift during a
self-check records script reach unknown, including storage-dependent first and repeat visits.
Stored URLs omit queries/fragments; source keys omit checkout paths and bundler namespaces. Enable source maps in the capture
build; missing maps read `unmeasured`. The strip calls out missing maps and J2 gaps name capture-build settings: Next.js `productionBrowserSourceMaps: true`, Vite `build.sourcemap: 'hidden'`, or webpack `devtool: 'hidden-source-map'`. Configure these manually, gated on `STYLEPROOF_CAPTURE_SOURCE_MAPS=1`, and export that variable when starting the capture build/server. With measured head maps and only base maps missing, the remedy points to the next normal baseline capture with those source-map settings. J2 remains warn-only. The window runs from navigation through
the map read, so transient loading branches count as executed. Execution alone
does not prove a value rendered. J2 joins changed script ranges against the actual base
and head map manifests' SHAs, including a reused ancestor baseline. Removed ranges
use base evidence; added ranges use head evidence. The report names execution, source file, line, side and reason under `reach.scripts`. Markdown and HTML merge only adjacent whole-line findings and show at most 100 table rows. JSON retains bounded J2 detail with full status counts. Executed values stay `unknown` without exact-range J1/J3 rendering proof;
never/partly run expressions are `never-rendered`. Missing maps, hashes, git or SHAs
stay `unmeasured`. Coarse mappings retain mixed evidence unless another anchor on the same source and original line represents the hidden state; empty changed lines and line-ending-only changes stay unmeasured. Token length changes and joins retain both sides. Empty edits use a touching token, preferring the left neighbour; unmatched sides and operator-only edits use line scope. Numeric, private-name, unambiguous regex and JSX-text ranges retain their starts. When a range has no anchor, the nearest preceding anchor in that source supplies only labeled negative evidence, including across uninstrumented lines. Only a token-start anchor proves that script token ran; closing delimiters and other punctuation supply negative evidence only. Every tokenful part of a range is accounted for. JSX text takes precedence over comment/template syntax; attribute expressions cannot turn into text tokens. Ambiguous regex/comment tails and quoted or slash-prefixed tails after JSX child expressions or closing tags supply negative evidence only. Template substitutions need their own starts; a live template head cannot prove a folded-away expression ran. An executed preceding start reads unmeasured because it cannot prove this code survived bundling or ran. Leading tokens before a range's first mapped start also retain this negative-only evidence, so a later executed fallback cannot hide an idle template tail. Mixed evidence can be cleared by execution only from the same script URL. Capture explicitly marks resolved vendor-only maps; these add no J2 gap, while missing/failed maps and ambiguous older evidence still do. JSON gives style findings priority, compacts only whole-line units and shares a 64 KB budget across J2/J3 units, gap records and path lists, with named truncation counts. Markdown bounds these lists too and queues reach after chrome and content detail. J2 is always warn-only, including under `changeReach: 'gate'`,
and its unresolved units or gaps prevent reach-complete. Changed paths J2 does not judge remain counted in a run-level gap with a short preview and bounded path detail, including unsupported templates and files without text hunks. Comparison uses the root prefix recorded by capture; missing or mismatched provenance keeps changed lines unmeasured under their git paths. Early returns and self-check rewrites retain provenance; failed root lookups stay named. J3 joins changed class-token occurrences with gained/lost classes on paired compared elements.
A string is a class source when every word is in the served CSS class vocabulary, or when it is passed to a class attribute/helper; ordinary prose is skipped.
An occurrence is `never-rendered` only when its token appears on no captured element on its own side (head for additions, base for removals), including unpaired elements, and every map on that side records no capture omissions. Volatile elements, a configured ignore list, untraversed open/closed author roots or embedded documents, omitted head content, html children outside head/body, route-announcer author children, unmatched surfaces, or legacy/version-1 omission facts leave absence unproven (`unknown`). Omission facts are collected and written only with captureReach; default capture output is unchanged. Version-2 facts require CDP and document-boundary verification; older version-2 maps lacking the latter remain unknown; self-check marks changing omission facts unstable and never clears an unknown from a cleaner read. Any presence means `unknown` ("token present on a captured element; not tied to this occurrence"), even with no class-list delta. A class-preserving refactor therefore stays unknown. No per-occurrence render provenance is recorded, so no J3 unit reaches or upgrades J2. Explicit evidence follows a positive syntax allow-list over the existing lexer, with a bounded bracket/work stack and no new runtime dependencies: class attributes and `.className =` values, direct class-helper arguments and their array elements/object keys, ternary result branches and logical (`&&`/`||`/`??`) right-hand results inside positive values, classList.add arguments and the second classList.replace argument. Calls/tags, predicates, lookups, callbacks, unary expressions, type positions and ordinary assignments cannot inherit a positive role. Type mode covers nested generic, tuple, conditional and parenthesized types as well as inline annotations, including compact closer/initializer boundaries; runtime initializers, function bodies, parenthesized arrow returns, ASI statements and labeled blocks resume class discovery. Unsupported lexical forms can still omit a candidate and its gap; an absent J3 row does not establish that a line was checked. Queries/removals/toggles, dataset/data-class and vocabulary-only candidates stay J3-only. Known cva class values and simple framework bindings are supported; plain class properties remain an explicit lexical ambiguity for Vue h() props. Replacement matching preserves unchanged token/role/slot sequences across whole hunks, including extracted constants on other lines. Template depth limits always name the unmeasured remainder, even outside class contexts. `reach.classes`, `classCounts` and named J3 gaps stay warn-only at both levels and prevent reach-complete. Unresolved explicit expressions are summarized per file and side with a full occurrence count and ten sampled ranges; multi-megabyte files retain bounded report detail. See [script evidence](#script-execution-evidence-j2). The
[Change Reach 0.2 receipt](../bench/REACH-0.2.md) records capture cost and a limited
six-PR noise replay, with its exclusions and labelling limits.

## Served CSS rules (J1)

Change Reach ([#934](https://github.com/BenSheridanEdwards/StyleProof/issues/934)) names changed served CSS rules that no captured state matched on compared elements, and gives the summary its changed-CSS-rules count. The library default is off; the spec `styleproof setup` and `styleproof-init` write turns it on with `captureReach: true` ([#1565](https://github.com/BenSheridanEdwards/StyleProof/issues/1565)). Set `captureReach: false` there to turn it off; the summary then has no rule count. The count appears only when every base and head ledger is complete: an unreadable stylesheet, a reader failure, or served CSS that differs between the two self-check reads leaves it out, because the number of changed rules is then unknown, and report.json names the gap. Under the default `changeReach: 'warn'` reach never fails a capture and never changes a verdict. When the self-check's two reads disagree on the ledger (a rule added, removed or reordered, the stylesheet list or the unreadable count changed), the capture goes on and the map keeps its ledger with `unknown: "not reproducible across self-check reads: <difference>"`; the visual-first report.md does not show that reason under `warn`, report.json lists it as a ledger gap, and `changeReach: 'gate'` holds the run on it at diff and report (#1565). `styleproof-init --upgrade` and `--check` never change a spec, so a spec scaffolded before this release keeps reach off until you add `captureReach: true`. It costs little capture time (about 3% in a three-page app: 15.3s against 14.9s) and adds about 23 bytes per served rule to a gzipped map. To opt in by hand:

```ts
defineStyleMapCapture({ surfaces: SURFACES, dir: process.env.STYLEMAP_DIR, captureReach: true });
```

Known limit: a matched rule whose declarations lost the cascade, or changed no computed value StyleProof records, in every captured state still reads reached.

Each map then carries `reach`: every leaf rule of every stylesheet the page serves (keyed by its at-rule chain and selector, such as `@media (min-width: 1440px) > .panel`), a digest of its declarations, and `used: true` when it matched an element the diff compares in `StyleMap.elements`. Forced `:hover`/`:focus`/`:active` reads count, as do forced `:checked`/`:disabled`/`:placeholder-shown` reads when `stateLayers` records the layer and `stateTargets` names an applicable owner the diff compares. Form-state permission is per map, not per owner; the fingerprint misses state changes made by script and reverted within the tracking window, as with action states. Omitted form layers do not establish forced reach. Each rule keeps its exact form-state probe alongside the optional relaxed probe: either can establish reach, and the exact probe retains the existing action-state and pseudo-element scope checks. Only top-level form-state tokens are relaxed; tokens inside selector functions such as `:not()`, `:is()`, and `:has()` stay exact. Resting form-state matches therefore remain attributable with layer metadata present, even when an ignored candidate prevents the relaxed probe from proving reach. Recording starts after the settle, so a rule that matched only while the page was still changing does not count. `@keyframes` and `@font-face` never read as used, because Chromium's rule usage only covers style rules. The rules that reference them carry the names in `refs`. `@font-face` families match ASCII case-insensitively and `@keyframes` names match exactly. Stylesheets StyleProof injects are left out. Rules also record `aliases` (custom properties defined from other custom properties); `@property` resolves through the matched rules that read it outside a custom-property alias, or declare it. The ledger carries `version: 2` and `scope: 'compared'`; `classifyRuleReach` treats a ledger without either marker as missing and requires it to be re-captured. A `var()` reference whose name StyleProof cannot parse (for example, an escaped name) records reach unknown rather than being dropped. Reader failures record an empty ledger with a whole-ledger `unknown` reason, listed under `changeReach: 'warn'` and held only under opt-in `changeReach: 'gate'`.

Matches only inside shadow roots, iframes, `ignore` regions or volatile regions record `outside: true` instead of `used`. A match that cannot be attributed to a compared element also records `outside`: this includes `@scope` and `@container` rules, selectors containing `::part`, `::slotted` or `:host`, and constructed or imported sheets without an owner node on pages with author shadow roots (the browser's own shadow roots in `<input>`, `<video>` and similar do not count). These cases conservatively remain unmeasured even if a document element could match the selector. When probing a forced state or pseudo-element broadens a selector, every candidate must be compared; otherwise the match cannot be attributed. For example, if one `.btn` is ignored, a relaxed `.btn:hover` probe leaves the whole rule `unmeasured`, even when other buttons are compared; a changed rule then holds `changeReach: 'gate'`. Removing states or pseudo-elements inside selector functions also remains unmeasured, as do escaped or non-ASCII pseudo names that cannot be safely transformed. Only pseudo-elements the capture reads are attributed to their originating element: `::before`, `::after`, `::marker`, `::placeholder`, `::first-line`, `::first-letter`, `::backdrop` and `::file-selector-button`. A rule on any other pseudo-element, such as `::selection`, `::-webkit-scrollbar`, `::highlight()` or `::cue()`, records `outside`. Selectors that depend on state the capture does not fingerprint, such as `:invalid`, `:indeterminate`, `:popover-open`, `:open`, `:defined`, `:dir()` or any unlisted pseudo-class, record `outside`. So do chained pseudo-elements (`::before::marker`) and forced states on pseudo-elements that forced reads do not capture (only `::before`, `::after` and `::placeholder` are read under a forced state). If the DOM tree, attributes, checked state, field emptiness, text presence or URL fragment differ between the start and stop of tracking, every match records `outside`.

`defineStyleMapCapture` arms the tracker before each `go()`. Chromium keeps a linked stylesheet's text only when the tracker was armed before the sheet loaded. For a direct `captureStyleMap` call, arm one with `trackServedRules(page)` before you navigate and pass `{ captureReach: true, servedRules }`. Without it, linked stylesheets are counted in `reach.unreadable` rather than silently dropped. Direct tracker callers must pass the compared paths to `stop(ownCss, compared)`.

`classifyRuleReach` compares the ledgers and reports outside-only changed rules, consumers or referrers as `unmeasured`, never `reached`.

When any base or head capture carries a ledger, or `changeReach: 'gate'` is enabled, the report adds a **Reach incomplete** status under the headline and a **Changed but never matched** section listing unmatched changed rules, their gating at-rules, and their served stylesheet. Changed rules in channels computed styles cannot hold (`@keyframes`, `@font-face`, `@property`) appear separately within that section. Outside-only changed rules, consumers or referrers appear under **Changed but unmeasured** with their reasons; they never count as reached. Missing or old ledgers and unreadable stylesheets produce named evidence gaps with remedies. A run whose changed served CSS rules all matched still names J2 findings or missing script evidence separately and remains reach-incomplete while class occurrences lack render provenance or the changed-stylesheet join remains unbuilt. The source column names the served sheet; source-map resolution is not recorded yet.

`changeReach: 'warn'` is the default in `styleproof.config.ts` (or JSON): reach findings never change the verdict or exit codes, and the diff CLI output stays unchanged. Reports from captures without either a reach ledger or script evidence stay unchanged too. Opt into `changeReach: 'gate'` to hold changed J1 rules classified as `never-rendered`, `unmeasured` or `blind-channel`, plus J1 ledger gaps: missing or old ledgers, unreadable sheets, a side without captures, or incomplete ledgers. This includes legacy maps under opt-in gate; recapture missing evidence with `captureReach`. Both `styleproof-diff` and `styleproof-report` exit `1` when reach holds the run. Certify mode with `fail-on-diff: true` and without `require-approval: true` yields `CERTIFICATION_FAILED`; review-gate and migration yield `STYLE_REVIEW_REQUIRED`, cleared by the existing Approve box. Advisory mode remains non-blocking for reach findings. Approval clears the verdict, not the reach finding.

The J2 script join stays warn-only; missing script evidence, unavailable J3 class vocabulary/deltas/source ranges, and the not-yet-built changed-stylesheet join remain named warn-only gaps under both levels. They keep the strip at **Reach incomplete**, but do not hold the verdict. The strip and section name changed stylesheets no capture served as "not checked"; `blocking` excludes this gap.

`report.json` and the report API result include `reach` when a capture carries a reach ledger or script evidence, or gate is enabled: `{ level, blocking, complete, ledger, counts, rules, unreadableSheets, scripts, scriptCounts, gaps }`. `blocking` is the held rule and ledger-gap count, always `0` under warn. When both sides' served-CSS records are complete, `counts` has zero-filled `reached`, `never-rendered`, `unmeasured`, and `blind-channel` keys, and `rules` keeps every changed rule, including reached ones. On any ledger gap (a side's record missing, written by an older capture, or with a stylesheet it could not read, listed in `unreadableSheets`), `counts` is omitted, because the changed-rule total cannot be known; `rules` keeps the changed rules that could still be listed and is omitted only when none could. `ledger`, `complete: false` and the named gap with its fix stay. Each gap has `{ join, status, side?, kind, reason, remedy }`. `complete` remains false while evidence gaps exist. Under gate, `styleproof-diff --json` includes `reach: { level, ledger, counts, blocking }`; under warn it omits `reach` to preserve the existing receipt. A map with `reach` still diffs identically to one without at the computed-style layer. If `maxReportBytes` cannot fit the reach status, report generation fails with a request to increase the budget instead of hiding the warning. The ledger adds about 23 bytes per served rule to a gzipped map.

Custom-property fonts resolve by union over every possible declared or registered value, including transitive aliases and fallbacks. A `var()` that can join a family name (for example `font-family: Brand var(--x)` or `font: 15px Brand var(--x)`) records reach unknown. Font shorthands allow substitutions in pre-size and line-height slots, or where the union proves that facing tokens cannot form a family name; fallback text and custom-property values retain the broader adjacency guard. `var()` in animation values, inline custom properties used by fonts, inline font/animation variable readers, font variable readers in other frames and failed registration lookups also record reach unknown. Inline styles are read from Chromium’s parsed declarations, including decoded custom-property names, across document and author shadow roots. Inline font/animation readers and exact closure-name declarations record reach unknown, as do failed CDP reads or a changed count of styled elements. Every read stylesheet records reach unknown on ambiguous unquoted `url()` bodies containing unescaped comment openers, quotes or an opening parenthesis, and on escaped `url()` function names (#1230). CSS whitespace before a quoted URL and benign escapes in literal URL arguments remain supported. This guard also applies to URL text in comments and strings; ledger keys, hashes and version 2 are unchanged; escaped selectors and strings elsewhere are unaffected.

## Script execution evidence (J2)

Missing source maps add a notice to the strip and a J2 remedy naming capture-build settings. Next.js script paths receive `productionBrowserSourceMaps` guidance; other script paths name Vite hidden maps and webpack hidden-source-map. Configure them manually behind `STYLEPROOF_CAPTURE_SOURCE_MAPS=1`, exported for the capture build/server. A base-only gap with measured head maps instead points to the next normal baseline capture with those source-map settings. URL counts are deduplicated within each revision side and survive report detail truncation. This does not change J2's warn-only policy.

`captureScriptReach: true` independently enables J2 on `defineStyleMapCapture`,
`defineCrawlCapture` and `CaptureOptions`; default is off. Neither reach setting
has a CLI flag. Binary V8 coverage runs before each `go()` through the map read,
including self-checks/popups. `window: 'navigation'` includes transient loading;
execution does not prove rendering. J2 joins changed source ranges as described below; it never changes a verdict.

`StyleMap.scriptReach` stores `{ version: 1, window, status, projectRootPrefix?, reason?, notes?, scripts }`.
Scripts have a URL, `mapped`/`unmeasured`/`unknown`, and files or a reason. Files
hold `source`, `sourceKey`, optional SHA-256 `contentHash`, and
`executed`/`mixed`/`unexecuted`. With `encoding: 'line-column-tuples'`, ranges are
`[line, startColumn, endColumn]`: 1-based lines, 0-based UTF-16 columns, exclusive
ends.
**Readers may trust only the start column of executed evidence:** the innermost V8
block containing that generated segment was entered, not necessarily every expression in it.
A fifth J2 residual is code after a throwing expression: **an executed anchor means its block
was entered; code after any expression that threw in that block is not proved**.
V8 does not give every potentially throwing expression its own continuation counter.
The 2.2 join must keep that code unknown.
Another V8 residual occurs after optional chains: V8 can end an enclosing idle
continuation early, so later code in the same block can read executed even when
it never ran, for example `if (t) return 1; const i = s?.missing?.x; sink("dead");`.
The counters cannot prove that continuation executed. A separate source-map
attribution residual arises when minifiers merge `flag ? one : one` into `one`,
or hoist `flag ? sink(a) : sink(b)` into `sink(flag ? a : b)`. The anchor may stay
on one original arm while the other arm ran. J2 cannot detect that attribution
from the map; execution alone remains insufficient rendering proof.
All states store anchors, never interpolated extents. The V8 state at the generated start decides entry. A generated extent covering a different-state V8 state interval with no mapping start stays mixed, so a cheap column-zero map cannot hide an idle branch. Only another mapping start for the same source and original line inside that interval preserves separated operands such as `a ?? b`; an idle arrow body on later lines cannot clear its coarse header. Each resumed interval must have its own start; a distant same-counter anchor cannot clear it. Conflicting states at repeated original starts remain mixed. Named J2 residuals, also stored in `notes`, are default
parameter values, destructuring defaults, logical assignment RHS (`||=`, `&&=`, `??=`),
later links of short-circuited optional chains, early-ended optional-chain continuations,
and source-map attribution across merged arms. Another residual is **bodies of generator / async-generator functions that were called but never iterated**: iterator creation can mark the whole function count 1 with no inner idle range. A file whose raw text contains a generator-like pattern has its ran evidence downgraded to unmeasured; this may include files with no generator. The raw patterns are the word `\byield\b`, `function GAP *`, or `* GAP KEY GAP ? GAP <GENERIC> GAP (` with `?` and `<GENERIC>` optional. `GAP` permits whitespace, block comments and line comments. `KEY` accepts optional `#` plus `(?:[\p{ID_Continue}$\\]|\{[\dA-Fa-f]+\})+` with Unicode semantics, including fixed and braced escapes with arbitrarily many leading hex zeros, numeric literals including `.5` and `0x…`, quoted keys `'(?:\\[^]|[^'\\])*'` / `"(?:\\[^]|[^"\\])*"`, or computed keys equivalent to `\[[^]{0,512}?\]`. Generic contents are equivalent to `<[^]{0,512}?>`, including parentheses and newlines. Bounds count Unicode characters. A generator with no `yield` whose computed key or type-parameter list exceeds 512 characters is not detected. Quoted keys accept escaped CR, LF, CRLF, U+2028 and U+2029 line continuations. All source positions are considered; strings, comments, regex bodies and templates are not excluded. Matching raw text, including yield in a string/comment or multiplication-like text, intentionally flags. The whole-file downgrade applies before corroboration, including changes outside a generator and actually iterated bodies. Negative or missing evidence retains its existing status. Whitespace/comment gap ends are precomputed once; key and suffix results are cached, and computed/generic lookaheads inspect at most 512 characters. The scan is linear in file size with those fixed bounds, without a backtracking whole-header regex. Each side scans its full source once; bounded parameter context is unrelated to generator detection. Regex-literal attempts inspect at most 4,096 characters. If a slash-start attempt fails with its window cut off before a line terminator, its remaining line supplies negative evidence only; template and JSX-tag scans stop conservatively too. This intentionally over-flags long division lines, and never re-lexes a truncated regex body as code. Single/double-quoted tokens stop at CR, LF, U+2028 or U+2029; an unterminated quote is one character. V8 can report their containing
block executed when these expressions did not evaluate. The 2.2 join must treat
these expressions as unknown, never reached on this evidence alone. Unmapped text supplies no execution proof. CRLF, CR, LF, U+2028
and U+2029 preserve offsets. Invalid original positions fail; null sources are unmapped.

Keys resolve `sourceRoot` plus `sources[i]`, stripping bundler prefixes such as
`webpack://namespace/` or `vite:`. Absolute filesystem/file-URL paths become
POSIX paths relative to the project root: config directory, then git top level,
then cwd if neither exists. Direct trackers may override `{ projectRoot }`. The
runner resolves this once and reuses it for surfaces, self-checks and popups. Relative HTTP sources retain their resolved URL pathname
without its leading slash. All directories, including nested `src` and monorepo
packages, survive. Vite `/@fs/` and decoded filesystem URL paths use the same
project-root validation. Empty/query-only webpack ignored modules are non-app. Outside-root paths or any collision invalidate involved scripts;
never merge. Empty-host source URIs such as `webpack:///opt/build/...`, including
unknown schemes, are filesystem paths validated before URL parsing. Explicit `/./`
and `/../` paths stay relative. Relative sources that climb above the URL root drop
only the escaping `..` segments when their own `sourcesContent` entry is present
and `sourceRoot` is absent or relative. A scheme-prefixed or absolute `sourceRoot`
cannot authorize clipping. Only `sources[i]` may climb above the URL root;
`sourceRoot` itself must resolve without clipping.
For example, `../src/app.ts` from `/app.js.map` can become `src/app.ts` with a content
hash. A clipped key is accepted only when a regular local project file has the
same SHA-256 as that source's `sourcesContent` entry. The project-relative candidate
is checked first, then the absolute-path or drive-form candidate if it lies inside
the project root. Both require realpath containment without a symlink escape.
Clipped keys must match the file's canonical on-disk path relative to the project
root; case aliases and symlinked components in that path read unknown, even when
the symlink stays inside the project.
The absolute candidate requires the project's exact root spelling; a symlinked or
differently-cased root alias reads unknown.
Directory names supply no proof. Missing files, hash mismatches and outside-root
paths read unknown. A capture without the matching project files, such as a remote
URL capture with a different project root, records clipped sources as unknown.
Missing content or scheme-prefixed traversal still reads unknown. Clipped
keys follow the same collision rule. Relative HTTP sources such as `../home/Home.tsx`
retain URL-path semantics. Stored absolute bundler script URLs become root-relative
or `<outside root>`. Only identities classified as app sources count toward the
segment budget; vendor, null and ignored webpack module sources do not. Hashes come
only from `sourcesContent`; missing/null content has no hash. Only clipped original
files are read for hash verification, synchronously and locally, with an 8 MiB cap
and no network reads. No other original-source files are read. Tab, LF and CR are
removed before URL traversal checks, matching URL parsing. No raw V8 output, maps
or source content is stored.
Source and sourceRoot also trim edge ASCII controls and spaces and normalize backslashes
before classification, so padded absolute paths resolve project-relative.

Maps support inline data, `sourceMappingURL`, and `SourceMap`/`X-SourceMap` headers.
Credentialed CDP reads bypass page JS, fetch patches and request listeners, even
when unrelated runner replay routes exist. Only a route/HAR matcher that matches
the map URL requires credentialed page fetch, with no CDP fallback. Missing or
malformed routing metadata also requires page fetch; it never enables CDP.
Disk reads require a file page and file script, regular file under the input cap,
and AbortSignal; spoofed HTTP `sourceURL` cannot grant disk access.

Deterministic limits: 4 MiB generated UTF-8, 2 MiB mappings, 8 MiB map input,
100,000 **app** segments, 200,000 V8 ranges, 1 MiB evidence/script and 4 MiB/map.
More than 1,000 app scripts after internal-script exclusion replaces the window’s
scripts with one named `<script limit>` unknown entry. Identification has a separate
10,000-record cap before source reads. Playwright and StyleProof’s marked CDP
evaluations do not consume the app cap or self-check residual.
Script excess preserves siblings; total excess produces unknown with no scripts.
Generous backstops are 30 seconds overall and 10 seconds/resource. Reader failures
are evidence gaps, never capture failures. URLs omit credentials, queries,
fragments and machine paths. Missing maps are unmeasured; blobs retain `blob:`.
Unsupported/eval/anonymous URLs and missing metadata remain named unmeasured with
`unsupported script URL`. Recognition of Playwright utility, injected, binding, clock and evaluation scripts
is verified on Playwright 1.61.x (tested 1.61.1), including init wrappers and direct evaluations carrying stack traces.
Init scripts injected into frames created by capture or by app code carry that caller's stack.
On other versions, unrecognised injected scripts stay listed as named unmeasured entries.
StyleProof marks its own init scripts
and CDP evaluations and function reads so they are excluded too.
Discarded injected contexts can leave timer coverage after their source is unavailable.
An unavailable source is excluded by its CDP hash only after an identical source is recognised.
Clock hashes cover its exact direct-install and init-wrapper forms.
The page’s own anonymous/eval scripts stay named unmeasured.

Cache is disabled until navigation load completes, or map reading starts for a
same-document/SPA capture. Positive best-effort coverage makes that script unknown.
Debugger collects script ancestry from arming, with a pause-resume handler installed
first and pauses skipped before enabling it. Read-only ownership detection supports Playwright **1.61.x** (tested 1.61.1).
An absent bridge reports `script coverage ownership unavailable` and warns once/process;
non-Chromium reports `script coverage requires Chromium`. User CDP, active public
coverage and public use during capture (including pre-bound methods) have distinct
unmeasured reasons. No destructive probe occurs. Public starts release the owned
session first; teardown waits until page close while a foreign collector is active.

Direct captures arm `trackScriptReach(page)` before navigation, pass it with
`captureScriptReach: true` to `captureStyleMap`, and dispose in `finally`. Use a
fresh tracker/navigation each time; otherwise evidence is unmeasured. Legacy maps
without the setting have absent evidence. Self-checks compare mapped app anchors/hashes,
excluding generated IDs/URLs/counters. Execution drift becomes unknown with
`script evidence not reproducible: <sourceKey>:<line>`; gap/availability drift uses
`script evidence not reproducible`. Retained mapped scripts also become unknown
and lose their file execution evidence. Script drift never throws, including storage branches.

### Changed source ranges × execution

Comparison reads `styleproof-manifest.json` on each map directory and diffs those
recorded SHAs. The base is the map actually compared, including an ancestor reused
by CI; the PR merge base and current working files do not replace it. Dirty or
missing SHAs, unavailable git/revisions, and missing script coverage produce named
run-level J2 `unmeasured` gaps. Source maps that are absent/unreadable likewise
produce gaps, even when no changed script unit can be listed.

Git paths start at the git top level. Capture stores `scriptReach.projectRootPrefix`, the config/project root relative to that git top level (empty means repository root). J2 uses each side's recorded prefix, preserving package directories independently of the report working directory. The runner resolves this prefix once at worker setup and shares it with surfaces, self-checks and popups. Lookup has a ten-second timeout. Failed or timed-out lookups persist as `scriptReach.projectRootIssue` and named run-level gaps. Early-return evidence and self-check rewrites retain the prefix. Evidence with no mapped scripts cannot conflict with a measured surface. Missing, conflicting or invalid prefixes produce named run-level gaps and unmeasured units keyed by git path, with side and lines; they never filter changed lines out. A valid prefix remains usable when no captured key matches the changed files: that warning does not drop the changes, which read not loaded. A side with no scriptReach still lists its changed lines using the other side’s validated root identity, with coverage missing.
In submodule or nested-repository projects, capture and report can use different git top levels; source keys then fail to match, producing a named gap and not-loaded units.
Renames are a removal plus an addition; NUL-separated names preserve whitespace and quoted paths. Script/component files and captured source keys enter J2. Every other changed path is counted in the sorted run-level gap "changed files J2 does not judge", with a short preview and bounded `paths` detail plus its full `pathCount`, including MDX, GJS, HTML templates, extensionless files, binary/metadata-only changes and submodule bumps. No extension or absence from captures grants a non-visual exemption. Git uses one all-path raw/patch diff with fixed prefixes, output indicators, ordering and zero inter-hunk context, plus one binary-safe blob batch. It pairs sections by header path (including both sections of a type change) and counts only actual +/- body lines, never context; an unreadable blob leaves a per-file gap while healthy siblings remain judged.
Token shortening, lengthening and joining retain both token ranges. An empty insertion point expands to a containing or touching token, preferring the left neighbour. A token touched only at its left edge does not widen the opposite range into its unchanged suffix. If no token touches the point, its side retains a whole-line unit. EOF-newline-only and CRLF/LF-only changes retain line-scope unmeasured units with a line-ending reason.
Removed ranges use base evidence and added ranges use head evidence. Replacements
retain both sides. SHA-256 hashes bind each source's complete git blob bytes to
captured `sourcesContent`; absent or mismatching hashes read `unmeasured`. J2 root lookup, source diff and blob-batch Git reads have 60-second deadlines. Timeouts are named in run-level gaps or affected file reasons; complete blobs parsed before a batch timeout remain usable.

Only a related single-line replacement is trimmed to changed lexical tokens. Multi-line replacement hunks retain line scope instead of pairing unrelated lines by position; pure in-line insertions/removals first select touching tokens for empty sides, then use whole-line units if none touches. Operator-only changes without lexical tokens use line scope. Full numeric literals (hex/octal/binary, exponents, separators, bigint and leading decimals), private identifiers, regex literals in unambiguous expression positions and delimited JSX text runs retain lexical starts. Slash expressions in division contexts remain ordinary code. Actual added/deleted empty lines remain zero-width line units, unmeasured with "no anchors on an empty line". Git LF line numbers are converted through blob offsets to JavaScript CRLF/CR/LF/U+2028/U+2029 line numbers and UTF-16 columns.
This keeps a change to `a` in `x = a ?? b` separate from the unexecuted `b` fallback.
Templates with substitutions are split: the head chunk through `${` is a token, expressions inside substitutions are lexed normally, and middle/tail chunks are delimiter syntax supplying negative evidence only. A substitution-free template stays atomic. A removed substitution expression stays unmeasured even when the template head ran. Nested templates, expression braces, quoted strings, regex literals and comments preserve substitution boundaries.

Delimited JSX text is consumed before JavaScript comments or templates. Opening tags track expression braces and skip quoted strings/templates, so `=>` inside an attribute does not end the tag. Uncertain tag boundaries and comment-like tails reached through an unrecognized escaped-slash regex carry negative-only lexical evidence; their live starts cannot prove the rest of the line ran. Quoted or slash-prefixed tails after JSX child expressions or closing tags also use negative-only evidence when full element context is unavailable, including paired backticks across siblings.

It does not parse values or infer rendering. Only an anchor at a script token's start can prove that token ran. Every token-bearing part of the range is judged; punctuation anchors, including closing delimiters and JSX closing tags, supply negative evidence only. A token without a start uses negative-only preceding evidence, even after another token or delimiter that ran. Starts inside the changed range judge it first; spans are never extended to flag an unrelated operand that has its own anchor. If no start lies inside the range, J2 uses the nearest anchor at or before its start in the same source, including on an earlier line: the standard source-map lookup. This fallback supplies only negative evidence: an unexecuted start means never-ran and a mixed start means partly-ran. An executed preceding start stays unmeasured, with the reason that it cannot prove this code ran and the bundler may have removed it. Only starts inside the changed range can prove ran. If leading text before the first in-range start contains a script token, its preceding evidence is combined under this same negative-only rule; later executed starts cannot hide idle template text or callback bodies. The fallback names `executionScope: 'preceding-anchor'` and the reason. It never uses a future anchor or another source. The producer retains mixed evidence when a mapped extent hides a different V8 state without a same-source, same-line anchor, so preceding lookup cannot clear an idle nullish fallback. Lines whose only evidence is one column-zero anchor still name `executionScope: 'line'`. Across captures the same original start can witness a previously idle expression; execution can clear mixed evidence only when both came from the same script URL. A different chunk cannot clear it. A readable map whose nonempty sources all resolve to non-app identities records `nonAppSourcesOnly: true`; that entry adds no join gap. An empty app mapping, absent/failed map or older unmarked "no mapped app sources" entry still names a gap.

`report.json.reach.scripts` retains bounded J2 detail, sorted by code point of source
key, side, then numeric source positions. `scriptCounts` counts all original source units, including omitted detail,
separately from J1's existing `counts`. Each unit names its `sourceKey`, `range`,
base/head `side`, `execution`, unit `status`, `why`, optional `executionScope` (`line` or `preceding-anchor`), optional `changeScope: 'line'` for whole changed lines, and fixed `level: 'warn'`. Missing coverage on some captures reads unmeasured, never "not loaded". Residual naming is skipped above 128 UTF-16 code units to bound backtracking and says so; the unit remains unknown. Markdown/HTML coalesce only adjacent equal whole-line units and cap tables at 100 rows. Token ranges always retain their exact columns. JSON also coalesces only whole-line units, recording their original-unit `count`; `scriptCounts` still counts every original unit. It reserves only short count/preview notices, allocates diff findings first, then shares at most 64 KB across J2/J3 units, gap records and full path detail within the remaining JSON byte budget. A named `J2 units truncated: N more` gap in JSON and Markdown/HTML discloses omitted units. Named `J2 gaps truncated: N more` and `J2 gap paths truncated: N more` gaps disclose omitted gap records and paths. Markdown/HTML bound gap records and path detail independently, with counts for anything omitted. Chrome, gallery and content details receive their display budget before advisory reach detail. Truncation wording says details are omitted from the named artifact; `scriptGapCount` retains the real evidence-gap count, excluding presentation notices. For older reports without that count, summaries add the omitted-record count from `J2 gaps truncated: N` to the listed real gaps; unit and path notices add nothing. The report API assessment retains full units and the serialization gaps; reach-complete remains false.
Markdown/HTML group them by status and name file:line:column and side:

| Execution evidence                                                                 | Unit status                            |
| ---------------------------------------------------------------------------------- | -------------------------------------- |
| `never-ran`, `partly-ran`                                                          | `never-rendered`                       |
| `not-loaded` (no captured source on that side), missing maps/hash or hash mismatch | `unmeasured`                           |
| `ran`                                                                              | `unknown`: value; rendering not proved |

J2 treats uncertain values as uncorroborated. The block-entry and source-map attribution residuals above
are never proved by execution; recognizable spellings name the residual in the
reason, and the capture notes retain the full limits for every source. Every ran/unknown unit also names the general throwing-expression continuation limit, even when the throwing call is on an earlier line; report JSON, Markdown and HTML retain that reason. Recognizable, fully delimited function, arrow, method and constructor parameter defaults name their residual only when the changed range is inside the initializer. Return expressions, arrow bodies and later assignments do not inherit that label; a supplied argument still gives no proof the default evaluated. A bounded four-line context on either side (128 UTF-16 code units each) names multiline parameter defaults, including destructured props. Balanced scanning permits arbitrary parenthesis depth within that context; uncertain or truncated headers retain the general notes. TypeScript `.ts`, `.mts`, `.cts` sources and embedded `lang="ts"`, `lang="typescript"` or `type="text/typescript"` blocks bypass JSX-text lexing; Astro script blocks default to TypeScript. Type-parameter-shaped tags in JSX-capable input supply negative evidence only for the header itself; the following expression keeps its own token-start execution. Whole-line ranges can name a default initializer they overlap. A reached
J1/J3 unit can corroborate only the exact same source key, side and source range.
Another value, including one on the same line, never corroborates it. J1 currently
records served CSS without source ranges, so none supplies this proof yet. J3 is
implemented, but records no per-occurrence render provenance and cannot corroborate J2. J2 findings and run-level gaps stay advisory under **both** changeReach
levels, add to existing findings, and prevent reach-complete while unresolved.

## Class-token occurrences × class-list deltas (J3)

J3 reuses the J2 Git adapter and comparison SHAs: added occurrences are judged on
head, removed occurrences on base. Class vocabulary comes from either side's J1
served-rule ledger. Strings/templates are class sources only when all static words
are known class tokens, or they are in a class attribute/assignment or helper
(`className`, `class`, `classList.*`, `clsx`, `cx`, `classnames`, `cva`, `twMerge`,
`twJoin`, `cn`). Only vocabulary tokens enter the join; a sentence with one matching
word is skipped. Comments, regex bodies and dynamic word fragments are excluded.
The full git blobs and literal text are transient, never report fields. Raw changed
columns limit changed candidates in single-line replacements. Pure additions/deletions
never use an opposite-blob exclusion. Within a replacement hunk, ordered token
sequences are matched across **all** base/head lines, by decoded token value,
positive role and local argument/branch/array slot, with multiplicity. Unchanged
words may shift columns or lines, including when an extracted constant precedes
or follows a call with blank lines between. A token moved to a different positive
role or slot remains changed. Reordered words still yield units. Each hunk's match
is cached once per side. Words outside the hunk bounds cannot participate, even
when their multiline literal overlaps the hunk. Textual alignment never supplies
render provenance.

CSS vocabulary is read as selector identifiers: escapes inside an ID cannot create
class delimiters; attribute values and strings cannot contribute classes. Escaped
class names are decoded (`.a\:b` → `a:b`, `.w-1\/2` → `w-1/2`), including inside
selector functions such as `:not(.x)`.

For each changed class-token occurrence (file, side, exact UTF-16 source span):

- `never-rendered` is allowed **only if no captured element on the occurrence's own
  side carries the token, and every map on that side has complete omission facts**:
  head for additions, base for removals. The presence check includes unpaired elements.
  Any volatile elements, configured ignore list, untraversed author shadow roots,
  embedded documents, omitted head content or direct children of html outside head/body leave absence
  unproven (`unknown`). Capture keys on both sides must exactly match the explicit
  paired set; an unmatched surface also prevents absence proof on either side.
  Version-1 maps and maps without complete facts remain conservative.

  Only `captureReach: true` captures collect and persist optional `classPresence` version 2: `ignored` (without selector
  text), `shadowHosts`, `frames`, `outsideBody`, `documentBoundsVerified` and `shadowRootsVerified`.
  Older version-2 maps without document-boundary verification also keep absence
  unknown; their counts predate the head/announcer-light-DOM scan.
  Frames include iframe/frame/object/embed elements throughout the main document,
  including cross-origin frames. `outsideBody` counts html children other than head
  and body, non-framework head descendants other than metadata/resource tags
  (meta/link/script/style/title/base/noscript/template), every head element whose
  computed display is not `none`, and omitted light-DOM children of route announcers.
  These regions are counted rather than traversed. With `captureReach`, `DOM.getDocument({depth:-1, pierce:true})` verifies open and
  closed author roots;
  user-agent roots are excluded. An unsupported/failed probe omits verification,
  never invents a verified zero. With Change Reach off the probe is skipped,
  preserving the default capture's output shape and CDP round-trip contract;
  no `classPresence` field is written.
  Only verified zero counts can support absence.
  FRAMEWORK_IGNORE is shared by capture and omission checks, including Next route
  announcer hosts and their shadow trees, the hover sink and other deliberately
  excluded framework regions. Announcer light-DOM author children are not exempt:
  they count as omissions, and CDP still inspects them for author roots.
  The temporary UA-default iframe is removed before frame counts are recorded.

  Omission facts can vary between captures, for example as ad frames mount. They
  supply no positive render proof. Self-check compares `classPresence`; differences
  mark the retained first map `unstable: true` and keep absence unknown, in either
  direction, even if a later read has zero omissions. An existing unknown is never
  cleared by the cleaner read. Independent later runs can have different facts;
  absence is bounded to the captures and paired keys of that run.

- Presence is a capture-time snapshot. A class added and then removed before
  capture reads `never-rendered` when absence is otherwise proved; transient
  class application is not retained as rendering provenance.
- If any element on that side carries it: `unknown` — "token present on a captured
  element; not tied to this occurrence". Neither unchanged class lists during a
  refactor nor a newly added element nor a changed element tag proves absence.
- Captures pair by filename key and use certification path correspondence to
  describe token-name deltas. Unpaired head/base elements count as gained/lost;
  tag replacements supply both. Volatile paths do not supply reliable deltas.
  Delta presence or absence never ties a token to its source occurrence.
- Missing/partial ledgers, class vocabulary, source ranges or pairing produce named
  J3 `unmeasured` gaps. Gaps affect only their named side/file and source range when
  available; a broken file does not downgrade healthy siblings or the other side.

The reader supports string/template literals, object keys within class helpers,
nested templates, Solid `classList` object keys, Vue `:class`/`v-bind:class` with simple object/array bindings,
Svelte `class:name` directives, and whitespace-bounded Svelte class interpolations.
In `cva`, base class strings and variant values are class contexts; option/variant
keys (bare or quoted) and default variant selections are excluded. Compound variant
conditions are excluded; literal `class`/`className` values can still be read.
Template nesting is capped at 128 levels. Exceeding the cap **always** records a
named extraction gap, including outside a class context. The gap covers the capped
template through the end of that side/file, including later changed lines that the
reader cannot inspect; a partially read template supplies no negative evidence.
Substitution literals adjoining static text are dynamic fragments, not whole tokens:
`` `${flag ? 'old' : 'keep'}-suffix` `` never contributes the token `old`.
String concatenation such as `className={'card card--' + tone}` emits a named
concatenation-fragment gap, including when only the dynamic suffix changes.
A changed explicit class context with no extractable served-vocabulary token emits
a gap naming the file, side and range instead of disappearing.

Residuals include computed object keys, spreads, aliased/custom helpers, arbitrary
calls or identifiers whose returned strings require data flow, nested/complex Svelte
interpolations and assembled class fragments. Known static candidates can still be
listed, but they never prove a dynamic portion rendered. Nested prose inside a
recognised helper is deliberately conservative: `cn('btn', t('old thing'))` can name
`old` if it is in the CSS vocabulary, but the non-helper call makes it J3-only.
Literals inside an unrelated call cannot inherit positive class evidence, including
inside template substitutions. Ordinary prose outside class contexts is skipped.
A remaining token-alignment residual can exclude a newly introduced occurrence:
base `const A='tone'` → head `const B='tone'` plus `const A='tone2'` can align the
identical token/role/slot and exclude `tone`, even though its binding changed.
This reader does not establish binding or receiver identity. Two further pinned
alignment residuals lose negative evidence:

- `el1.className='card'` → `el2.className='card'` can exclude both occurrences:
  token/role/slot equality does not track the changed receiver.
- Base `el.className='old'; other.className='old new';` → head
  `el.className='new'; other.className='old new';` can match the changed words to
  the unchanged neighbour's words. With both elements detached, J3 emits zero
  units and zero gaps; J2 stays unknown. The ordered matcher does not track
  assignment identity within the line.

Shadow content and embedded
documents remain untraversed; their omission facts prevent false absence proof.
Line starts are precomputed for binary position lookup, and substitution token scans
are restricted to their own template ranges; the regression suite bounds 1 MB string
and template inputs below one second on the development machine. Scoped gaps and
J3 negatives are indexed by source key and side with merged, sorted intervals and
binary overlap lookup; a separate regression bounds 16,000 changed lines below one
second for classification and combination individually.

No capture records per-occurrence render provenance today. The type hook is reserved
for it; **no J3 unit can currently be reached**, including unique tokens and
collisions. J2 execution never upgrades J3, and J3 never upgrades J2. An overlapping
J3 negative from an **explicit class context** can lower a J2 range that ran to
`never-rendered`, retaining its execution. Vocabulary-only candidates never lower
J2, even when every word is a CSS class name. Older class units lacking explicit
context evidence also cannot lower J2.
Explicit evidence uses a **positive syntax allow-list** over the existing J2
lexer. An in-repo bracket forest and bounded work stack skip comments and retain
source offsets without a framework parser or new runtime dependency. A class
frame grants a positive role only to:

- direct arguments of a bare, statically named class helper (`clsx`, `cx`, `cn`,
  `classnames`, `classNames`, `twMerge`, `twJoin`, or the `cva` base argument);
- elements of arrays and non-computed object keys in those helper value positions
  (recursively through supported containers);
- ternary result branches, and right-hand results of `&&`, `||` and `??`,
  recursively inside an already positive value;
- exact `class`/`className` attribute values, `.className =` assignment values,
  `classList.add` arguments and the second `classList.replace` argument;
- supported Vue/Svelte class bindings and Solid `classList` object keys, plus the
  known `cva` variant-value / compound `class` and `className` value positions.

Parentheses and JSX expression containers preserve a positive role. An unrelated
expression does not pass its role to descendants: non-helper calls (including
optional, non-null and generic calls), tagged templates, all binary/relational
operands (including equality, `in` and `instanceof`), lookup keys and lookup
containers, case labels, arrow bodies, unary/`void` expressions, and ordinary
assignments are J3-only. This includes `styles?.['active']`, receiver arrays used by
`.includes`, indexed objects behind optional access or type assertions, and
`cn(s => 'x')`, `cn(void 'x')`, `cn(s += 'x')`. Logical left operands and ternary
tests are J3-only. A ternary inside a non-helper call cannot regain explicit status.
Tagged text and template substitutions adjoining static text never qualify as
whole positive class tokens. `remove`, `contains`, the first/extra `replace`
arguments and both forms of `toggle` stay J3-only. `data-class` and
`dataset.class` / `dataset['class']` assignments stay J3-only. Bare `className`
variables and `.class` / `.classList` expando assignments are not class setters.

This is syntax evidence, not type or binding analysis. Aliased/member/optional,
non-null or generic helper invocations and TypeScript assertion wrappers do not
supply positive roles. Plain `{ class: 'economy' }` (also `className`/`classList`)
properties remain explicit to support Vue `h()` props; unrelated data objects with
this spelling remain an ambiguity. Helper names and `.className` receivers are
not type-checked. Known `cva` configuration values are supported; arbitrary
configuration data is excluded. Framework scripts and simple bindings are parsed
separately; complex directives/frontmatter, custom syntax, spreads and data flow
remain residuals. This is a conservative expression reader, not a full JS/TS
parser: function/method parameters and type-only bodies supply no positive roles,
and ambiguous call/declaration forms stay J3-only. Inline type annotations after
binding/parameter names (including optional `?:`) and return types start an
inherited type mode. Type aliases, interfaces, implements clauses, assertions
(`as`/`satisfies`) and balanced type arguments/parameters (including extends and
defaults) also enter type mode. Nested object, tuple, parenthesized, generic,
union/intersection and conditional types keep that mode; their class-shaped
properties cannot lower J2. Initializers, parameter separators, semicolons,
recognized statement ends and function bodies resume runtime discovery.
Property-value and runtime ternary colons retain class values; case/default and
statement labels (including Svelte `$:`) retain runtime blocks. ASI declaration
starters include abstract/declare/enum/namespace when followed by a word. Compact type closers (`>=`, `>>=`, `>>>=`) separate the closer from the initializer only when the matching angle has a type root (an annotation, alias, declaration or generic parameter position). Runtime comparisons such as `n<lo?'a':n>=hi?'b':'c'` remain operators. Extraction, capture traversal and report assembly use iteration instead of unbounded function-argument spreads, including large templates and backtick-heavy Markdown values. Balanced angles are bounded
by statement ends, runtime operators and declarator
commas. Parenthesized arrow return annotations resume their runtime body at the
final arrow; ASI boundaries and parenthesized/call case labels retain runtime
values. Generic `<Ident extends` prefixes are re-lexed with the existing TS lexer
for J3 and never enter markup mode; J2 token evidence is unchanged.
Residual lexical ambiguities still exist: a balanced comparison that resembles
type arguments, opaque JSX text, unsupported syntax or receiver/data-flow
ambiguities can omit a candidate and its gap. No gap is guaranteed for every
unsupported expression, and absence from the J3 list does not prove the line was
checked. Pre-existing J2 lexer limits include TSX `/>` read as a regex after `}`,
plain `<G>(e...) =>` read as markup in SFCs, and template-literal types interacting
with template extraction. The slash/regex ambiguity is deferred to a follow-up;
this change only makes its token accumulation safe for large inputs. Recognized depth limits and recognized unresolved/fragment contexts
produce named gaps; untouched J2 evidence remains conservative. The reader does
not type-check bindings or promise full JS/TS grammar coverage. Malformed brackets produce a
named extraction gap; unknown expressions never inherit explicit evidence.
Bracket and expression nesting are capped at 128 only when role analysis runs:
files with recognized class syntax, or explicit class-binding expressions. Files
without class syntax do not guarantee a bracket-depth gap. Completed statements before
a bracket cap keep their roles; the unfinished statement is dropped back to the
previous top-level semicolon and covered through EOF. With implicit semicolons,
that conservative gap can include earlier statements (the entire unread expression within a template substitution). Flat else-if
ternary chains are walked iteratively without increasing depth per alternate or
building an unbounded role path. Template depth always produces its named gap,
including outside class contexts. JSX literal escapes/entities use
decoded values. Encoded component markup and escaped dynamic-template text produce
named conservative gaps rather than guessing a runtime token.
A class occurrence never corroborates a different style value on the same line.

`report.json.reach.classes` lists `sourceKey`, base/head `side`, literal `range`,
`token`, `explicit` (positive class value versus J3-only candidate), optional token-name `delta` (`gained`/`lost`), `status`, `why`, and `level: 'warn'`, sorted by source code point, side,
numeric range and token. `classCounts` retains unit counts; `classGapCount` counts run-level gap records before presentation truncation. Explicit expressions with no served class tokens produce one unresolved gap per source file and side, with `occurrenceCount` for distinct unresolved ranges and `sampleRanges` containing the first ten ranges in numeric source order. Exact ranges remain internal for classification, so aggregation does not broaden the gap to unrelated units. Recognized fragment/depth gaps remain separately named. Samples and summaries share the existing detail budget; a truncation notice names any omitted gap records.
J2/J3 share at most 64 KB of detail after style findings; J3 omissions get a named
count notice. Markdown/HTML cap J3 at 100 unit rows and 100 bounded gap rows.
All J3 findings and gaps remain advisory under both changeReach levels and keep
reach incomplete. The changed-stylesheet join remains separately not checked.
