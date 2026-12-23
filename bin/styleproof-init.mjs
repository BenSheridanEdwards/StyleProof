#!/usr/bin/env node
// Scaffold StyleProof into a project: spec, Playwright config, styleproof.config.ts,
// and CI workflow(s). User-owned files are
// never overwritten without --force; machine-owned files are refreshed by --upgrade
// and audited by --check. Exit 0 = done, 1 = --check found drift, 2 = usage error.
import fs from 'node:fs';
import { workspaceFor, packageWorkflow } from './init/workspace.mjs';
import path from 'node:path';
// Leaf modules only: init must never load the capture graph.
import { discoverNextRoutes } from '../dist/routes.js';
import { discoverComponentFiles } from '../dist/components.js';
import { validateComponentManifest } from '../dist/component-manifest.js';
import { loadStyleProofConfig } from '../dist/config.js';
import { decodeSpecPathEnv, encodeSpecPath, validateRepoRelativeSpecPath } from './spec-path-env.mjs';
import { detectPackageManager } from './package-manager.mjs';
import { defineCli, errorMessage, fail, gitOutput } from './cli.mjs';
import { ensureGitignoreLines, generatedPathState, readRegularTextFile, writeFileSafe } from './init/files.mjs';
import { findStyleProofHooks, reportObsoleteHooks, retireObsoleteHooks } from './init/obsolete-hooks.mjs';
import { advisoryBlockingLine, pageListStepLines } from './init/page-list-step.mjs';
import {
  APPROVE_WORKFLOW,
  PACKAGE_MANAGERS,
  ciWorkflow,
  lintArtifactsTemplate,
  playwrightConfigTemplate,
  portFromBaseUrl,
  reportWorkflow,
  specTemplate,
  storybookServerCommand,
  storybookSpecTemplate,
  styleproofConfigTemplate,
} from './init/templates.mjs';

const NAME = 'styleproof-init';
const DEFAULT_SPEC_PATH = 'e2e/styleproof.spec.ts';
const AXES = {
  workflow: ['two-job', 'single', 'split'],
  storage: ['artifact', 'branch', 'release'],
  gate: ['advisory', 'certify', 'review-gate'],
};

const cli = defineCli({
  name: NAME,
  alias: 'init',
  usage: [`${NAME} [options]`],
  flags: {
    dir: { value: 'path', help: `spec output path (default: ${DEFAULT_SPEC_PATH})` },
    'base-url': { value: 'url', help: 'application URL', default: 'http://localhost:3000' },
    'server-command': { value: 'command', help: 'explicit production build/serve command' },
    'external-server': { help: 'do not manage a server; BASE_URL must already be available' },
    'validate-server': { help: 'only validate the server contract, then exit' },
    storybook: {
      help: 'the interface is a Storybook: capture every story in its static build (storybook build), not app pages',
    },
    manifest: { value: 'path', help: 'write a typed starter component manifest' },
    'component-roots': { value: 'dirs', repeat: true, help: 'comma-separated component roots' },
    force: { help: 'overwrite the spec if it already exists' },
    workflow: {
      value: 'layout',
      help: "two-job (default for a new install): a read-only job captures, a second job that never runs the pull request's code reports. single: one job captures, diffs, and reports. split: untrusted read-only capture workflow + trusted workflow_run report stage — required when fork or Dependabot pull requests must publish",
    },
    storage: {
      value: 'mode',
      help: "release (default for a new two-job install): maps live and die in the run, and the pull request comment shows each change's before and after, kept on one shared pre-release of the project; it needs contents: write, which --workflow single gives to the job that runs the pull request's code. artifact (default with --workflow single or split): the same without the images in the comment. branch: cache maps on the styleproof-maps branch and publish default-branch maps from CI",
    },
    mode: {
      value: 'gate',
      help: 'advisory (default): report but never block. certify: fail on any style diff. review-gate: red status until a reviewer approves (adds the approval caller workflow)',
    },
    hook: { help: 'removed in 8.0.0: StyleProof runs in CI; --upgrade removes an old hook' },
    upgrade: {
      help: "refresh every machine-owned generated file to this release's templates; never touches the spec or playwright config",
    },
    check: { help: 'report drift between the machine-owned files and this release; exit 1 if any differ' },
  },
  notes: [
    '--upgrade/--check interpolate the spec path into the templates: pass the same',
    '--dir you scaffolded with if your spec is not at the default location.',
    '',
    'What it writes:',
    '  - the spec at --dir (routes-aware in a Next.js app, every story with --storybook, crawl-by-default elsewhere)',
    '  - playwright.styleproof.config.ts, a dedicated production-build Playwright config',
    '  - styleproof.config.ts and .github/workflows/styleproof.yml',
    '  - with --workflow split: the trusted styleproof-report.yml stage',
    '  - a new install with no --workflow or --storage gets --workflow two-job --storage release',
    '  - with --mode review-gate: styleproof-approve.yml (active once merged to your default branch)',
    '  - with --storage branch: a publish-base job that publishes default-branch maps',
    '  - with --manifest + --component-roots: a typed starter component manifest',
    '',
    'To capture and diff locally:',
    '  npx styleproof capture   # this commit → the local map cache',
    '  npx styleproof compare   # compare cached base/head maps by commit SHA',
  ],
});

