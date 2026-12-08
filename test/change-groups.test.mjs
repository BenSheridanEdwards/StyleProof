import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  groupBySignature,
  classifyChrome,
  chromePaths,
  derivedLonghandCount,
  cleanFindings,
  cleanFindingsForDisplay,
  isGeometryOnlyGroup,
  countChangedSurfaceScope,
  formatChangedSurfaceScope,
  productSurfaceBase,
  assessComparisonTruth,
  summarizeProps,
  prettyLabel,
  isNonValue,
  groupTitle,
  signatureOf,
  groupByPath,
  safeKey,
  formatSurfaceList,
  countCapturedSurfaceBases,
  chromeSpanLabel,
} from '../dist/change-groups.js';
// Direct module imports so fallow's static coverage path reaches the split leaves
// (re-exports alone do not create a test→src edge for CRAP / untested-risk targets).
import { summarizeProps as summarizePropsDirect, prettyLabel as prettyLabelDirect } from '../dist/prop-summary.js';
import {
  cleanFindings as cleanFindingsDirect,
  groupTitle as groupTitleDirect,
  signatureOf as signatureOfDirect,
  assessComparisonTruth as assessTruthDirect,
} from '../dist/findings-clean.js';
import { safeKey as safeKeyDirect, formatSurfaceList as formatSurfaceListDirect } from '../dist/surface-keys.js';

// change-groups.ts is the pure grouping/classification leaf shared by the report
// and the CLI. These unit-test the two behaviours the report's e2e tests only
// exercise indirectly: the shared-chrome tier (#193) and the derived-longhand
// fold count (#188).

const styleFinding = (path, props) => ({ kind: 'style', path, cls: '', pseudo: null, props });
const addFinding = (path) => ({ kind: 'dom', path, cls: '', change: 'added' });

test('groupBySignature collapses surfaces that changed identically, keeps the widest as representative', () => {
  const f = () => [styleFinding('a > b', [{ prop: 'color', before: 'rgb(0, 0, 0)', after: 'rgb(255, 0, 0)' }])];
  const groups = groupBySignature([
    { surface: 'home@390', findings: f() },
    { surface: 'home@1280', findings: f() },
    { surface: 'pricing@1280', findings: f() },
  ]);
  assert.equal(groups.length, 1, 'one distinct change across three surfaces');
  assert.deepEqual(groups[0].surfaces.sort(), ['home@1280', 'home@390', 'pricing@1280']);
  assert.equal(groups[0].rep.surface, 'home@1280', 'widest surface is the representative');
});

test('countChangedSurfaceScope counts unique bases and variant keys', () => {
  const groups = groupBySignature([
    { surface: 'home@390', findings: [styleFinding('a', [])] },
    { surface: 'home@1280', findings: [styleFinding('a', [])] },
    { surface: 'pricing@1280', findings: [styleFinding('a', [])] },
  ]);
  assert.deepEqual(countChangedSurfaceScope(groups), { bases: 2, variants: 3 });
  assert.equal(formatChangedSurfaceScope(2, 3), '2 changed surface bases (3 variants)');
  assert.equal(formatChangedSurfaceScope(1, 1), '1 changed surface base');
});

test('countChangedSurfaceScope uses metadata.surfaceKey for live-state and popup variants', () => {
  const groups = [
    {
      surfaces: ['dashboard@1280', 'dashboard-loaded@1280', 'dashboard-dialog-open@1280'],
      findings: [styleFinding('a', [])],
    },
  ];
  const surfaceKeyOf = (key) => {
    if (key.startsWith('dashboard-loaded') || key.startsWith('dashboard-dialog-open')) return 'dashboard';
    return undefined;
  };
  assert.deepEqual(countChangedSurfaceScope(groups, surfaceKeyOf), { bases: 1, variants: 3 });
});

test('countChangedSurfaceScope falls back to capture-key base without metadata', () => {
  const groups = [{ surfaces: ['dashboard@1280', 'dashboard-loaded@1280'], findings: [styleFinding('a', [])] }];
  assert.deepEqual(countChangedSurfaceScope(groups), { bases: 2, variants: 2 });
  assert.equal(productSurfaceBase('dashboard-loaded@1280', 'dashboard'), 'dashboard');
  assert.equal(productSurfaceBase('dashboard-loaded@1280'), 'dashboard-loaded');
});

test('chromePaths: a path hosted on >1 base and changed on every hosting base is chrome', () => {
  const surfacePaths = new Map([
    ['home@1280', new Set(['nav', 'main'])],
    ['settings@1280', new Set(['nav', 'panel'])],
  ]);
  const changed = [
    { path: 'nav', surfaces: ['home@1280', 'settings@1280'] },
    { path: 'main', surfaces: ['home@1280'] }, // content: hosted on one base
  ];
  const chrome = chromePaths(changed, surfacePaths);
  assert.ok(chrome.has('nav'), 'nav changed on every base that hosts it → chrome');
  assert.ok(!chrome.has('main'), 'main is hosted on only one base → not chrome');
});

