/**
 * Pre-capture verification that the pinned Playwright browser build actually
 * exists on the host. A re-provisioned runner can come up with an empty
 * ms-playwright cache; without this preflight every capture dies minutes into
 * the run at `browserType.launch: Executable doesn't exist at …`. The driver
 * (bin/styleproof-ci.mjs) runs this BEFORE the first capture, self-heals a
 * missing build with one `playwright install`, and otherwise fails
 * immediately with the exact remedy command and the missing revision name.
 *
 * Everything decidable without side effects lives here so it is
 * unit-testable; the driver owns process work (spawning `playwright install`)
 * and logging.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { errorMessage as errorMessageText } from './util.js';

/** The browsers StyleProof captures can launch. Chromium is always required
 *  (the capture runner and crawl CLIs launch it); webkit only when the
 *  consumer's capture Playwright config asks for it. */
export type PreflightBrowserName = 'chromium' | 'webkit';

export type BrowserExecutableResolution =
  | {
      kind: 'resolved';
      executablePath: string;
      /** `used`: the path came from the playwright-core that `@playwright/test` loads, the copy
       *  `playwright install` and every capture use. `absent`: no `@playwright/test` is installed.
       *  `unloadable`: it is, but the playwright-core it loads could not be loaded
       *  (`testRunnerFailure` says why). The last two checked another copy, named in `checked`. */
      testRunner: TestRunnerUse;
      checked: string;
      testRunnerFailure?: string;
    }
  | { kind: 'unresolvable'; reason: string };

export type TestRunnerUse = 'used' | 'absent' | 'unloadable';

export type BrowserPreflightVerdict =
  | {
      status: 'verified';
      browserName: PreflightBrowserName;
      executablePath: string;
      revisionDirectory: string;
    }
  | {
      status: 'missing';
      browserName: PreflightBrowserName;
      executablePath: string;
      revisionDirectory: string;
    };

/** The capture-side Playwright configs, most specific first: styleproof-map
 *  prefers the dedicated `playwright.styleproof.config.ts` when it exists and
 *  otherwise lets Playwright pick up the repo's own config. */
const CAPTURE_PLAYWRIGHT_CONFIG_FILENAMES = [
  'playwright.styleproof.config.ts',
  'playwright.config.ts',
  'playwright.config.mts',
  'playwright.config.cts',
  'playwright.config.js',
  'playwright.config.mjs',
  'playwright.config.cjs',
];

/** Text of the capture Playwright config governing `cwd`, or undefined when
 *  no config file exists there. */
export function readCapturePlaywrightConfigText(cwd: string): string | undefined {
  for (const configFilename of CAPTURE_PLAYWRIGHT_CONFIG_FILENAMES) {
    const configPath = path.join(cwd, configFilename);
    if (fs.existsSync(configPath)) return fs.readFileSync(configPath, 'utf8');
  }
  return undefined;
}

/**
 * The browsers the preflight must verify, from the capture config's text.
 * Chromium always; webkit is added when the config mentions it (a deliberate
 * token-level detection — executing the consumer's config here would launch
 * arbitrary code before capture). A webkit project referenced only through a
 * device descriptor (e.g. `devices['Desktop Safari']` in a file that never
 * says "webkit") is not detected; such consumers keep installing webkit in
 * their own workflow, and the preflight says which browsers it checked.
 */
export function browsersRequiredByCaptureConfig(configText: string | undefined): PreflightBrowserName[] {
  if (configText !== undefined && /\bwebkit\b/i.test(configText)) return ['chromium', 'webkit'];
  return ['chromium'];
}

type PlaywrightBrowserTypeLike = { executablePath: () => string };

function browserTypeFromModule(
  playwrightModule: unknown,
  browserName: PreflightBrowserName,
): PlaywrightBrowserTypeLike | undefined {
  if (typeof playwrightModule !== 'object' || playwrightModule === null) return undefined;
  const candidate = (playwrightModule as Record<string, unknown>)[browserName];
  if (typeof candidate !== 'object' || candidate === null) return undefined;
  const executablePath = (candidate as Record<string, unknown>).executablePath;
  if (typeof executablePath !== 'function') return undefined;
  return candidate as PlaywrightBrowserTypeLike;
}

