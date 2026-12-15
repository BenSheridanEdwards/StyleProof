#!/usr/bin/env node
// Visual diff report: side-by-side before/after crops of every changed region plus
// the exact property changes, as markdown ready for a PR comment.
// Exit 0 = no changes, 1 = report generated, 2 = usage error.
import fs from 'node:fs';
import path from 'node:path';
import { generateStyleMapReport } from '../dist/report.js';
import { renderArtifactHtmlChecked } from '../dist/report/html.js';
import {
  artifactHtml,
  IDENTICAL_FOLDED_REPORT_MD,
  isRegularFile,
  replaceFile,
  UNFOLDED_REPORT_MD,
  writeEntry,
} from '../dist/report/sections.js';
import { defineCli, exitWhenDrained, number } from './cli.mjs';
import { compareFlags, coverageExclusions, resolveCompareInputs, withCaptureDirs } from './compare.mjs';

const NAME = 'styleproof-report';
const cli = defineCli({
  name: NAME,
  alias: 'report',
  usage: [`${NAME} [baseRef] [options]`, `${NAME} <beforeDir> <afterDir> [options]`],
  positionals: true,
  flags: {
    ...compareFlags(),
    out: { value: 'dir', help: 'output directory', default: 'styleproof-report' },
    'image-base-url': { value: 'url', help: 'prefix for image URLs in report.md (default: relative)' },
    pad: { value: 'px', help: 'padding around changed rects when cropping (default: 12)' },
    'report-max-bytes': { value: 'bytes', help: 'combined HTML, Markdown and JSON byte ceiling (default: 2000000)' },
    'html-max-bytes': { value: 'bytes', help: 'self-contained HTML byte ceiling (default: 2000000)' },
    'max-crops': {
      value: 'n',
      help: "max crop regions per surface (default: 8). With more style regions than this: visual-first keeps every section and marks the crops past it cropOmitted: 'max-crops'; legacy collapses all of them into one union crop. Content and structure changes past it stay listed without a crop",
    },
    'max-crop-files': { value: 'n', help: 'whole-report crop file ceiling (default: 60)' },
    'max-crop-bytes': { value: 'bytes', help: 'whole-report crop byte ceiling (default: 900000)' },
    'fold-details-at': {
      value: 'n',
      help: "legacy layout only: row count at which a crop's property tables fold under a <details> toggle (default: 0 = always; 'Infinity' = never)",
    },
    'min-width': {
      value: 'px',
      help: 'crop width to start from, for context (default: 320); visual-first then moves the edges to plain background, so a crop can end narrower or wider',
    },
    'min-height': {
      value: 'px',
      help: 'crop height to start from, for context (default: 180); visual-first then moves the edges to plain background, so a crop can end shorter or taller',
    },
    'include-layout-noise': {
      help: 'keep size/position-derived longhands (height, width, transform-origin, top…) that a reflow changes up the whole ancestor chain',
    },
    'include-content': {
      help: 'render the opt-in content layer: an advisory section of elements whose text changed, each with a before/after crop. Needs captures taken with captureText:true; never affects the check',
    },
    layout: {
      value: 'name',
      help: "report layout: 'visual-first' (default) or 'legacy'",
    },
    'allow-unasserted-completeness': {
      help: "advisory mode (the Action passes it when mode is 'advisory'): when the spec declares no `expected` page list, open the report with one plain line naming the pages to declare, and record them in report.json as pageList",
    },
    'spec-change-approval': {
      help: "when the maps say the capture spec differs between the base and the pull request, the opening sentence also says that a reviewer's approval is needed for the change (the Action passes it where approval is the action and the run is not advisory)",
    },
  },
  notes: [
    'exit: 0 no changes, 1 report generated, 2 usage error.',
    'Capture dirs read <key>@<width>.json[.gz]; other JSON is ignored.',
  ],
});

const { opts, args } = cli.parse();
if (opts.layout !== undefined && opts.layout !== 'visual-first' && opts.layout !== 'legacy') {
  console.error('--layout must be visual-first or legacy');
  process.exit(2);
}
const inputs = resolveCompareInputs(NAME, {
  opts,
  args,
  purpose: 'report',
  usage: `usage: ${NAME} [baseRef] [--out <dir>] [options]`,
});
const foldDetailsAt = opts['fold-details-at'] === undefined ? undefined : Number(opts['fold-details-at']);
if (Number.isNaN(foldDetailsAt)) {
  console.error('--fold-details-at must be a number (or Infinity)');
  process.exit(2);
}
const numeric = (flag) => number(NAME, flag, opts[flag]);
const htmlMaxBytes = numeric('html-max-bytes') ?? 2_000_000;
if (!Number.isSafeInteger(htmlMaxBytes) || htmlMaxBytes <= 0) {
  console.error('--html-max-bytes must be a positive integer');
  process.exit(2);
}

const maxArtifactBytes = numeric('report-max-bytes') ?? 2_000_000;