test('chromePaths: a path changed on only SOME hosting bases is not chrome', () => {
  const surfacePaths = new Map([
    ['home@1280', new Set(['nav'])],
    ['settings@1280', new Set(['nav'])],
    ['reports@1280', new Set(['nav'])], // hosts nav but did not change it
  ]);
  const changed = [{ path: 'nav', surfaces: ['home@1280', 'settings@1280'] }];
  assert.ok(!chromePaths(changed, surfacePaths).has('nav'), 'partial coverage is not chrome');
});

test('chromePaths is width-blind: @1280 and @390 of one base count once', () => {
  const surfacePaths = new Map([
    ['home@1280', new Set(['nav'])],
    ['home@390', new Set(['nav'])],
    ['settings@1280', new Set(['nav'])],
  ]);
  const changed = [{ path: 'nav', surfaces: ['home@1280', 'home@390', 'settings@1280'] }];
  assert.ok(chromePaths(changed, surfacePaths).has('nav'), 'both bases covered → chrome');
});

test('chromePaths groups live-state variants by metadata.surfaceKey', () => {
  const surfacePaths = new Map([
    ['dashboard@1280', new Set(['nav'])],
    ['dashboard-loaded@1280', new Set(['nav'])],
    ['settings@1280', new Set(['nav'])],
  ]);
  const changed = [{ path: 'nav', surfaces: ['dashboard-loaded@1280', 'settings@1280'] }];
  const surfaceKeyOf = (key) => (key.startsWith('dashboard') ? 'dashboard' : undefined);
  assert.ok(chromePaths(changed, surfacePaths, surfaceKeyOf).has('nav'));
});

test('classifyChrome promotes an all-chrome group, keeps a mixed group in rest', () => {
  const surfacePaths = new Map([
    ['home@1280', new Set(['nav', 'h1'])],
    ['settings@1280', new Set(['nav'])],
    ['reports@1280', new Set(['nav'])],
  ]);
  const groups = [
    { surfaces: ['settings@1280', 'reports@1280'], findings: [addFinding('nav')] }, // pure nav
    {
      surfaces: ['home@1280'],
      findings: [addFinding('nav'), styleFinding('h1', [{ prop: 'color', before: 'a', after: 'b' }])],
    }, // nav + content
  ];
  const { chrome, rest } = classifyChrome(groups, surfacePaths);
  assert.equal(chrome.length, 1, 'the pure-nav group is promoted');
  assert.deepEqual(chrome[0].surfaces, ['settings@1280', 'reports@1280']);
  assert.equal(rest.length, 1, 'the mixed home group stays in place (content never hidden)');
});

test('classifyChrome never promotes a group confined to one surface base (#752)', () => {
  // The tab path is chrome by path (hosted on two bases, changed on both), but each
  // base changed it differently: neither group spans the frame on its own.
  const surfacePaths = new Map([
    ['settings-profile@1024', new Set(['tab'])],
    ['settings-profile@768', new Set(['tab'])],
    ['settings-billing@1280', new Set(['tab'])],
  ]);
  const recolor = (after) => [styleFinding('tab', [{ prop: 'color', before: 'a', after }])];
  const groups = [
    { surfaces: ['settings-profile@1024', 'settings-profile@768'], findings: recolor('b') },
    { surfaces: ['settings-billing@1280'], findings: recolor('c') },
  ];
  const { chrome, rest, chromePaths: paths } = classifyChrome(groups, surfacePaths);
  assert.ok(paths.has('tab'), 'the path itself still qualifies as chrome');
  assert.equal(chrome.length, 0, 'two widths of one base are never a global change');
  assert.equal(rest.length, 2);
});

test('chromeSpanLabel says "all N" only when the promoted groups touched every base (#752)', () => {
  assert.equal(chromeSpanLabel(4, 4), 'all 4');
  assert.equal(chromeSpanLabel(2, 63), '2 of 63');
});

test('derivedLonghandCount counts the reflow-casualty longhands the CLI folds', () => {
  const findings = [
    styleFinding('a', [
      { prop: 'padding-top', before: '10px', after: '14px' },
      { prop: 'padding-right', before: '16px', after: '20px' },
      { prop: 'padding-bottom', before: '10px', after: '14px' },
      { prop: 'padding-left', before: '16px', after: '20px' },
      { prop: 'width', before: '152px', after: '160px' },
      { prop: 'height', before: '44px', after: '52px' },
      { prop: 'transform-origin', before: '76px 22px', after: '80px 26px' },
    ]),
  ];
  // padding folds to one shorthand row (not derived); width/height/transform-origin
  // are the three derived longhands.
  assert.equal(derivedLonghandCount(findings), 3);
  // cleanFindings drops those three, leaving the padding shorthand's four sides.
  const cleaned = cleanFindings(findings);
  const props = cleaned.flatMap((f) => f.props).map((p) => p.prop);
  assert.ok(!props.some((p) => ['width', 'height', 'transform-origin'].includes(p)));
});