const { opts } = cli.parse();
const force = Boolean(opts.force);
const storybook = Boolean(opts.storybook);
// Point at the flag, never switch mode unasked; stderr keeps every generated file and stdout as before.
if (!storybook && !opts.check && !opts.upgrade && fs.statSync('.storybook', { throwIfNoEntry: false })?.isDirectory())
  console.error(
    `${NAME}: found a .storybook folder; to capture every story instead of app pages, rerun with --storybook`,
  );
const baseUrl = opts['base-url'];
let serverCommand = opts['server-command'];
let externalServer = Boolean(opts['external-server']);

// Server contract: flag > env (set by the generated workflow) > inference.
if (serverCommand === undefined && !externalServer) {
  const serverMode = process.env.STYLEPROOF_SERVER_MODE;
  if (serverMode === 'external') externalServer = true;
  else if (serverMode === 'custom')
    serverCommand = Buffer.from(process.env.STYLEPROOF_SERVER_COMMAND_B64 ?? '', 'base64').toString('utf8');
}
if (serverCommand !== undefined && (!serverCommand.trim() || serverCommand.includes('\0')))
  fail(NAME, '--server-command requires a non-empty command without NUL bytes');
if (serverCommand !== undefined && externalServer)
  fail(NAME, '--server-command and --external-server are mutually exclusive');

const componentRoots = opts['component-roots'].flatMap((roots) => roots.split(','));
let manifestPath = opts.manifest;
if (Boolean(manifestPath) !== Boolean(componentRoots.length))
  fail(NAME, '--manifest and --component-roots must be provided together');
if (manifestPath) {
  try {
    manifestPath = validateRepoRelativeSpecPath(manifestPath);
    componentRoots.forEach((root, i) => (componentRoots[i] = validateRepoRelativeSpecPath(root.trim())));
  } catch (error) {
    fail(NAME, `invalid component manifest input: ${errorMessage(error)}`);
  }
}

// Spec path: flag > styleproof.config > the workflow-encoded env > default.
function configuredSpecPath() {
  try {
    return loadStyleProofConfig().spec;
  } catch (error) {
    const message = errorMessage(error);
    const unloadable =
      error?.code === 'STYLEPROOF_UNLOADABLE_TS' || /could not be evaluated|cannot evaluate/i.test(message);
    return unloadable ? undefined : fail(NAME, message);
  }
}
let specPath;
try {
  specPath = validateRepoRelativeSpecPath(opts.dir ?? configuredSpecPath() ?? decodeSpecPathEnv() ?? DEFAULT_SPEC_PATH);
} catch (error) {
  console.error(`--dir ${errorMessage(error)}`);
  process.exit(2);
}

if (opts.hook)
  fail(
    NAME,
    'The pre-push hook was removed in 8.0.0. StyleProof runs in CI. Run `styleproof-init --upgrade` to remove an old hook.',
  );