/** One resolution attempt against one Playwright package. */
function browserExecutableFromModule(
  consumerRequire: NodeJS.Require,
  playwrightModuleName: string,
  browserName: PreflightBrowserName,
): { executablePath: string } | { failure: string } {
  let playwrightModule: unknown;
  try {
    playwrightModule = consumerRequire(playwrightModuleName);
  } catch (error) {
    return { failure: `${playwrightModuleName}: ${errorMessageText(error)}` };
  }
  const browserType = browserTypeFromModule(playwrightModule, browserName);
  if (!browserType) {
    return { failure: `${playwrightModuleName}: no ${browserName} browser type with executablePath()` };
  }
  try {
    const executablePath = browserType.executablePath();
    if (typeof executablePath === 'string' && executablePath) return { executablePath };
    return { failure: `${playwrightModuleName}: executablePath() returned nothing for ${browserName}` };
  } catch (error) {
    return { failure: `${playwrightModuleName}: ${errorMessageText(error)}` };
  }
}

/**
 * The `require` that loads the playwright-core `@playwright/test` itself uses, or undefined
 * when the consumer has no `@playwright/test`. `playwright install` and every capture run
 * through `@playwright/test`; another package can pin an older playwright-core at the top
 * of node_modules, and that copy expects a browser build nothing installs.
 */
function testRunnerRequire(consumerRequire: NodeJS.Require): NodeJS.Require | undefined {
  let testPackageRequire: NodeJS.Require;
  try {
    testPackageRequire = createRequire(consumerRequire.resolve('@playwright/test/package.json'));
  } catch {
    return undefined;
  }
  try {
    return createRequire(testPackageRequire.resolve('playwright/package.json'));
  } catch {
    return testPackageRequire;
  }
}

/**
 * Resolve where the consumer's own pinned Playwright expects `browserName`'s
 * executable, via the documented `browserType.executablePath()` API — never a
 * hardcoded ms-playwright cache layout. Resolution starts from the playwright-core
 * that the consumer's `@playwright/test` loads (the copy that installs browsers and
 * captures); when that copy cannot be loaded it falls back to the consumer's own
 * `playwright-core` and `@playwright/test`, as before, so the revision matches the release the capture will
 * actually launch. Unresolvable is a soft verdict: the driver falls back to an
 * unconditional `playwright install` rather than failing a consumer whose
 * Playwright lives outside its node_modules.
 */
export function resolveBrowserExecutablePath(
  cwd: string,
  browserName: PreflightBrowserName,
  captureConfigText?: string,
): BrowserExecutableResolution {
  const consumerRequire = createRequire(path.join(path.resolve(cwd), 'package.json'));
  const runnerRequire = testRunnerRequire(consumerRequire);
  const attempts: [NodeJS.Require, string][] = [
    ...(runnerRequire ? ([[runnerRequire, 'playwright-core']] as [NodeJS.Require, string][]) : []),
    [consumerRequire, 'playwright-core'],
    [consumerRequire, '@playwright/test'],
  ];
  const resolutionFailures: string[] = [];
  for (const [attemptIndex, [moduleRequire, playwrightModuleName]] of attempts.entries()) {
    const attempt = browserExecutableFromModule(moduleRequire, playwrightModuleName, browserName);
    if ('failure' in attempt) {
      resolutionFailures.push(attempt.failure);
      continue;
    }
    const version = playwrightPackageVersion(moduleRequire, playwrightModuleName);
    const executablePath =
      browserName === 'chromium'
        ? chromiumBuildPathToVerify(attempt.executablePath, captureConfigText, version)
        : attempt.executablePath;
    if (!executablePath) {
      return { kind: 'unresolvable', reason: `unknown Chromium headless shell layout: ${attempt.executablePath}` };
    }
    const checked = `${playwrightModuleName}${version ? ` ${version}` : ''}`;
    return {
      kind: 'resolved',
      executablePath,
      checked,
      ...testRunnerUse(runnerRequire, attemptIndex, resolutionFailures),
    };
  }
  return { kind: 'unresolvable', reason: resolutionFailures.join('; ') };
}