test('assessComparisonTruth: derived-only findings are resurrected as reviewable evidence', () => {
  // A surface whose ONLY change is a derived longhand (content-length drift, or
  // a pure sizing rule): the differ gates on it, so the display keeps it
  // (cleanFindingsForDisplay) and the truth contract counts it reviewable —
  // STYLE_REVIEW_REQUIRED with rendered evidence, not CERTIFICATION_FAILED
  // with none.
  const surfaces = [
    {
      surface: 'home@1280',
      findings: [styleFinding('body', [{ prop: 'height', before: '800px', after: '820px' }])],
    },
  ];
  const truth = assessComparisonTruth(surfaces, { dom: 0, style: 1, state: 0 });
  assert.equal(truth.rawCounts.style, 1);
  assert.equal(truth.reviewableCounts.style, 1);
  assert.equal(truth.hasReviewableEvidence, true);
  assert.equal(truth.rawOnlyNoReviewable, false);
});

test('assessComparisonTruth: content-driven geometry drift is reviewable approval evidence, never unapprovable', () => {
  // A deliberate copy edit ("Save" → "Save changes") widens the span: the
  // element's own text length changed WITH its geometry. That is a real visible
  // change a reviewer must approve — mapping it to CERTIFICATION_FAILED (which
  // the approval box cannot clear) made every text-changing PR an unclearable
  // red (4.6.2 regression).
  const surfaces = [
    {
      surface: 'dashboard@1280',
      findings: [
        {
          ...styleFinding('body > span:nth-child(1)', [
            { prop: 'width', before: '191px', after: '198px' },
            { prop: 'transform-origin', before: '95px 13px', after: '99px 13px' },
          ]),
          contentLengthSignal: 'changed',
        },
      ],
    },
  ];
  const truth = assessComparisonTruth(surfaces, { dom: 0, style: 2, state: 0 });
  assert.equal(truth.rawCounts.style, 2);
  assert.equal(truth.reviewableCounts.style, 2, 'the content-driven finding renders and counts');
  assert.equal(truth.hasReviewableEvidence, true);
  assert.equal(truth.contentGeometryUncertain, true, 'renderers still flag the content-change framing');
  assert.equal(truth.rawOnlyNoReviewable, false, 'approval clears it — never an unclearable state');
});

test('assessComparisonTruth: state-strip-only deltas remain the raw-only fail-closed backstop', () => {
  // The one shape that still cannot render: a forced-state delta whose every
  // prop is state-stripped (derived/grid in a :hover layer). Nothing resurrects
  // it — CERTIFICATION_FAILED stays the honest verdict.
  const surfaces = [
    {
      surface: 'home@1280',
      findings: [
        {
          kind: 'state',
          path: 'body > button',
          cls: 'cta',
          state: 'hover',
          props: [{ prop: 'width', before: '160px', after: '180px' }],
        },
      ],
    },
  ];
  const truth = assessComparisonTruth(surfaces, { dom: 0, style: 0, state: 1 });
  assert.equal(truth.rawCounts.state, 1);
  assert.equal(truth.reviewableCounts.state, 0);
  assert.equal(truth.hasReviewableEvidence, false);
  assert.equal(truth.rawOnlyNoReviewable, true);
});

test('cleanFindingsForDisplay: derived-only surfaces keep their findings; casualties beside a driver stay folded', () => {
  const derivedOnly = [
    styleFinding('body > span:nth-child(1)', [
      { prop: 'width', before: '191px', after: '198px' },
      { prop: 'transform-origin', before: '95px 13px', after: '99px 13px' },
    ]),
  ];
  // No driver anywhere: the geometry IS the change — keep it (the diff gates on it).
  assert.equal(cleanFindings(derivedOnly).length, 0, 'plain clean still strips (display-agnostic callers)');
  const kept = cleanFindingsForDisplay(derivedOnly);
  assert.equal(kept.length, 1);
  assert.equal(kept[0].props.length, 2);
  assert.equal(isGeometryOnlyGroup(kept), true);
  assert.match(groupTitle(kept), /size\/position only, no styling property changed/);

  // A driver elsewhere on the surface: the casualty folds exactly as before.
  const withDriver = [
    ...derivedOnly,
    styleFinding('body > button:nth-child(2)', [
      { prop: 'background-color', before: 'rgb(0, 0, 0)', after: 'rgb(255, 0, 0)' },
    ]),
  ];
  const cleaned = cleanFindingsForDisplay(withDriver);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].path, 'body > button:nth-child(2)');
  assert.equal(isGeometryOnlyGroup(cleaned), false);
  assert.doesNotMatch(groupTitle(cleaned), /size\/position only/);
});