// Storybook mode on an existing install: the capture file, server command and workflow must change
// together, so refuse rather than leave a workflow serving Storybook beside a spec that crawls the app.
const usesStorybook = (source) => /^\s*(?:\.\.\.)?storybookSurfaces\s*\(/m.test(source ?? '');
const workspace = workspaceFor(process.cwd());
const workflowFile = (name) => (workspace.project ? path.join(workspace.root, name) : name);
const CI_PATH = workflowFile('.github/workflows/styleproof.yml');
const existingSpec = readRegularTextFile(specPath);
const existingInstall =
  existingSpec !== undefined ||
  readRegularTextFile('playwright.styleproof.config.ts') !== undefined ||
  readRegularTextFile(CI_PATH, workspace.root)?.includes('# styleproof-scaffold:');
if (storybook && !opts.check && existingInstall && !usesStorybook(existingSpec) && (opts.upgrade || !force))
  fail(
    NAME,
    `Storybook mode was not applied: ${specPath} is not a Storybook capture file, so nothing was written.\n` +
      `Next: rerun with --storybook --force to replace ${specPath} and playwright.styleproof.config.ts, ` +
      'then run styleproof-init --upgrade --storybook to update the workflow.',
  );
// A Storybook install stays one: --upgrade or --check without --storybook keeps the server command
// its workflow records instead of inferring the app's. When the workflow records none, stop.
if (
  (opts.upgrade || opts.check) &&
  !storybook &&
  serverCommand === undefined &&
  !externalServer &&
  usesStorybook(existingSpec)
) {
  const workflow = readRegularTextFile(CI_PATH, workspace.root) ?? '';
  const mode = /^\s*STYLEPROOF_SERVER_MODE: (\S+)\s*$/m.exec(workflow)?.[1];
  const encoded = /^\s*STYLEPROOF_SERVER_COMMAND_B64: (\S+)\s*$/m.exec(workflow)?.[1];
  if (mode === 'external') externalServer = true;
  else if (mode === 'custom' && encoded) serverCommand = Buffer.from(encoded, 'base64').toString('utf8');
  else
    fail(
      NAME,
      `${specPath} is a Storybook capture file, but .github/workflows/styleproof.yml records no Storybook server command, so nothing was written.\n` +
        'Next: rerun with --storybook (and the --base-url you installed with), or with --server-command.',
    );
}
let PM;
try {
  const manager = detectPackageManager(workspace.root, { allowMissingManifest: true });
  PM = PACKAGE_MANAGERS[manager];
  const manifest = path.join(workspace.root, 'package.json');
  if (manager === 'pnpm' && fs.existsSync(manifest) && !JSON.parse(fs.readFileSync(manifest, 'utf8')).packageManager) {
    // A frozen lockfile says nothing about which pnpm release produced it.
    PM = { ...PM, setup: PM.setup + '\n      - run: corepack install --global pnpm@11.7.0' };
    console.warn(NAME + ': CI uses pnpm@11.7.0. Set packageManager in the root package.json to pin your own version.');
  }
  if (manager === 'npm' && !opts.check && gitOutput(['check-ignore', '--', 'package-lock.json'], workspace.root)) {
    fail(NAME, 'Git ignores package-lock.json. Remove the ignore rule and commit the lockfile so npm ci can run.');
  }
} catch (error) {
  fail(NAME, errorMessage(error));
}
// Storybook mode builds the static Storybook and serves it; an explicit server choice still wins.
if (storybook && serverCommand === undefined && !externalServer) {
  const pkg = fs.existsSync('package.json') ? JSON.parse(fs.readFileSync('package.json', 'utf8')) : {};
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (!deps.storybook && !fs.existsSync('.storybook') && (deps.histoire || deps['@ladle/react']))
    fail(
      NAME,
      'Found Histoire or Ladle. Remove --storybook and supply --server-command for the app, or configure Storybook first.',
    );
  if (deps['@storybook/angular'])
    console.warn(
      NAME +
        ': Angular projects may need --server-command to build and serve the static Storybook with the Angular CLI.',
    );
  serverCommand = storybookServerCommand(PM, portFromBaseUrl(baseUrl));
}

// Production server inference from package.json: first matching recipe wins.
const SERVER_RECIPES = [
  { when: (has) => has.tool('vite'), serve: (port) => PM.exec(`vite preview --host 127.0.0.1 --port ${port}`) },
  { when: (has) => has.tool('next') && !has.script('start'), serve: (port) => PM.exec(`next start -p ${port}`) },
  { when: (has) => has.script('start'), serve: () => PM.run('start') },
  { when: (has) => has.script('preview'), serve: () => PM.run('preview') },
];
function productionServerCommand() {
  if (externalServer) return undefined;
  if (serverCommand !== undefined) return serverCommand;
  let pkg = {};
  try {
    pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  } catch {
    /* no manifest: nothing to infer from */
  }
  const scriptText = (name) => (typeof pkg.scripts?.[name] === 'string' ? pkg.scripts[name] : '');
  const has = {
    script: (name) => scriptText(name).trim().length > 0,
    tool: (tool) =>
      Boolean(pkg.dependencies?.[tool] ?? pkg.devDependencies?.[tool]) ||
      scriptText('dev').includes(tool) ||
      scriptText('build').includes(tool),
  };
  const recipe = SERVER_RECIPES.find(({ when }) => when(has));
  if (!recipe) return undefined;
  const port = new URL(baseUrl).port || (baseUrl.startsWith('https:') ? '443' : '80');
  return `${has.script('build') ? `${PM.run('build')} && ` : ''}${recipe.serve(port)}`;
}
function productionServerOrExit() {
  const command = productionServerCommand();
  if (!externalServer && command === undefined)
    fail(
      NAME,
      'could not infer a production server command from Next.js, Vite, or package.json scripts.start/scripts.preview.\n' +
        'Next: pass --server-command "<build-and-serve command>", or --external-server when BASE_URL is managed separately.',
    );
  return command;
}
const selectedProductionServer = productionServerOrExit();

// Scaffold axes: explicit flags > an existing workflow's marker line > which marker-bearing files exist.
const REPORT_PATH = workflowFile('.github/workflows/styleproof-report.yml');
const APPROVE_PATH = workflowFile('.github/workflows/styleproof-approve.yml');
const LINT_ARTIFACTS_PATH = workflowFile('.github/workflows/styleproof-lint-artifacts.yml');
const MARKERS = {
  ci: '# StyleProof CI workflow',
  report: '# StyleProof report workflow',
  approve: '# StyleProof approval caller',
  lint: '# StyleProof map artifact lint',
};
const hasMarker = (file, marker) => Boolean(readRegularTextFile(file, workspace.root)?.includes(marker));
const BRANCH_NAME = '[A-Za-z0-9._/-]+';
const SCAFFOLD_MARKER_RE = new RegExp(
  `^# styleproof-scaffold: workflow=(two-job|single|split) storage=(artifact|branch|release) gate=(advisory|certify|review-gate)(?: branch=(${BRANCH_NAME}))?$`,
  'm',
);
const stripScaffoldMarker = (text) => text?.replace(/^# styleproof-scaffold:[^\n]*\n/m, '');

// A new install has no StyleProof workflow and no hook from before 8.0.0. It gets the two-job
// layout and, there, release storage (#1592); an existing install keeps what it has. Any one
// generated StyleProof workflow marks an install, so an owner-managed or deleted CI workflow
// beside the approval caller or the artifact lint still reads its axes as before.
const NEW_INSTALL = { workflow: 'two-job', gate: 'advisory' };
const newInstallStorage = (workflow) => (workflow === 'two-job' ? 'release' : 'artifact');

function inferScaffold() {
  for (const file of [CI_PATH, REPORT_PATH]) {
    const match = readRegularTextFile(file, workspace.root)?.match(SCAFFOLD_MARKER_RE);
    if (match) return { workflow: match[1], storage: match[2], gate: match[3], branch: match[4] };
  }
  const installed =
    hasMarker(CI_PATH, MARKERS.ci) ||
    hasMarker(REPORT_PATH, MARKERS.report) ||
    hasMarker(APPROVE_PATH, MARKERS.approve) ||
    hasMarker(LINT_ARTIFACTS_PATH, MARKERS.lint) ||
    findStyleProofHooks().some((hook) => hook.kind === 'generated');
  if (!installed) return { ...NEW_INSTALL, newInstall: true };
  return {
    workflow: hasMarker(REPORT_PATH, MARKERS.report) ? 'split' : 'single',
    // A hook from before 8.0.0 still marks a pre-v7 branch-storage scaffold.
    storage: findStyleProofHooks().some((hook) => hook.kind === 'generated') ? 'branch' : 'artifact',
    gate: hasMarker(APPROVE_PATH, MARKERS.approve) ? 'review-gate' : 'advisory',
  };
}
const inferred = inferScaffold();
const axis = (name, flag) => {
  const value = opts[flag];
  if (value === undefined) return inferred[name];
  if (!AXES[name].includes(value)) fail(NAME, `--${flag} must be one of: ${AXES[name].join(', ')}`);
  return value;
};
// The remote's default branch, else main. Only a name safe inside YAML quotes is used.
function defaultBranch() {
  const remoteHead = gitOutput(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])?.replace(
    /^origin\//,
    '',
  );
  return remoteHead && new RegExp(`^${BRANCH_NAME}$`).test(remoteHead) ? remoteHead : 'main';
}
if (inferred.newInstall) inferred.storage = newInstallStorage(axis('workflow', 'workflow'));
const scaffold = {
  workflow: axis('workflow', 'workflow'),
  storage: axis('storage', 'storage'),
  gate: axis('gate', 'mode'),
  branch: inferred.branch ?? defaultBranch(),
};

const templates = {
  PM,
  scaffold,
  encodedSpecPath: encodeSpecPath(specPath),
  serverMode: externalServer ? 'external' : serverCommand === undefined ? 'infer' : 'custom',
  encodedServerCommand: serverCommand === undefined ? '' : Buffer.from(serverCommand, 'utf8').toString('base64'),
};

// Machine-owned files are derived from this release plus init's inputs, so --upgrade may
// rewrite them and --check can diff them. The spec and playwright config are user-owned.
function machineOwnedFiles() {
  const lint = lintArtifactsTemplate();
  return [
    { file: CI_PATH, contents: packageWorkflow(ciWorkflow(templates), workspace.project), marker: MARKERS.ci },
    scaffold.workflow === 'split' && {
      file: REPORT_PATH,
      contents: packageWorkflow(reportWorkflow(templates), workspace.project),
      marker: MARKERS.report,
    },
    scaffold.gate === 'review-gate' && { file: APPROVE_PATH, contents: APPROVE_WORKFLOW, marker: MARKERS.approve },
    lint !== undefined && { file: LINT_ARTIFACTS_PATH, contents: lint, marker: MARKERS.lint },
  ].filter(Boolean);
}
const isManaged = (entry, existing) => existing !== undefined && existing.includes(entry.marker);

/** missing | unmanaged | stale | current, against this release's template. */
function ownedFileState(entry) {
  if (generatedPathState(entry.file, workspace.root).kind === 'missing') return 'missing';
  const existing = readRegularTextFile(entry.file, workspace.root);
  if (!isManaged(entry, existing)) return 'unmanaged';
  return stripScaffoldMarker(existing) === stripScaffoldMarker(entry.contents) ? 'current' : 'stale';
}

if (opts.check) {
  const owned = machineOwnedFiles();
  const CHECK_LINE = {
    missing: (file) => `missing  ${file}`,
    unmanaged: (file) => `unmanaged ${file} (left to the repository owner)`,
    stale: (file) => `stale    ${file}`,
    current: (file) => `current  ${file}`,
  };
  let stale = 0;
  for (const entry of owned) {
    const state = ownedFileState(entry);
    console.log(CHECK_LINE[state](entry.file));
    if (state === 'missing' || state === 'stale') stale++;
  }
  stale += reportObsoleteHooks();
  for (const line of pageListStepLines(
    specPath,
    readRegularTextFile(specPath),
    scaffold.gate,
    advisoryBlockingLine(process.cwd()),
  ))
    console.log(line);
  if (stale) {
    console.log(
      `\n${stale} machine-owned file(s) differ from this styleproof release — run: styleproof-init --upgrade`,
    );
    process.exit(1);
  }
  console.log('\nall machine-owned files match this styleproof release');
  process.exit(0);
}

if (opts.upgrade) {
  const owned = machineOwnedFiles();
  // Only byte-identical files count as current: rewriting an unmarked pre-v7 file
  // records its inferred axes, which the retired hook no longer signals.
  for (const entry of owned) {
    const state = ownedFileState(entry);
    if (state === 'unmanaged') {
      console.log(
        `unmanaged ${entry.file} (left unchanged; delete it and rerun --upgrade to adopt the packaged template)`,
      );
    } else if (readRegularTextFile(entry.file, workspace.root) === entry.contents) {
      console.log(`current   ${entry.file}`);
    } else {
      const wrote = writeFileSafe(entry.file, entry.contents, { force: true, root: workspace.root });
      if (wrote.wrote) console.log(`${wrote.exists ? 'refreshed' : 'created'} ${entry.file}`);
      else console.log(`unmanaged ${entry.file} (left unchanged; destination is not a regular file)`);
    }
  }
  retireObsoleteHooks();
  console.log('\nmachine-owned files now match this styleproof release (spec and playwright config untouched)');
  for (const line of pageListStepLines(
    specPath,
    readRegularTextFile(specPath),
    scaffold.gate,
    advisoryBlockingLine(process.cwd()),
  ))
    console.log(line);
  process.exit(0);
}

// An axis flag that differs from the generated workflow would add that axis's files beside
// a workflow still running the old one; only --upgrade rewrites the workflow, so stop first.
const switching = [
  ['workflow', 'workflow'],
  ['storage', 'storage'],
  ['gate', 'mode'],
].filter(([name]) => scaffold[name] !== inferred[name]);
if (switching.length && hasMarker(CI_PATH, MARKERS.ci))
  fail(
    NAME,
    `${CI_PATH} records workflow=${inferred.workflow} storage=${inferred.storage} gate=${inferred.gate}; nothing was written.\n` +
      `Next: run ${NAME} --upgrade ${switching.map(([name, flag]) => `--${flag} ${scaffold[name]}`).join(' ')} to switch.`,
  );

if (opts['validate-server']) process.exit(0);

// Full scaffold; `touched` names exactly what init wrote.
const touched = [];
function scaffoldFile(file, contents, { force: f = false, note = '', forceHint = false, onWrite } = {}) {
  const result = writeFileSafe(file, contents, {
    force: f,
    root: path.isAbsolute(file) ? workspace.root : process.cwd(),
  });
  if (result.wrote) {
    touched.push(file);
    console.log(`${result.exists ? 'overwrote' : 'created'} ${file}${note ? ` (${note})` : ''}`);
    onWrite?.();
  } else if (result.unmanaged) {
    console.log(`unmanaged ${file} (left unchanged; generated destination is unsafe or non-regular)`);
  } else {
    console.log(`${file} already exists — left untouched${forceHint ? ' (use --force to overwrite)' : ''}`);
  }
}

if (manifestPath) {
  try {
    const discovered = discoverComponentFiles({ cwd: process.cwd(), roots: componentRoots });
    const manifest = validateComponentManifest(
      { version: 1, components: discovered.map((c) => ({ module: c.path, variants: [{ key: 'default' }] })) },
      { cwd: process.cwd() },
    );
    scaffoldFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, {
      force,
      note: `${discovered.length} component file(s)`,
      forceHint: true,
    });
  } catch (error) {
    fail(NAME, errorMessage(error));
  }
}