if (!Number.isSafeInteger(maxArtifactBytes) || maxArtifactBytes <= 0) {
  console.error('--report-max-bytes must be a positive integer');
  process.exit(2);
}

const maxCropFiles = numeric('max-crop-files') ?? 60;
const maxCropBytes = numeric('max-crop-bytes') ?? 900_000;

for (const [flag, value] of [
  ['max-crop-files', maxCropFiles],
  ['max-crop-bytes', maxCropBytes],
]) {
  if (!Number.isSafeInteger(value) || value < 0) {
    console.error(`--${flag} must be a non-negative safe integer`);
    process.exit(2);
  }
}
const migration = Boolean(opts.migration);
const includeContent = Boolean(opts['include-content']);

// The comparison never ran. Replace any earlier verdict with a non-certifying diagnostic.
function saveFailure({ message, status }) {
  fs.mkdirSync(opts.out, { recursive: true });
  const save = (name, data) => {
    try {
      replaceFile(path.join(opts.out, name), data);
    } catch {
      console.error(`Could not replace ${name}. Discard any previous output for that file.`);
    }
  };
  const md = '# ' + message + '\n';
  save(
    'report.html',
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Comparison blocked</title><h1>Comparison blocked</h1><p>' +
      message +
      '</p></html>',
  );
  save('report.md', md);
  save('report.json', JSON.stringify({ status, certifiesFully: false, message }) + '\n');
  for (const name of [UNFOLDED_REPORT_MD, IDENTICAL_FOLDED_REPORT_MD]) {
    if (isRegularFile(path.join(opts.out, name))) save(name, md);
  }
}

const { result, sourceBinding, evidenceBinding } = withCaptureDirs(
  NAME,
  inputs,
  (binding) => ({
    result: generateStyleMapReport({
      beforeDir: inputs.beforeDir,
      afterDir: inputs.afterDir,
      outDir: opts.out,
      imageBaseUrl: opts['image-base-url'] || undefined,
      pad: numeric('pad'),
      htmlMaxBytes,
      deferHtml: true,
      maxArtifactBytes,
      maxCrops: numeric('max-crops'),
      maxCropFiles,
      maxCropBytes,
      foldDetailsAt,
      minWidth: numeric('min-width'),
      minHeight: numeric('min-height'),
      includeLayoutNoise: Boolean(opts['include-layout-noise']),
      includeContent,
      layout: opts.layout,
      requireStateIdentity: inputs.requireStateIdentity,
      changeReach: inputs.changeReach,
      diagnostic: binding.status !== 'bound',
      migration,
      legacyPairDeclarations: inputs.legacyPairDeclarations,
      legacyPairsArmed: inputs.legacyPairsArmed,
      criticalObligations: inputs.criticalObligations,
      criticalStatesArmed: inputs.criticalStatesArmed,
      coverageExclusions: inputs.criticalStatesArmed ? Object.keys(coverageExclusions(inputs.afterDir)) : [],
      allowUnassertedCompleteness: Boolean(opts['allow-unasserted-completeness']),
      specChangeApproval: Boolean(opts['spec-change-approval']),
    }),
  }),
  saveFailure,
);

const reportJson = JSON.parse(fs.readFileSync(result.reportJsonPath, 'utf8'));
fs.writeFileSync(
  result.reportJsonPath,
  `${JSON.stringify({ ...reportJson, ...(migration ? { migration: true } : {}), sourceBinding, evidenceBinding }, null, 2)}\n`,
);
// An unverified source binding is a diagnostic, never a certification.
const sourceBindingFailed = sourceBinding.status !== 'bound';
// A report folded across pages keeps its unfolded twin (report.unfolded.md) the same as main's
// report.md, and its identical-only twin (report.identical-folded.md) the same as that version.
const twinPath = path.join(path.dirname(result.reportMdPath), UNFOLDED_REPORT_MD);
const identicalPath = path.join(path.dirname(result.reportMdPath), IDENTICAL_FOLDED_REPORT_MD);
const hasTwin = isRegularFile(twinPath);
const hasIdentical = hasTwin && isRegularFile(identicalPath);
const reportFiles = [result.reportMdPath, ...(hasTwin ? [twinPath] : []), ...(hasIdentical ? [identicalPath] : [])];
if (sourceBindingFailed) {
  for (const file of reportFiles) {
    const markdown = fs.readFileSync(file, 'utf8');
    const relabeled = markdown.replace(
      /✓ No reviewable computed-style changes/g,
      '⚠ UNVERIFIED DIAGNOSTIC: No reviewable computed-style changes',
    );
    const labeled =
      relabeled === markdown ? `> ⚠ UNVERIFIED DIAGNOSTIC: source binding was not verified.\n\n${markdown}` : relabeled;
    // report.md is written as main writes it; a twin's entry is replaced, never written through.
    if (file !== result.reportMdPath) replaceFile(file, labeled);
    else fs.writeFileSync(file, labeled);
  }
}
// Bindings and diagnostic labels change sibling sizes; use their final bytes. report.md and
// report.html share the artifact budget: a folded report.md stays only when its HTML is not cut;
// otherwise report.md becomes the identical-only twin when its HTML is not cut, else the unfolded
// twin (main's, already labelled), before its HTML is rendered; a twin report.md no longer needs goes.