test('cleanFindingsForDisplay: geometry-only findings render in every content-signal shape', () => {
  // The one invariant that must never regress: a gating geometry change always
  // produces something the reviewer can SEE. Same-length and legacy-'unknown'
  // resurrect via the derived-only rule; 'changed' is kept as content-driven.
  const geometry = styleFinding('body > span:nth-child(1)', [{ prop: 'inline-size', before: '70px', after: '77px' }]);
  assert.equal(cleanFindingsForDisplay([geometry]).length, 1);
  assert.equal(cleanFindingsForDisplay([{ ...geometry, contentLengthSignal: 'changed' }]).length, 1);
  assert.equal(cleanFindingsForDisplay([{ ...geometry, contentLengthSignal: 'unknown' }]).length, 1);
});

test('assessComparisonTruth: legacy-unknown geometry falls back to casualty semantics beside a driver', () => {
  const surfaces = [
    {
      surface: 'dashboard@1280',
      findings: [
        {
          ...styleFinding('body > span:nth-child(1)', [{ prop: 'width', before: '70px', after: '77px' }]),
          contentLengthSignal: 'unknown',
        },
        styleFinding('body > button', [{ prop: 'color', before: 'red', after: 'blue' }]),
      ],
    },
  ];
  const truth = assessComparisonTruth(surfaces, { dom: 0, style: 2, state: 0 });
  // Legacy-'unknown' (a pre-text-length map) falls back to ordinary casualty
  // semantics: the color driver renders, the width strips, nothing hard-fails —
  // a two-directory compare against an older bundle must stay usable.
  assert.equal(truth.reviewableCounts.style, 1);
  assert.equal(truth.hasReviewableEvidence, true);
  assert.equal(truth.contentGeometryUncertain, false, "'unknown' never invents a content verdict");
  assert.equal(truth.rawOnlyNoReviewable, false);
});

test('assessComparisonTruth: mixed props on one element show the driver; content flag stays informational', () => {
  const surfaces = [
    {
      surface: 'dashboard@1280',
      findings: [
        {
          ...styleFinding('body > span:nth-child(1)', [
            { prop: 'width', before: '70px', after: '77px' },
            { prop: 'color', before: 'red', after: 'blue' },
          ]),
          contentLengthSignal: 'changed',
        },
      ],
    },
  ];
  const truth = assessComparisonTruth(surfaces, { dom: 0, style: 2, state: 0 });
  assert.equal(truth.reviewableCounts.style, 1, 'the independent color change remains reviewable');
  assert.equal(truth.hasReviewableEvidence, true);
  assert.equal(truth.contentGeometryUncertain, true, 'the content-change framing survives for renderers');
  assert.equal(truth.rawOnlyNoReviewable, false, 'a reviewable driver means approval can clear the run');
});

test('assessComparisonTruth: real style change is reviewable and aligned', () => {
  const surfaces = [
    {
      surface: 'home@1280',
      findings: [styleFinding('body > button', [{ prop: 'color', before: 'rgb(0, 0, 0)', after: 'rgb(255, 0, 0)' }])],
    },
  ];
  const truth = assessComparisonTruth(surfaces, { dom: 0, style: 1, state: 0 });
  assert.equal(truth.rawOnlyNoReviewable, false);
  assert.equal(truth.hasReviewableEvidence, true);
  assert.equal(truth.reviewableCounts.style, 1);
});

test('assessComparisonTruth: new surfaces count as reviewable evidence without raw style counts', () => {
  const truth = assessComparisonTruth([{ surface: 'about@1280', missing: 'before', findings: [] }], {
    dom: 0,
    style: 0,
    state: 0,
  });
  assert.equal(truth.newSurfaces, 1);
  assert.equal(truth.hasReviewableEvidence, true);
  assert.equal(truth.rawOnlyNoReviewable, false);
});

// Direct coverage for logic extracted into prop-summary / findings-clean /
// surface-keys / comparison-truth modules (previously only exercised via report e2e).

test('groupTitle names added/removed/restyled elements', () => {
  const findings = [
    { kind: 'dom', path: 'a', cls: '', change: 'added' },
    { kind: 'dom', path: 'b', cls: '', change: 'removed' },
    { kind: 'style', path: 'c', cls: '', pseudo: null, props: [{ prop: 'color', before: 'a', after: 'b' }] },
  ];
  assert.equal(groupTitle(findings), '1 element added, 1 element removed, 1 element restyled');
});

test('groupTitle falls back to elements changed when only retagged', () => {
  const findings = [{ kind: 'dom', path: 'a', cls: '', change: 'retagged' }];
  assert.equal(groupTitle(findings), '1 element retagged');
});