const routes = storybook ? [] : discoverNextRoutes(process.cwd());
const isNext = routes.length > 0;
scaffoldFile(specPath, storybook ? storybookSpecTemplate() : specTemplate(isNext), {
  force,
  forceHint: true,
  onWrite: () => {
    if (storybook) {
      console.log('  wrote a Storybook spec: every story in storybook-static/index.json is one surface,');
      console.log('  keyed by its story id (docs pages are left out; nothing to hand-list)');
    } else if (isNext) {
      const dynamic = routes.filter((r) => r.dynamic).length;
      console.log(
        `  detected ${routes.length} Next.js route(s) — wired surfaces + the \`expected\` coverage guard to them` +
          (dynamic ? ` (${dynamic} dynamic route(s) excluded pending a concrete param)` : ''),
      );
    } else {
      console.log('  no Next.js routes detected — wrote a crawl-by-default spec that captures every');
      console.log('  surface your nav links to from / (nothing to hand-list; the inventory guard is on)');
    }
  },
});

scaffoldFile(
  'playwright.styleproof.config.ts',
  playwrightConfigTemplate({ specPath, baseUrl, command: selectedProductionServer, storybook }),
  {
    force,
    note: 'dedicated StyleProof capture config',
    forceHint: true,
  },
);
if (fs.existsSync('playwright.config.ts') || fs.existsSync('playwright.config.js'))
  console.log(
    'app playwright.config exists — left untouched; styleproof-map uses playwright.styleproof.config.ts by default',
  );