/** Whether a resolution went through `@playwright/test`'s own copy, and if not, why not. */
function testRunnerUse(
  runnerRequire: NodeJS.Require | undefined,
  attemptIndex: number,
  resolutionFailures: string[],
): { testRunner: TestRunnerUse; testRunnerFailure?: string } {
  if (runnerRequire === undefined) return { testRunner: 'absent' };
  if (attemptIndex === 0) return { testRunner: 'used' };
  return { testRunner: 'unloadable', testRunnerFailure: resolutionFailures[0].split('\n')[0] };
}

/** The resolved Playwright package's version, or undefined when unreadable. */
function playwrightPackageVersion(consumerRequire: NodeJS.Require, playwrightModuleName: string): string | undefined {
  try {
    const { version } = consumerRequire(`${playwrightModuleName}/package.json`) as { version?: unknown };
    return typeof version === 'string' ? version : undefined;
  } catch {
    return undefined;
  }
}

/** Playwright 1.49 is the first release with a separate Chromium headless
 *  shell; earlier releases launch headless captures from the full build. */
function playwrightHasHeadlessShell(playwrightVersion: string | undefined): boolean {
  const release = /^(\d+)\.(\d+)\./.exec(playwrightVersion ?? '');
  if (!release) return false;
  const [major, minor] = [Number(release[1]), Number(release[2])];
  return major > 1 || (major === 1 && minor >= 49);
}

/** Capture config text that makes Playwright launch the full Chromium build
 *  instead of the headless shell (same token-level detection as webkit). */