try {
  const render = (markdown) => {
    const rendered = renderArtifactHtmlChecked(markdown.replace(/\n$/, ''), {
      outDir: opts.out,
      htmlMaxBytes,
      maxBytes: maxArtifactBytes,
      receiptBytes: Buffer.byteLength(markdown) + fs.statSync(result.reportJsonPath).size,
    });
    return { text: rendered.html, cut: rendered.cut };
  };
  const [markdown, twin, identical] = reportFiles.map((file) => fs.readFileSync(file, 'utf8'));
  const html = artifactHtml(
    render,
    { md: result.reportMdPath, twin: twinPath, identical: identicalPath, html: result.reportHtmlPath },
    markdown,
    twin,
    identical,
  );
  writeEntry(result.reportHtmlPath, html);
} catch (error) {
  console.error(`report-max-bytes: ${error.message}; increase the budget`);
  process.exit(2);
}

const consistencyFailed = result.reportConsistency?.ok === false;
const { changedSurfaces, oneSidedSurfaces, newSurfaces, totalFindings, contentChanges } = result;
const headOnlyVolatile = result.headOnlyVolatile ?? [];
const baseOnlyVolatile = result.baseOnlyVolatile ?? [];

function summaryLine() {
  if (changedSurfaces > 0) {
    const newNote = newSurfaces ? ` (+${newSurfaces} new surface(s) with no baseline)` : '';
    return `✗ ${changedSurfaces} changed surface(s), ${totalFindings} finding(s)${newNote}`;
  }
  if (oneSidedSurfaces > 0) {
    return newSurfaces > 0
      ? `ℹ ${newSurfaces} new surface(s) with no baseline — report written for review`
      : `⚠ ${oneSidedSurfaces} removed or baseline-repair-debt surface(s) — report written for review`;
  }
  if (result.comparison?.reviewableCounts?.dom > 0) {
    return `✗ ${result.comparison.reviewableCounts.dom} reviewable element addition(s)/removal(s) — report written for review`;
  }
  if (consistencyFailed) return '⚠ no presentation changes — report consistency failure written';
  if (headOnlyVolatile.length > 0) {
    return `✗ not certified — ${headOnlyVolatile.length} subtree(s) newly volatile on head were excluded from the comparison`;
  }
  if (baseOnlyVolatile.length > 0) {
    return `⚠ review required — ${baseOnlyVolatile.length} subtree(s) volatile on the base only were excluded from the comparison`;
  }
  if ((result.reach?.blocking ?? 0) > 0) {
    return `✗ reach gate — ${result.reach.blocking} changed CSS rule(s) or reach evidence gap(s) never matched (changeReach: 'gate') — report written for review`;
  }
  const prefix = sourceBindingFailed ? '⚠ UNVERIFIED DIAGNOSTIC:' : '✓';
  if (!includeContent) return `${prefix} no reviewable computed-style changes — content/structure not evaluated`;
  if (contentChanges > 0) {
    return `${prefix} no reviewable computed-style changes — ${contentChanges} advisory content/structure change(s) written`;
  }
  return `${prefix} no reviewable computed-style or advisory content/structure changes`;
}

if (consistencyFailed) {
  console.log(`⚠ report consistency: ${result.reportConsistency.reason} — not a clean no-change (fail closed)`);
}
console.log(summaryLine());
console.log(`report: ${result.reportMdPath}`);
if (includeContent && contentChanges > 0) {
  console.log(
    result.comparison?.reviewableCounts.dom > 0
      ? `📝 ${contentChanges} content/structure change(s) — visible element additions/removals require review`
      : `📝 ${contentChanges} advisory content change(s) — does not affect the exit code`,
  );
}

// Exit 1 when there is anything to review or any evidence that cannot certify.
const armedFailure = (audit, keys) => Boolean(audit?.armed) && keys.some((key) => (audit[key]?.length ?? 0) > 0);
const clean =
  (result.reach?.blocking ?? 0) === 0 &&
  changedSurfaces === 0 &&
  oneSidedSurfaces === 0 &&
  !consistencyFailed &&
  headOnlyVolatile.length === 0 &&
  baseOnlyVolatile.length === 0 &&
  result.comparison?.blocksCertification !== true &&
  result.comparison?.hasReviewableEvidence !== true &&
  !armedFailure(result.legacyPairs, ['undeclared', 'staleAcknowledgements']) &&
  !armedFailure(result.criticalStates, ['failing', 'unresolved', 'contradictory']) &&
  !sourceBindingFailed;
// After the report work, exit by draining rather than process.exit(), which can deadlock.
exitWhenDrained(clean ? 0 : 1);