// Ancestor-reuse roots, written for both storage modes: reuse only runs with branch
// storage, but the config is user-owned and never re-scaffolded, so a later switch to
// --storage branch keeps accurate roots. Source dirs (app/pages: Next.js routers;
// components/lib: root-level UI code; styles/public: global CSS and rendered assets),
// root CSS-tool and framework/bundler configs (they change compiled output), root
// compiler/transpiler configs (tsconfig.json, tsconfig.*.json, jsconfig.json:
// path aliases and JSX settings; babel.config.*, .babelrc*; .browserslistrc:
// autoprefixed CSS), root build inputs (.gitignore: Tailwind v4 class sources; .npmrc,
// Dockerfile, .dockerignore: install and build), root stylesheets, and a Vite-style
// index.html. Roots match a directory prefix or an exact file path, so config files
// work as roots. Roots decide baseline correctness, so init
// fails safe and writes no roots (every changed path counts) when it cannot bound the
// render inputs: in a workspace monorepo, whose shared packages it cannot bound; below the
// git repository root, where sibling inputs outside the cwd cannot be bounded; or when
// any top-level entry is neither a detected root nor known not to affect rendering.
// Symlinks and submodules are never classified, even when git ignores them: their content
// lives elsewhere. One anywhere below a detected root directory (a symlink or a .git
// entry) also means no roots.
// Markers are searched from the cwd up to the git repository root (the filesystem root
// outside git), so init inside a workspace package finds them.
const ANCESTOR_ROOT_DIRS = ['src', 'app', 'pages', 'styles', 'public', 'components', 'lib'];
const ANCESTOR_ROOT_FILE =
  /^(?:(?:tailwind|postcss|next|vite|svelte|astro|nuxt|remix|webpack)\.config\.[cm]?[jt]s|tsconfig(?:\..+)?\.json|jsconfig\.json|babel\.config\.(?:[cm]?[jt]s|json)|\.babelrc(?:\.(?:[cm]?[jt]s|json))?|\.browserslistrc|\.gitignore|\.npmrc|Dockerfile|\.dockerignore|.+\.(?:css|scss|sass|less)|index\.html)$/s;
