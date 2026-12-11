#!/usr/bin/env node
// Install, scaffold, and verify StyleProof in one command: detect the package
// manager, install styleproof + Playwright + Chromium, run styleproof-init, then
// verify the generated files against this release.
import fs from 'node:fs';
import { workspaceFor } from './init/workspace.mjs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveSpawnPlan } from './platform-command.mjs';
import { detectPackageManager } from './package-manager.mjs';
import { binDir, defineCli, errorMessage, exitWhenDrained, fail } from './cli.mjs';

const NAME = 'styleproof setup';
const manifest = JSON.parse(fs.readFileSync(path.join(binDir, '..', 'package.json'), 'utf8'));
const version = manifest.version;
const cli = defineCli({
  name: NAME,
  alias: 'setup',
  usage: [`${NAME} [options]`],
  flags: {
    'project-dir': { value: 'path', help: 'consumer project root', default: '.' },
    dir: { value: 'path', help: 'capture spec path inside the project (default: e2e/styleproof.spec.ts)' },
    'base-url': { value: 'url', help: 'application URL (default: http://localhost:3000)' },
    'server-command': { value: 'command', help: 'explicit production build/serve command' },
    'external-server': { help: 'do not manage a server; BASE_URL must already be available' },
    storybook: { help: 'the interface is a Storybook: capture every story in its static build, not app pages' },
    force: { help: 'overwrite the existing capture spec' },
    workflow: {
      value: 'mode',
      help: "two-job (default for a new install) | single | split — a read-only capture job plus a report job that never runs the pull request's code, one in-job workflow, or the fork-safe two-stage layout",
    },
    storage: {
      value: 'mode',
      help: 'release (default for a new two-job install) | artifact | branch — no map-store branch (release also shows the before and after in the PR comment; artifact is the default with --workflow single or split), or the styleproof-maps cache that CI publishes',
    },
    mode: { value: 'gate', help: 'advisory (default) | certify | review-gate' },
    'skip-install': { help: 'do not add StyleProof and Playwright to the project' },
    'skip-browser': { help: 'do not install Playwright Chromium' },
    'dry-run': { help: 'print the exact plan without running commands or writing files' },
  },
  notes: [
    'Default workflow:',
    '  1. detect npm, pnpm, Yarn, or Bun from the lockfile',
    `  2. install styleproof@${version} and @playwright/test`,
    '  3. install Chromium',
    '  4. scaffold the capture spec and one StyleProof workflow',
    '  5. verify generated files against this release',
    '',
    'Setup proves installation and scaffold integrity. Full certification still requires',
    'an asserted expected inventory and proven deterministic capture evidence.',
  ],
});

const { opts } = cli.parse();
const dryRun = Boolean(opts['dry-run']);
// Flags forwarded to styleproof-init; the check pass only takes the server-contract ones.
const forward = (keys) =>
  keys.flatMap((key) =>
    opts[key] === undefined || opts[key] === false ? [] : opts[key] === true ? [`--${key}`] : [`--${key}=${opts[key]}`],
  );
const checkArgs = forward(['dir', 'base-url', 'server-command', 'external-server', 'storybook']);
const initArgs = [...checkArgs, ...forward(['force', 'workflow', 'storage', 'mode'])];

const cwd = path.resolve(process.cwd(), opts['project-dir']);
if (!fs.existsSync(path.join(cwd, 'package.json')))
  fail(NAME, `package.json was not found in project directory ${cwd}`);
if (dryRun) process.stdout.write(`Project: ${cwd}\n`);

// Validate the server contract before installing or scaffolding (also under --dry-run).
const init = path.join(binDir, 'styleproof-init.mjs');
const preflight = spawnSync(process.execPath, [init, ...initArgs, '--validate-server'], { cwd, encoding: 'utf8' });
if (preflight.error) fail(NAME, `server validation failed: ${preflight.error.message}`, 5);
if (preflight.status !== 0) {
  process.stderr.write(preflight.stderr);
  process.exit(preflight.status ?? 5);
}

if (dryRun && preflight.stderr) process.stderr.write(preflight.stderr);
let manager;
try {
  manager = detectPackageManager(workspaceFor(cwd).root);
} catch (error) {
  fail(NAME, errorMessage(error));
}
// The Playwright floor is the peer range, so setup can never install a version the capture path rejects.
const project = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
const hasPlaywright = ['devDependencies', 'dependencies', 'optionalDependencies'].some(
  (key) => project[key]?.['@playwright/test'] !== undefined,
);
const packages = [`styleproof@${version}`];
if (!hasPlaywright) packages.push(`@playwright/test@${manifest.peerDependencies['@playwright/test']}`);
// [install verb, dev flag, [browser-install command, leading args]] per package manager.
const PLANS = {
  npm: ['install', '--save-dev', ['npm', ['exec']]],
  pnpm: ['add', '--save-dev', ['pnpm', ['exec']]],
  yarn: ['add', '--dev', ['yarn', ['exec']]],
  bun: ['add', '--dev', ['bunx', []]],
};
const [installVerb, devFlag, [browserCommand, browserPrefix]] = PLANS[manager];

const quote = (arg) => {
  if (/^[a-zA-Z0-9_./@:=,+-]+$/.test(arg)) return arg;
  const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
  return arg.slice(0, eq + 1) + "'" + arg.slice(eq + 1).replaceAll("'", "'\\''") + "'";
};
const printable = (command, args) => [command, ...args.map(quote)].join(' ');

/** Run one step; returns its exit status (0 under --dry-run, which only prints it). */
function run(command, args, label, display = printable(command, args)) {
  if (dryRun) {
    process.stdout.write(`${display}\n`);
    return 0;
  }
  process.stdout.write(`\nStyleProof: ${label}\n`);
  let plan;
  try {
    plan = resolveSpawnPlan(command, args);
  } catch (error) {
    fail(NAME, `${label} failed: ${errorMessage(error)}`, 5);
  }
  const result = spawnSync(plan.file, plan.args, { ...plan.options, cwd, stdio: 'inherit' });
  if (result.error) fail(NAME, `${label} failed: ${result.error.message}`, 5);
  return result.status ?? 5;
}

// The first failing step's status ends setup.
let status = 0;
if (!opts['skip-install'])
  status = run(manager, [installVerb, devFlag, ...packages], `installing dependencies with ${manager}`);
if (status === 0 && !opts['skip-browser'])
  status = run(browserCommand, [...browserPrefix, 'playwright', 'install', 'chromium'], 'installing Chromium');
if (status === 0)
  status = run(process.execPath, [init, ...initArgs], 'scaffolding project', printable('styleproof-init', initArgs));
if (status === 0)
  status = run(
    process.execPath,
    [init, ...checkArgs, '--check'],
    'verifying scaffold',
    printable('styleproof-init', [...checkArgs, '--check']),
  );

if (status === 0 && !dryRun) {
  process.stdout.write(
    '\nStyleProof setup complete. Next: run `styleproof capture`, then declare expected surfaces before treating evidence as certified.\n',
  );
}
// After the install and scaffold work, exit by draining rather than process.exit(), which can deadlock.
exitWhenDrained(status);