const FULL_CHROMIUM_BUILD_CONFIG_PATTERN =
  /\bheadless["']?\s*:\s*false\b|\bchannel["']?\s*:\s*['"`](?:chromium|chrome-for-testing)['"`]/;

/** Shell paths corresponding to Playwright's legacy and Chrome for Testing layouts. */
const CHROMIUM_SHELL_EXECUTABLES: Record<string, string[]> = {
  'chrome-linux': ['chrome-linux', 'headless_shell'],
  'chrome-mac': ['chrome-mac', 'headless_shell'],
  'chrome-win': ['chrome-win', 'headless_shell.exe'],
  'chrome-linux64': ['chrome-headless-shell-linux64', 'chrome-headless-shell'],
  'chrome-mac-x64': ['chrome-headless-shell-mac-x64', 'chrome-headless-shell'],
  'chrome-mac-arm64': ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'],
  'chrome-win64': ['chrome-headless-shell-win64', 'chrome-headless-shell.exe'],
};

/**
 * `chromium.executablePath()` reports the full `chromium-<rev>` build, but from
 * Playwright 1.49 a headless launch with no channel — every StyleProof capture
 * by default — opens the sibling `chromium_headless_shell-<rev>` build (same
 * revision: Playwright's registry pins the shell to chromium's). Verify that
 * one by its executable and install marker, unless the capture config asks for
 * the full build. An earlier or unreadable Playwright version, or a path outside
 * the `chromium-<rev>` layout, is verified as-is.
 */
function chromiumBuildPathToVerify(
  fullBuildExecutablePath: string,
  captureConfigText: string | undefined,
  playwrightVersion: string | undefined,
): string | undefined {
  if (!playwrightHasHeadlessShell(playwrightVersion)) return fullBuildExecutablePath;
  if (FULL_CHROMIUM_BUILD_CONFIG_PATTERN.test(captureConfigText ?? '')) return fullBuildExecutablePath;
  const fullBuild = /^(.*[\\/])chromium-(\d+)[\\/]([^\\/]+)/.exec(fullBuildExecutablePath);
  if (!fullBuild) return fullBuildExecutablePath;
  const shellExecutable = CHROMIUM_SHELL_EXECUTABLES[fullBuild[3]];
  if (!shellExecutable) return undefined;
  return path.join(fullBuild[1], `chromium_headless_shell-${fullBuild[2]}`, ...shellExecutable);
}

/** The browser-build directory name a Playwright executable path pins (e.g.
 *  `chromium_headless_shell-1234`, `webkit-2092`) — the revision a remedy
 *  must name. Falls back to the executable's basename when no path segment
 *  looks like a revision directory. */
export function revisionDirectoryFromExecutablePath(executablePath: string): string {
  const segments = executablePath.split(/[\\/]/);
  for (let segmentIndex = segments.length - 1; segmentIndex >= 0; segmentIndex--) {
    if (/^[a-z][a-z_]*-\d+$/.test(segments[segmentIndex])) return segments[segmentIndex];
  }
  return path.basename(executablePath);
}

/**
 * The preflight verdict for one browser: `verified` when the executable the
 * pinned Playwright release expects actually exists, otherwise `missing` with
 * the missing revision name ({@link browserRemedyMessage} says what to do). `executableExists`
 * defaults to a real filesystem check (including the shell install marker)
 * and is injectable for tests.
 */
export function evaluateBrowserPreflight(
  browserName: PreflightBrowserName,
  executablePath: string,
  executableExists: boolean = fs.existsSync(executablePath) &&
    (!/[/\\]chromium_headless_shell-\d+[/\\]/.test(executablePath) ||
      fs.existsSync(path.join(path.dirname(path.dirname(executablePath)), 'INSTALLATION_COMPLETE'))),
): BrowserPreflightVerdict {
  const revisionDirectory = revisionDirectoryFromExecutablePath(executablePath);
  return { status: executableExists ? 'verified' : 'missing', browserName, executablePath, revisionDirectory };
}

/** The command that adds a dev dependency with each package manager `styleproof-ci` detects. */
const ADD_DEV_DEPENDENCY: Record<string, string> = {
  npm: 'npm install --save-dev',
  pnpm: 'pnpm add --save-dev',
  yarn: 'yarn add --dev',
  'yarn-berry': 'yarn add --dev',
  bun: 'bun add --dev',
};

/**
 * The line the driver stops on when a browser build the capture needs is still missing,
 * with a next step that fixes this case. `install-failed`: `playwright install` itself
 * failed (its own output is above in the log). `still-missing`: it succeeded, but the
 * build the check looks for is not there; when the check could not go through
 * `@playwright/test` (not installed, or installed but unloadable), the install and the check
 * may have used different Playwright copies.
 */
export function browserRemedyMessage(options: {
  cause: 'install-failed' | 'still-missing';
  missing: Pick<BrowserPreflightVerdict, 'revisionDirectory' | 'executablePath'>[];
  testRunner: TestRunnerUse;
  testRunnerFailure?: string;
  packageManager: string;
}): string {
  const revisions = options.missing.map((verdict) => verdict.revisionDirectory).join(', ');
  const addDevDependency = ADD_DEV_DEPENDENCY[options.packageManager] ?? ADD_DEV_DEPENDENCY.npm;
  if (options.cause === 'install-failed') {
    return (
      `playwright install failed — missing browser build(s): ${revisions}.\n` +
      'Next: fix the error `playwright install` printed above, then re-run. If it says this system is not ' +
      `supported, the project's Playwright is older than this runner: \`${addDevDependency} @playwright/test@latest\`.`
    );
  }
  const stillMissing = `playwright install completed but the executable is still missing — missing browser build(s): ${revisions}.\n`;
  if (options.testRunner === 'absent') {
    return (
      stillMissing +
      `Next: \`${addDevDependency} @playwright/test\`, so the browser install and the capture use one Playwright, then re-run.`
    );
  }
  if (options.testRunner === 'unloadable') {
    return (
      stillMissing +
      'Next: `@playwright/test` is installed, but the playwright-core it loads could not be loaded' +
      `${options.testRunnerFailure ? ` (${options.testRunnerFailure})` : ''}, so this check read another copy. ` +
      "Reinstall the project's packages so `@playwright/test` loads its own, then re-run."
    );
  }
  const expected = options.missing.map((verdict) => verdict.executablePath).join(', ');
  return (
    stillMissing +
    `Next: the install and this check used the same Playwright, so compare where the \`playwright install\` output above ` +
    `put the build with ${expected}, then re-run.`
  );
}