// Top-level entries known not to affect rendering. Keep this conservative: a name left
// out only costs reuse, a wrong name here lets a stale baseline through. .env* is
// deliberately absent: env can change rendering. So are docs/test dirs and Markdown: an
// app can import a stylesheet from docs/ or e2e/, or render a README. Every manifest and
// lockfile here is one the runtime counts as always relevant (src/ancestor-baseline.ts).
// Generated output dirs (coverage, test reports, .styleproof) are absent too: when not
// gitignored they can hold an imported file, and when gitignored they are never classified.
// File names are exact (no wildcard suffix), so an importable near-miss such as
// styleproof.config.tokens.json stays unclassified.
// Assumed: the app never imports from these VCS/CI/editor tooling dirs.
const NON_RENDER_DIRS = new Set(['.git', '.github', '.gitlab', '.vscode', '.idea', '.husky', '.changeset']);
const NON_RENDER_FILE =
  /^(?:styleproof\.config\.(?:ts|mjs|js|json)|playwright(?:\.styleproof)?\.config\.[cm]?[jt]s|package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|\.gitattributes|\.editorconfig|\.nvmrc|\.node-version|(?:eslint|prettier|stylelint|commitlint|vitest|jest)\.config\.[cm]?[jt]s|\.(?:eslintrc|stylelintrc|lintstagedrc)(?:\.(?:json|ya?ml|[cm]?js))?|\.prettierrc(?:\.(?:json5?|ya?ml|[cm]?js|toml))?|\.eslintignore|\.prettierignore|next-env\.d\.ts)$/;