test('signatureOf collapses grid-template track-count variants across widths', () => {
  const narrow = [
    styleFinding('main', [{ prop: 'grid-template-columns', before: '100px 100px', after: '200px 200px' }]),
  ];
  const wide = [styleFinding('main', [{ prop: 'grid-template-columns', before: '282px ×2', after: '400px ×2' }])];
  // Both are 2→2 track counts after summarizeProps track-count keying — same sig.
  // Raw before/after strings differ; signature must key by track count only.
  assert.equal(signatureOf(narrow), signatureOf(wide));
});

test('groupByPath buckets findings per element path', () => {
  const findings = [
    styleFinding('a', [{ prop: 'color', before: 'x', after: 'y' }]),
    styleFinding('b', [{ prop: 'color', before: 'x', after: 'y' }]),
    styleFinding('a', [{ prop: 'margin-top', before: '1px', after: '2px' }]),
  ];
  const groups = groupByPath(findings);
  assert.equal(groups.length, 2);
  assert.equal(groups.find((g) => g[0].path === 'a')?.length, 2);
});

test('cleanFindings keeps an owner’s changed :hover value even though its resting value also changed', () => {
  // Base `.btn{color:red} .btn:hover{color:green}`; head `.btn{color:blue} .btn:hover{color:yellow}`.
  // The hover renders green on base and yellow on head: a real change the gate counts.
  const btn = 'body > button:nth-child(1)';
  const kept = cleanFindings([
    styleFinding(btn, [{ prop: 'color', before: 'rgb(255, 0, 0)', after: 'rgb(0, 0, 255)' }]),
    {
      kind: 'state',
      path: btn,
      cls: 'btn',
      state: 'hover',
      sub: btn,
      props: [{ prop: 'color', before: 'rgb(0, 128, 0)', after: 'rgb(255, 255, 0)' }],
    },
  ]);
  assert.deepEqual(
    kept.map((f) => f.kind),
    ['style', 'state'],
  );
});

test('cleanFindings drops state echoes of a base style change', () => {
  const findings = [
    styleFinding('btn', [{ prop: 'color', before: 'black', after: 'red' }]),
    {
      kind: 'state',
      path: 'btn',
      cls: '',
      state: 'hover',
      props: [{ prop: 'color', before: 'black', after: 'red' }],
    },
  ];
  const cleaned = cleanFindings(findings);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].kind, 'style');
});

test('cleanFindings keeps state deltas on newly added elements', () => {
  const findings = [
    addFinding('btn'),
    {
      kind: 'state',
      path: 'btn',
      cls: '',
      state: 'hover',
      props: [{ prop: 'color', before: '(unset)', after: 'blue' }],
    },
  ];
  const cleaned = cleanFindings(findings);
  assert.ok(cleaned.some((f) => f.kind === 'state'));
});

test('safeKey strips Markdown/HTML control characters from surface keys', () => {
  assert.equal(safeKey('home`[x](y)<z>|'), 'home--x--y--z--');
});

test('formatSurfaceList groups widths under each base', () => {
  assert.equal(formatSurfaceList(['home@1280', 'home@390', 'pricing@1080']), 'home @ 1280, 390 · pricing @ 1080');
});

test('countFindings tallies via assessComparisonTruth reviewable/raw counts', () => {
  const findings = [
    addFinding('a'),
    styleFinding('b', [
      { prop: 'color', before: 'a', after: 'b' },
      { prop: 'opacity', before: '1', after: '0.5' },
    ]),
    {
      kind: 'state',
      path: 'c',
      cls: '',
      state: 'hover',
      props: [{ prop: 'outline', before: 'none', after: '1px solid red' }],
    },
  ];
  const truth = assessComparisonTruth([{ surface: 'home@1280', findings }]);
  assert.equal(truth.rawCounts.dom, 1);
  assert.equal(truth.rawCounts.style, 2);
  assert.equal(truth.rawCounts.state, 1);
  assert.equal(truth.hasReviewableEvidence, true);
});

test('countCapturedSurfaceBases prefers metadata.surfaceKey when provided', () => {
  const keys = ['dash@1280', 'dash-loaded@1280'];
  assert.equal(countCapturedSurfaceBases(keys), 2);
  assert.equal(
    countCapturedSurfaceBases(keys, (k) => (k.startsWith('dash') ? 'dash' : undefined)),
    1,
  );
});

test('isNonValue recognises placeholder markers', () => {
  assert.equal(isNonValue('(unset)'), true);
  assert.equal(isNonValue('(gone)'), true);
  assert.equal(isNonValue('1px'), false);
});