// The spec's top-level entry: its own directory (always capture-relevant) or the spec file.
const specEntry = specPath.split('/').length <= 2 ? specPath.split('/')[0] : undefined;
// The entries git would see (tracked plus untracked-not-ignored), else the directory listing.
function topLevelEntries() {
  const listed = gitOutput(['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  const names =
    listed === undefined
      ? fs.readdirSync('.').filter((name) => name !== 'node_modules' && name !== '.git')
      : listed.split('\0').map((file) => file.split('/')[0]);
  return [...new Set(names)].filter(Boolean).sort();
}
const WORKSPACE_MARKERS = ['pnpm-workspace.yaml', 'lerna.json', 'nx.json', 'turbo.json'];
const isDirectory = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() ?? false;
function workspaceMarkerIn(dir) {
  try {
    if (JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).workspaces)
      return 'package.json "workspaces"';
  } catch {
    /* no or unreadable manifest: fall through to the marker files */
  }
  return WORKSPACE_MARKERS.find((file) => fs.existsSync(path.join(dir, file)));
}
const realCwd = fs.realpathSync(process.cwd());
const gitRoot = gitOutput(['rev-parse', '--show-toplevel']);
const realGitRoot = gitRoot === undefined ? undefined : fs.realpathSync(gitRoot);
function workspaceMarker() {
  for (let dir = realCwd; ; dir = path.dirname(dir)) {
    const marker = workspaceMarkerIn(dir);
    if (marker) return dir === realCwd ? marker : `${marker} at ${path.relative(realCwd, dir)}`;
    if (dir === realGitRoot || dir === path.dirname(dir)) return undefined;
  }
}
const ancestorWorkspace = workspaceMarker();
const belowGitRoot = realGitRoot !== undefined && realGitRoot !== realCwd;
const skipRoots = Boolean(ancestorWorkspace) || belowGitRoot;
// Gitlinks (submodules, mode 160000) in the index, whether or not they are checked out.
const gitlinks = new Set(
  (gitOutput(['ls-files', '-s', '-z']) ?? '')
    .split('\0')
    .filter((record) => record.startsWith('160000 '))
    .map((record) => record.slice(record.indexOf('\t') + 1).split('/')[0]),
);
// A symlink or submodule (gitlink, or a directory holding its own .git) points at content
// outside this tree, so it is never a detected root nor known not to render.
const isOpaque = (name) =>
  fs.lstatSync(name, { throwIfNoEntry: false })?.isSymbolicLink() ||
  gitlinks.has(name) ||
  (isDirectory(name) && fs.lstatSync(path.join(name, '.git'), { throwIfNoEntry: false }) !== undefined);
// Recognised root names, opaque or not: an opaque one means no roots even when git ignores it.
const rootCandidates = skipRoots
  ? []
  : [
      ...ANCESTOR_ROOT_DIRS.filter((name) => isDirectory(name) || isOpaque(name)),
      ...fs
        .readdirSync('.', { withFileTypes: true })
        .filter((entry) => ANCESTOR_ROOT_FILE.test(entry.name))
        .map((entry) => entry.name)
        .sort(),
    ];
const detectedRoots = rootCandidates.filter(
  (name) => !isOpaque(name) && (ANCESTOR_ROOT_DIRS.includes(name) || fs.lstatSync(name).isFile()),
);
// The first symlink or .git entry below a root directory (Dirents are lstat-based, so links
// are never followed): its content lives elsewhere, so the root does not bound it.
function opaqueDescendant(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const child = `${dir}/${entry.name}`;
    if (entry.isSymbolicLink() || entry.name === '.git') return child;
    const found = entry.isDirectory() ? opaqueDescendant(child) : undefined;
    if (found) return found;
  }
  return undefined;
}
const unclassifiedEntries = skipRoots
  ? []
  : [
      ...new Set([
        ...topLevelEntries().filter(
          (name) =>
            isOpaque(name) ||
            (!detectedRoots.includes(name) &&
              name !== specEntry &&
              !(isDirectory(name) ? NON_RENDER_DIRS.has(name) : NON_RENDER_FILE.test(name))),
        ),
        ...rootCandidates.filter(isOpaque),
        ...detectedRoots.filter(isDirectory).map(opaqueDescendant).filter(Boolean),
      ]),
    ];
// Init writes .gitignore below even when none exists yet, so it is always a root.
const ancestorRoots =
  unclassifiedEntries.length || !detectedRoots.length ? [] : [...new Set([...detectedRoots, '.gitignore'])];
scaffoldFile(
  'styleproof.config.ts',
  styleproofConfigTemplate(ancestorRoots, ancestorWorkspace, unclassifiedEntries, belowGitRoot, scaffold.gate),
  {
    note: 'typed config with defineConfig()',
  },
);

// Current (.styleproof/) plus legacy map artifact patterns.
const gitignore = ensureGitignoreLines([
  '.styleproof/',
  'styleproof-audit.json',
  'stylemaps/',
  '__stylemaps__/',
  'test-results/',
  'playwright-report/',
  ...(storybook ? ['storybook-static/'] : []),
]);
if (gitignore.unmanaged)
  console.log('unmanaged .gitignore (left unchanged; generated destination is unsafe or non-regular)');
else if (gitignore.added.length) {
  touched.push('.gitignore');
  console.log(`updated .gitignore (${gitignore.added.join(', ')})`);
}

const CI_NOTE = {
  split: 'read-only StyleProof PR capture',
  single: 'one-job StyleProof PR gate',
  'two-job': 'two-job StyleProof PR gate',
};
scaffoldFile(CI_PATH, packageWorkflow(ciWorkflow(templates), workspace.project), { note: CI_NOTE[scaffold.workflow] });
if (scaffold.workflow === 'split')
  scaffoldFile(REPORT_PATH, packageWorkflow(reportWorkflow(templates), workspace.project), {
    note: 'trusted StyleProof report stage',
  });
if (scaffold.gate === 'review-gate')
  scaffoldFile(APPROVE_PATH, APPROVE_WORKFLOW, { note: 'approval gate — active once merged to your default branch' });
const lint = lintArtifactsTemplate();
if (lint !== undefined)
  scaffoldFile(LINT_ARTIFACTS_PATH, lint, { note: 'artifact-branch guard — fails PR if maps are committed' });

if (touched.length) {
  console.log(`\nstyleproof-init wrote only: ${touched.join(', ')}`);
  console.log(
    'The scaffold step leaves dependencies alone. The setup install step can update package.json and the lockfile.',
  );
}

const GATE_NOTE = {
  advisory:
    'reports but never blocks. When the signal proves out, switch with styleproof-init --upgrade --mode certify (or --mode review-gate).',
  // Split: the failing report job runs on the default branch, so the status is the gate (#937).
  certify:
    scaffold.workflow === 'split'
      ? 'sets a red StyleProof status on any style diff; a fork PR stays pending, since certify approves nothing.'
      : 'fails the job on any style diff.',
  'review-gate': 'sets a red status until a reviewer ticks "Approve all changes".',
};
const HOW = {
  split: [
    '  1. Merge this scaffold PR first. workflow_run report + approve only run from your',
    '     default branch — the first PR captures maps but cannot publish the trusted report',
    '     until styleproof-report.yml (and styleproof-approve.yml) are on default.',
    '  2. On later PRs, the read-only capture workflow installs and captures under',
    '     contents: read only, then uploads style maps as an artifact.',
    '  3. The trusted default-branch report workflow downloads that artifact, diffs,',
    '     comments, and sets status — without ever checking out PR-controlled code.',
  ],
  'two-job': [
    "  1. Two jobs per pull request: capture installs and runs the pull request's code",
    '     under a read-only token and uploads base and head maps as an artifact; report',
    '     downloads them, diffs, comments and sets status, and never checks out or runs',
    "     the repository's code. No second workflow, no map-store branch.",
    '  2. Forked and Dependabot pull requests get a read-only token and cannot publish;',
    '     if you accept them, switch with styleproof-init --upgrade --workflow split.',
  ],
  single: [
    '  1. One job per pull request: capture base and head maps in place, diff them,',
    '     and publish the report — no second workflow, no map-store branch.',
    '  2. Forked pull requests get a read-only token and cannot publish; if you accept',
    '     fork or Dependabot PRs, switch with styleproof-init --upgrade --workflow split.',
  ],
};
// With no layout flags and nothing else marking an install, an owner-managed CI workflow makes
// this read as a new install, so the inferred two-job layout is not the one in that file.
const ownCiWorkflow =
  inferred.newInstall &&
  [opts.workflow, opts.storage, opts.mode].every((flag) => flag === undefined) &&
  !touched.includes(CI_PATH) &&
  ownedFileState({ file: CI_PATH, marker: MARKERS.ci, contents: '' }) === 'unmanaged';
console.log('\nHow the gate works:');
for (const line of ownCiWorkflow
  ? [
      `  1. ${CI_PATH} is your own workflow (it has no StyleProof header), so it was left as it is`,
      '     and the gate runs the way that file says.',
    ]
  : HOW[scaffold.workflow])
  console.log(line);
if (scaffold.storage === 'branch') {
  console.log(`  publish-base publishes each commit pushed to '${scaffold.branch}' to styleproof-maps;`);
  console.log('  to use another default branch, edit branch= in the workflow marker and run --upgrade.');
  console.log('  Reports publish to the styleproof-reports branch — the comment links a rendered report.');
} else if (scaffold.storage === 'artifact') {
  console.log('  Reports upload as bounded-retention workflow artifacts — nothing enters git history.');
} else {
  console.log('  Reports upload as bounded-retention workflow artifacts.');
  // Only about a workflow this run wrote or found current, never an owner-managed one.
  const actionFile = scaffold.workflow === 'split' ? REPORT_PATH : CI_PATH;
  const entry = machineOwnedFiles().find((owned) => owned.file === actionFile);
  if (touched.includes(actionFile) || (entry && ownedFileState(entry) === 'current')) {
    console.log(
      '  The comment shows each change\'s before and after, kept on one "StyleProof report images" pre-release.',
    );
    if (scaffold.workflow === 'single')
      console.log(
        "  Its contents: write token is in the job that runs your pull requests' code; --workflow split keeps it in the report stage, which never runs that code.",
      );
  }
}
console.log(`  Gate mode: ${scaffold.gate} — ${GATE_NOTE[scaffold.gate]}`);
console.log('');
console.log('  Maps should NEVER be committed to a PR branch. They travel via the styleproof-maps');
console.log('  branch (--storage branch) or job-local dirs — committed maps bloat the repo and');
console.log('  force cross-PR rebases.');
if (!touched.length) console.log('\nnothing to write — project already scaffolded.');
// Last, so it is the one thing a user reads after the install (#1623).
for (const line of pageListStepLines(
  specPath,
  readRegularTextFile(specPath),
  scaffold.gate,
  advisoryBlockingLine(process.cwd()),
))
  console.log(line);