test('summarizeProps folds outline longhands; prettyLabel stays stable after split', () => {
  const out = summarizeProps([
    { prop: 'outline-width', before: '0px', after: '2px' },
    { prop: 'outline-style', before: 'none', after: 'solid' },
    { prop: 'outline-color', before: 'rgb(0, 0, 0)', after: 'rgb(255, 0, 0)' },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].prop, 'outline');
  assert.equal(prettyLabel('body > a:nth-child(1)', 'nav-cta primary'), 'a.nav-cta');
  // Same symbols via direct leaf imports (coverage path for fallow).
  assert.equal(summarizePropsDirect([{ prop: 'color', before: 'a', after: 'b' }])[0].prop, 'color');
  assert.equal(prettyLabelDirect('body > a:nth-child(1)', 'nav-cta primary'), 'a.nav-cta');
  assert.equal(groupTitleDirect([{ kind: 'dom', path: 'x', cls: '', change: 'added' }]), '1 element added');
  assert.equal(
    signatureOfDirect([styleFinding('main', [{ prop: 'color', before: 'a', after: 'b' }])]),
    signatureOf([styleFinding('main', [{ prop: 'color', before: 'a', after: 'b' }])]),
  );
  assert.equal(safeKeyDirect('a`b'), 'a-b');
  assert.equal(formatSurfaceListDirect(['home@1280']), 'home @ 1280');
  // Derived-only findings are resurrected for display, so the truth contract
  // counts them reviewable; plain cleanFindings (display-agnostic) still strips.
  assert.equal(
    assessTruthDirect([{ surface: 's', findings: [styleFinding('e', [{ prop: 'height', before: '1', after: '2' }])] }])
      .rawOnlyNoReviewable,
    false,
  );
  assert.equal(cleanFindingsDirect([styleFinding('e', [{ prop: 'height', before: '1', after: '2' }])]).length, 0);
});

test('summarizeProps drops redundant logical longhands when physical twin matches', () => {
  const out = summarizePropsDirect([
    { prop: 'margin-block-start', before: '8px', after: '16px' },
    { prop: 'margin-top', before: '8px', after: '16px' },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].prop, 'margin-top');
  assert.equal(out[0].before, '8px');
  assert.equal(out[0].after, '16px');
});

test('summarizeProps keeps logical longhand when physical twin differs', () => {
  const out = summarizePropsDirect([
    { prop: 'padding-inline-end', before: '4px', after: '8px' },
    { prop: 'padding-right', before: '4px', after: '12px' },
  ]);
  const props = out.map((p) => p.prop).sort();
  assert.deepEqual(props, ['padding-inline-end', 'padding-right']);
});

test('summarizeProps drops currentColor followers that echo a color change', () => {
  const out = summarizePropsDirect([
    { prop: 'color', before: 'rgb(0, 0, 0)', after: 'rgb(255, 0, 0)' },
    { prop: 'caret-color', before: 'rgb(0, 0, 0)', after: 'rgb(255, 0, 0)' },
    { prop: 'outline-color', before: 'rgb(0, 0, 0)', after: 'rgb(255, 0, 0)' },
    { prop: 'text-decoration-color', before: 'rgb(0, 0, 0)', after: 'rgb(0, 128, 0)' },
  ]);
  const props = out.map((p) => p.prop).sort();
  assert.deepEqual(props, ['color', 'text-decoration-color']);
});

test('summarizeProps folds box families into CSS shorthand forms', () => {
  const uniform = summarizePropsDirect([
    { prop: 'padding-top', before: '8px', after: '12px' },
    { prop: 'padding-right', before: '8px', after: '12px' },
    { prop: 'padding-bottom', before: '8px', after: '12px' },
    { prop: 'padding-left', before: '8px', after: '12px' },
  ]);
  assert.equal(uniform.length, 1);
  assert.equal(uniform[0].prop, 'padding');
  assert.equal(uniform[0].before, '8px');
  assert.equal(uniform[0].after, '12px');

  const verticalHorizontal = summarizePropsDirect([
    { prop: 'margin-top', before: '4px', after: '8px' },
    { prop: 'margin-right', before: '2px', after: '6px' },
    { prop: 'margin-bottom', before: '4px', after: '8px' },
    { prop: 'margin-left', before: '2px', after: '6px' },
  ]);
  assert.equal(verticalHorizontal[0].prop, 'margin');
  assert.equal(verticalHorizontal[0].before, '4px 2px');
  assert.equal(verticalHorizontal[0].after, '8px 6px');

  const threeValue = summarizePropsDirect([
    { prop: 'margin-top', before: '1px', after: '2px' },
    { prop: 'margin-right', before: '3px', after: '4px' },
    { prop: 'margin-bottom', before: '5px', after: '6px' },
    { prop: 'margin-left', before: '3px', after: '4px' },
  ]);
  assert.equal(threeValue[0].before, '1px 3px 5px');
  assert.equal(threeValue[0].after, '2px 4px 6px');

  const fourValue = summarizePropsDirect([
    { prop: 'border-top-width', before: '1px', after: '2px' },
    { prop: 'border-right-width', before: '3px', after: '4px' },
    { prop: 'border-bottom-width', before: '5px', after: '6px' },
    { prop: 'border-left-width', before: '7px', after: '8px' },
  ]);
  assert.equal(fourValue[0].prop, 'border-width');
  assert.equal(fourValue[0].before, '1px 3px 5px 7px');
});

test('summarizeProps folds gap and uniform border families', () => {
  const gap = summarizePropsDirect([
    { prop: 'row-gap', before: '4px', after: '8px' },
    { prop: 'column-gap', before: '4px', after: '8px' },
  ]);
  assert.equal(gap.length, 1);
  assert.equal(gap[0].prop, 'gap');
  assert.equal(gap[0].before, '4px');
  assert.equal(gap[0].after, '8px');

  const unequalGap = summarizePropsDirect([
    { prop: 'row-gap', before: '4px', after: '8px' },
    { prop: 'column-gap', before: '2px', after: '6px' },
  ]);
  assert.equal(unequalGap[0].before, '4px 2px');
  assert.equal(unequalGap[0].after, '8px 6px');

  const borderColor = summarizePropsDirect([
    { prop: 'border-top-color', before: 'red', after: 'blue' },
    { prop: 'border-right-color', before: 'red', after: 'blue' },
    { prop: 'border-bottom-color', before: 'red', after: 'blue' },
    { prop: 'border-left-color', before: 'red', after: 'blue' },
  ]);
  assert.equal(borderColor.length, 1);
  assert.equal(borderColor[0].prop, 'border-color');
  assert.equal(borderColor[0].after, 'blue');
});

test('summarizeProps cleans values and drops non-value-to-non-value no-ops', () => {
  const cleaned = summarizePropsDirect([
    { prop: 'box-shadow', before: 'rgba(0, 0, 0, 0) 0px 0px 0px', after: 'rgb(0, 0, 0) 1px 1px 1px' },
    // cleanVal collapses identical space-separated tokens only when the value has no '('
    { prop: 'letter-spacing', before: '0px 0px', after: '1px 1px' },
  ]);
  assert.equal(cleaned.find((p) => p.prop === 'box-shadow')?.before.includes('transparent'), true);
  assert.equal(cleaned.find((p) => p.prop === 'letter-spacing')?.before, '0px ×2');
  assert.equal(cleaned.find((p) => p.prop === 'letter-spacing')?.after, '1px ×2');

  const noop = summarizePropsDirect([
    { prop: 'color', before: '(unset)', after: '(gone)' },
    { prop: 'opacity', before: '1', after: '1' },
  ]);
  assert.equal(noop.length, 0);
});

test('prettyLabel prefers first semantic class; falls back to tag', () => {
  assert.equal(prettyLabelDirect('div.who-grid > span:nth-child(2)', 'badge active'), 'span.badge');
  assert.equal(prettyLabelDirect('body > h3', ''), 'h3');
  assert.equal(prettyLabelDirect('a:sp-key(ab12)', 'PrimaryCTA'), 'a');
});

test('assessComparisonTruth: removed surfaces are reviewable; recomputes raw when omitted', () => {
  const removed = assessComparisonTruth([{ surface: 'old@1280', missing: 'after', findings: [] }]);
  assert.equal(removed.removedSurfaces, 1);
  assert.equal(removed.hasReviewableEvidence, true);
  assert.equal(removed.rawOnlyNoReviewable, false);

  const heightOnly = assessComparisonTruth([
    {
      surface: 'home@1280',
      findings: [styleFinding('body', [{ prop: 'height', before: '1px', after: '2px' }])],
    },
  ]);
  assert.equal(heightOnly.rawCounts.style, 1);
  // Resurrected for display → reviewable, not the raw-only fail-closed shape.
  assert.equal(heightOnly.reviewableCounts.style, 1);
  assert.equal(heightOnly.rawOnlyNoReviewable, false);
});

test('cleanFindings keeps a :hover restyle of another element even when the owner restyled the same prop', () => {
  const btn = 'body > button:nth-child(1)';
  const icon = `${btn} > span:nth-child(1)`;
  const findings = [
    {
      kind: 'style',
      path: btn,
      cls: 'cta',
      pseudo: null,
      props: [{ prop: 'background-color', before: 'rgb(0, 0, 0)', after: 'rgb(0, 0, 255)' }],
    },
    {
      kind: 'state',
      path: btn,
      cls: 'cta',
      state: 'hover',
      sub: icon,
      props: [{ prop: 'background-color', before: '(state does not change it)', after: 'rgb(255, 0, 0)' }],
    },
  ];
  assert.deepEqual(
    cleanFindings(findings).map((f) => f.kind),
    ['style', 'state'],
  );
});

test('groupBySignature keeps :hover restyles of different elements apart', () => {
  const btn = 'body > button:nth-child(1)';
  const state = (sub) => [
    {
      kind: 'state',
      path: btn,
      cls: 'cta',
      state: 'hover',
      sub,
      props: [{ prop: 'color', before: '(state does not change it)', after: 'rgb(255, 0, 0)' }],
    },
  ];
  const groups = groupBySignature([
    { surface: 'home@1280', findings: state(`${btn} > span:nth-child(1)`) },
    { surface: 'pricing@1280', findings: state(btn) },
  ]);
  assert.equal(groups.length, 2);
});

test('cleanFindings still drops a :hover row on a child that inherited the owner’s same change', () => {
  // Base `.cta{color:black} .cta:hover{color:red}`; head `.cta{color:red}`: the hover renders the same.
  const btn = 'body > button:nth-child(1)';
  const icon = `${btn} > span:nth-child(1)`;
  const restyle = (path) => ({
    kind: 'style',
    path,
    cls: '',
    pseudo: null,
    props: [{ prop: 'color', before: 'rgb(0, 0, 0)', after: 'rgb(255, 0, 0)' }],
  });
  const echo = (sub) => ({
    kind: 'state',
    path: btn,
    cls: 'cta',
    state: 'hover',
    sub,
    props: [{ prop: 'color', before: 'rgb(255, 0, 0)', after: '(state no longer changes it)' }],
  });
  const kept = cleanFindings([restyle(btn), restyle(icon), echo(btn), echo(icon)]);
  assert.deepEqual(
    kept.map((f) => f.kind),
    ['style', 'style'],
  );
});

test('cleanFindings keeps an added element’s :hover restyle of an existing element', () => {
  const label = 'body > span:nth-child(1)';
  const button = 'body > button:nth-child(2)';
  const kept = cleanFindings([
    { kind: 'dom', path: button, cls: 'new', change: 'added' },
    {
      kind: 'style',
      path: label,
      cls: 'label',
      pseudo: null,
      props: [{ prop: 'color', before: 'rgb(0, 0, 0)', after: 'rgb(128, 128, 128)' }],
    },
    {
      kind: 'state',
      path: button,
      cls: 'new',
      state: 'hover',
      sub: label,
      props: [{ prop: 'color', before: '(state does not change it)', after: 'rgb(0, 0, 255)' }],
    },
  ]);
  assert.ok(kept.some((f) => f.kind === 'state' && f.sub === label));
});

test('cleanFindings keeps a new .cta:hover .icon colour even though the icon’s resting colour also changed', () => {
  // Head: `.icon{color:gray} .cta:hover .icon{color:blue}`; base: `.icon{color:black}`, no hover rule.
  // The hover renders blue on head and black on base, so it is a real change, not an echo.
  // The label's hover renders black on both sides (head `.label{color:gray} .cta:hover .label{color:black}`): an echo.
  const btn = 'body > button:nth-child(1)';
  const icon = `${btn} > span:nth-child(1)`;
  const label = `${btn} > span:nth-child(2)`;
  const restyle = (path) => ({
    kind: 'style',
    path,
    cls: '',
    pseudo: null,
    props: [{ prop: 'color', before: 'rgb(0, 0, 0)', after: 'rgb(128, 128, 128)' }],
  });
  const hover = (sub, after) => ({
    kind: 'state',
    path: btn,
    cls: 'cta',
    state: 'hover',
    sub,
    props: [{ prop: 'color', before: '(state does not change it)', after }],
  });
  const kept = cleanFindings([
    restyle(icon),
    restyle(label),
    hover(icon, 'rgb(0, 0, 255)'),
    hover(label, 'rgb(0, 0, 0)'),
  ]);
  assert.deepEqual(
    kept.filter((f) => f.kind === 'state').map((f) => f.sub),
    [icon],
  );
});

test('summarizeProps keeps elliptical corners apart from alternating circular ones (#1453)', () => {
  const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((c) => `border-${c}-radius`);
  const radius = (before) =>
    summarizePropsDirect(corners.map((prop, i) => ({ prop, before: before[i], after: '3px' })));
  // `border-radius: 1px / 2px`: every corner is elliptical, 1px across and 2px down.
  const elliptical = radius(['1px 2px', '1px 2px', '1px 2px', '1px 2px']);
  // `border-radius: 1px 2px`: circular corners alternating 1px and 2px.
  const alternating = radius(['1px', '2px', '1px', '2px']);
  assert.deepEqual(elliptical, [{ prop: 'border-radius', before: '1px / 2px', after: '3px' }]);
  assert.deepEqual(alternating, [{ prop: 'border-radius', before: '1px 2px', after: '3px' }]);
  // Mixed corners: horizontal radii, then vertical, each folded like a box.
  assert.deepEqual(radius(['4px 8px', '4px', '4px 8px', '4px']), [
    { prop: 'border-radius', before: '4px / 8px 4px', after: '3px' },
  ]);
});
