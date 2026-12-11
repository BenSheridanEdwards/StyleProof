#!/usr/bin/env node
import { captureSourceMapsEnv } from './capture-env.mjs';
import { persistServerCoverage } from './server-coverage.mjs';
// Capture this branch's computed-style map by running Playwright against the
// StyleProof spec (or restore a published map by SHA), stamp the manifest, and
// optionally publish the bundle to the map store branch.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { capturePlaywrightConfig, captureServerRefusal, serverOutputTail } from '../dist/runner/capture-server.js';
import { projectPlaywrightAsync } from './project-playwright.mjs';
import { selectCaptureWorkers } from '../dist/capture-workers.js';
import { missingSpecMessage, nonLinuxUploadWarning, playwrightMissingMessage } from '../dist/cli-errors.js';
import {
  DEFAULT_STYLEPROOF_SPEC,
  loadStyleProofConfigWithLocationAsync,
  resolveStyleProofConfigPath,
} from '../dist/config.js';
import {
  DEFAULT_MAP_DIR,
  DEFAULT_MAP_LABEL,
  DEFAULT_MAP_STORE_BRANCH,
  DEFAULT_REMOTE,
  CAPTURE_OUTCOMES_ENV,
  DETERMINISM_RECEIPT,
  MapStoreNotFoundError,
  MapStorePreconditionError,
  clearCaptureOutput,
  currentGitSha,
  expectedCompatibilityKey,
  expectedHarnessHash,
  isMapFile,
  publishMapBundle,
  baselineFailureMatchesSurface,
  readCaptureTestOutcomes,
  readFatalCaptureFailure,
  readSurfaceCaptureFailures,
  removeOwnedBundleEntries,
  restoreMapBundle,
  workingTreeDirty,
  writeMapManifest,
} from '../dist/map-store.js';
import { CAPTURE_TEST_GREP } from '../dist/runner.js';
import {
  copyReuseSurfaceArtifacts,
  parseOnlySurfacesEnv,
  surfaceKeysInMapDir,
  surfaceMatchesOnlySet,
} from '../dist/selective-remap.js';
import { assessDeterminismOracle, determinismRunReceipt } from '../dist/determinism-oracle.js';
import { COVERAGE_LEDGER } from '../dist/coverage.js';
import { captureKeysIn, loadStyleMap } from '../dist/capture.js';
import { classifyColdReasonFromMissMessage, formatMapRestoreDecisionLine } from '../dist/map-hit-observability.js';
import { isWithinDirectoryOnDisk } from '../dist/safe-filesystem.js';
import { defineCli, errorMessage, exitWhenDrained, fail, runBin } from './cli.mjs';
import { decodeSpecPathEnv } from './spec-path-env.mjs';

const NAME = 'styleproof-map';
const STYLEPROOF_PLAYWRIGHT_CONFIG = 'playwright.styleproof.config.ts';
const DETERMINISM_ORACLE_RUNS = 5;
const env = process.env;

const cli = defineCli({
  name: NAME,
  alias: 'capture',
  usage: [`${NAME} [options] [-- <playwright args>]`],
  positionals: true,
  flags: {
    spec: { value: 'path', help: 'StyleProof spec that must exist (default: e2e/styleproof.spec.ts)' },
    dir: { value: 'label', help: 'output label under --base-dir', default: env.STYLEMAP_DIR ?? DEFAULT_MAP_LABEL },
    'base-dir': { value: 'path', help: 'output root directory', default: env.STYLEPROOF_BASEDIR ?? DEFAULT_MAP_DIR },
    screenshots: {
      help: 'keep screenshots for reports (--no-screenshots writes lean .json.gz maps only)',
      negate: true,
      default: env.STYLEPROOF_SCREENSHOTS !== '0',
    },
    'keep-har': {
      help: 'keep recorded HAR files for advanced replay workflows',
      default: env.STYLEPROOF_KEEP_HAR === '1',
    },
    sha: {
      value: 'commit',
      help: 'commit SHA this map belongs to (default: current HEAD)',
      default: env.STYLEPROOF_SHA,
    },
    upload: {
      help: 'publish the capture to the map store branch (default: off; STYLEPROOF_UPLOAD=1 also enables it)',
      negate: true,
    },
    'external-server': { help: 'allow capturing an already running server deliberately (also enabled by BASE_URL)' },
    restore: { help: 'restore a map from the map store instead of capturing' },
    'crawl-base-url': { value: 'url', help: 'run styleproof-variants before capture against this app URL' },
    'crawl-route': { value: 'r', help: 'route path or key=path for the pre-map variant crawl.', repeat: true },
    'crawl-out': { value: 'file', help: 'variant crawl manifest (default: styleproof.variants.generated.json)' },
    'crawl-max-actions': { value: 'n', help: 'max attempted variant actions per route (default: 40)' },
    'crawl-width': { value: 'px', help: 'pre-map crawl viewport width (default: 1280)' },
    'crawl-height': { value: 'px', help: 'pre-map crawl viewport height (default: 800)' },
    'crawl-strict': { help: 'fail if live-state fixtures or skipped candidates remain' },
    'cache-branch': { value: 'b', help: 'map store branch (default: styleproof-maps)' },
    remote: { value: 'name', help: 'git remote for the map store (default: origin)' },
    'dirty-allow': {
      value: 'path',
      help: 'tracked file or directory whose changes never mark the capture dirty; also via STYLEPROOF_DIRTY_ALLOW (comma-separated).',
      repeat: true,
    },
    'prove-determinism': {
      help: `run the capture 5x in fresh contexts and require every canonical map hash to match; records determinism: oracle-proven and writes ${DETERMINISM_RECEIPT}`,
    },
    'tolerate-surface-failures': {
      help: 'baseline-only exit-0 continue (never on head): when every failure is a ledgered surface failure and at least one map succeeds, continue and exit 0 (self-check failures, and any failure the ledger does not explain, still fail). Head/default Soft-pass HOLD: same ledgered survivors are published but exit stays non-zero',
    },
  },
  notes: [
    'Playwright runs the project @playwright/test CLI via Node when it is installed;',
    'PATH is used only when the project has none (not on Windows, where batch shims cannot run).',
    '',
    'Config search: start folder, then trusted parents through git root. Trusted parent folders on POSIX are owned by you or root and are not world-writable. Windows outside git searches only the start folder.',
    'The nearest styleproof.config.ts (ESM in any package type) or .mjs/.js/.json supplies project defaults — "spec", "dirtyAllow",',
    '"cacheBranch", "remote" — with flags and env overriding it, except "dirtyAllow", which',
    'ACCUMULATES across config, STYLEPROOF_DIRTY_ALLOW, and every --dirty-allow flag.',
    '',
    `If ${STYLEPROOF_PLAYWRIGHT_CONFIG} exists it is passed to Playwright by default; override with`,
    `${NAME} -- --config playwright.config.ts. STYLEPROOF_CRAWL_BASE_URL and STYLEPROOF_CRAWL_ROUTES`,
    '(comma-separated) run the same pre-map crawl from automation.',
  ],
});

const { opts, args, passthrough: playwrightArgs } = cli.parse();
let loadedConfig;
try {
  // CI runs this head CLI against a cold checkout with its own Playwright copy.
  loadedConfig = await loadStyleProofConfigWithLocationAsync(process.cwd(), { isolated: true });
} catch (error) {
  fail(NAME, errorMessage(error));
}
const projectConfig = loadedConfig.config;
const csv = (value) =>
  (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const configNumber = (value) => (value != null ? String(value) : '');

const specFromFlag = opts.spec !== undefined || args.length > 0;
// The generated workflow's encoded spec path ranks below a config spec, as in styleproof-ci.
let specFromEnv;
try {
  specFromEnv = specFromFlag || projectConfig.spec !== undefined ? undefined : decodeSpecPathEnv();
} catch (error) {
  fail(NAME, errorMessage(error));
}
let spec = opts.spec ?? args[0] ?? projectConfig.spec ?? specFromEnv ?? DEFAULT_STYLEPROOF_SPEC;
const dir = opts.dir;
const baseDir = opts['base-dir'];
const screenshots = opts.screenshots ? '1' : '0';
const keepHar = Boolean(opts['keep-har']);
let sha = opts.sha ?? '';
const cacheBranch =
  opts['cache-branch'] ?? env.STYLEPROOF_CACHE_BRANCH ?? projectConfig.cacheBranch ?? DEFAULT_MAP_STORE_BRANCH;
const remote = opts.remote ?? env.STYLEPROOF_REMOTE ?? projectConfig.remote ?? DEFAULT_REMOTE;
// Flag > env > off: a capture stays local unless a publisher asks to upload.
const uploadRequested = opts.upload ?? env.STYLEPROOF_UPLOAD === '1';
const crawl = {
  baseUrl: opts['crawl-base-url'] ?? env.STYLEPROOF_CRAWL_BASE_URL ?? projectConfig.crawl?.baseUrl ?? '',
  routes: [...(projectConfig.crawl?.routes ?? []), ...csv(env.STYLEPROOF_CRAWL_ROUTES), ...opts['crawl-route']],
  out:
    opts['crawl-out'] ??
    env.STYLEPROOF_CRAWL_OUT ??
    (projectConfig.crawl?.out
      ? resolveStyleProofConfigPath(projectConfig.crawl.out, loadedConfig.configDir)
      : 'styleproof.variants.generated.json'),
  maxActions:
    opts['crawl-max-actions'] ?? env.STYLEPROOF_CRAWL_MAX_ACTIONS ?? configNumber(projectConfig.crawl?.maxActions),
  width: opts['crawl-width'] ?? env.STYLEPROOF_CRAWL_WIDTH ?? configNumber(projectConfig.crawl?.width),
  height: opts['crawl-height'] ?? env.STYLEPROOF_CRAWL_HEIGHT ?? configNumber(projectConfig.crawl?.height),
  strict: Boolean(opts['crawl-strict']) || env.STYLEPROOF_CRAWL_STRICT === '1' || projectConfig.crawl?.strict === true,
};
const tolerateSurfaceFailures =
  Boolean(opts['tolerate-surface-failures']) || ['1', 'true'].includes(env.STYLEPROOF_TOLERATE_SURFACE_FAILURES ?? '');
// Allow paths accumulate across layers: they are all "files my tooling rewrites".
const dirtyAllow = [...(projectConfig.dirtyAllow ?? []), ...csv(env.STYLEPROOF_DIRTY_ALLOW), ...opts['dirty-allow']];

if (!spec) fail(NAME, '--spec requires a path');
if (!dir) fail(NAME, '--dir requires a label');
if (!baseDir) fail(NAME, '--base-dir requires a path');
if (sha && !/^(?:[0-9a-f]{40}|uncommitted)$/.test(sha))
  fail(NAME, '--sha must be a full lowercase 40-hex commit SHA or uncommitted');
spec =
  specFromFlag || specFromEnv
    ? path.resolve(process.cwd(), spec)
    : resolveStyleProofConfigPath(spec, loadedConfig.configDir);
if (!fs.existsSync(spec)) {
  console.error(
    missingSpecMessage(
      spec,
      loadedConfig.searched,
      loadedConfig.configFile ? path.join(loadedConfig.configDir, loadedConfig.configFile) : undefined,
      specFromFlag ? undefined : (projectConfig.spec ?? specFromEnv ?? DEFAULT_STYLEPROOF_SPEC),
      loadedConfig.skippedConfig,
    ),
  );
  process.exit(2);
}
// Auth setup / boundary exclusions belong to styleproof-capture; refusing them here is safer than ignoring them.
const AUTH_ENV = [
  'STYLEPROOF_CRAWL_SETUP',
  'STYLEPROOF_SETUP',
  'STYLEPROOF_CRAWL_AUTH_BOUNDARY_EXCLUDE',
  'STYLEPROOF_AUTH_BOUNDARY_EXCLUDE',
];
if (AUTH_ENV.some((key) => env[key]) || projectConfig.crawl?.setup || projectConfig.crawl?.authBoundaryExclude) {
  fail(
    NAME,
    'crawl.setup / crawl.authBoundaryExclude (or STYLEPROOF_SETUP / STYLEPROOF_AUTH_BOUNDARY_EXCLUDE)\n' +
      '  are configured, but the spec-driven map path does not run auth setup or boundary exclusions.\n' +
      '  Those apply only to styleproof-capture. Remove them from the map invocation/config for this CLI,\n' +
      '  or use: styleproof-capture <url> --crawl (config crawl.setup / crawl.authBoundaryExclude are honored there).',
  );
}
const crawlEnabled = Boolean(crawl.baseUrl || crawl.routes.length);
if (crawlEnabled && !crawl.baseUrl) fail(NAME, '--crawl-base-url is required when --crawl-route is set');
if (crawlEnabled && !crawl.routes.length)
  fail(NAME, 'at least one --crawl-route is required when --crawl-base-url is set');
if (opts.restore && !sha) {
  try {
    sha = currentGitSha(process.cwd());
  } catch (error) {
    fail(NAME, errorMessage(error));
  }
}

const removeTree = (target) => fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
// Captures write HAR recordings beside the maps, so only the top level is ours to remove (#1065).
const removeHarFiles = (root) => {
  if (!fs.existsSync(root)) return;
  for (const name of fs.readdirSync(root)) if (name.endsWith('.har')) fs.rmSync(path.join(root, name), { force: true });
};

/** Precedence: explicit config key > env var > default (suppressed). */
function suppressPlatformWarning() {
  if (projectConfig.suppressPlatformWarning !== undefined) return projectConfig.suppressPlatformWarning;
  return env.STYLEPROOF_SUPPRESS_PLATFORM_WARNING !== '0';
}

/** Publish the bundle when asked; returns the exit code (0 also when no upload was requested). */
async function upload(dirPath) {
  if (!uploadRequested) return 0;
  const warning = nonLinuxUploadWarning(process.platform, suppressPlatformWarning());
  if (warning) console.error(warning);
  try {
    const res = await publishMapBundle({
      dir: dirPath,
      branch: cacheBranch,
      remote,
      gitTimeoutMs: projectConfig.mapStore?.gitTimeoutMs,
    });
    console.error(`${NAME}: uploaded ${res.sha.slice(0, 12)} (${res.compatibilityKey}) to ${res.branch}`);
    return 0;
  } catch (error) {
    console.error(`${NAME}: upload failed\n${errorMessage(error)}`);
    // A user-fixable precondition keeps the usage code 2; everything else is the retryable class (5).
    return error instanceof MapStorePreconditionError ? 2 : 5;
  }
}

/** Run the pre-map variant crawl when configured; returns its exit status (0 when off). */
function runVariantCrawl(captureEnvironment) {
  if (!crawlEnabled) return 0;
  console.error(`${NAME}: crawling UI variants before capture`);
  const crawlArgs = [
    '--base-url',
    crawl.baseUrl,
    '--out',
    crawl.out,
    ...crawl.routes.flatMap((route) => ['--route', route]),
  ];
  if (crawl.maxActions) crawlArgs.push('--max-actions', crawl.maxActions);
  if (crawl.width) crawlArgs.push('--width', crawl.width);
  if (crawl.height) crawlArgs.push('--height', crawl.height);
  if (crawl.strict) crawlArgs.push('--strict');
  const command = process.platform === 'win32' ? 'styleproof-variants.cmd' : 'styleproof-variants';
  let result = spawnSync(command, crawlArgs, { stdio: 'inherit', env: captureEnvironment });
  if (result.error?.code === 'ENOENT' || (process.platform === 'win32' && result.error?.code === 'EINVAL'))
    result = runBin('styleproof-variants', crawlArgs, { env: captureEnvironment });
  if (result.error) fail(NAME, `could not run styleproof-variants\n${result.error.message}`);
  return result.status ?? 1;
}

// An absolute --dir is used directly; a relative one nests under baseDir. Normalize by name,
// as every later path.join (and the capture child) reads it, so a link/.. spelling cannot list
// one folder and delete from another (#1065).
const targetDir = path.normalize(path.isAbsolute(dir) ? dir : path.join(baseDir, dir));
// A restore or a failed capture clears targetDir, so refuse one that holds the checkout, the map
// root or Git metadata before touching anything (#1065, as #943 for styleproof-ci). Folders are
// compared by on-disk identity, so a symlinked, differently cased or missing spelling cannot slip
// past; realPath only gives the messages the on-disk spelling.
const realPath = (p) => {
  let existing = path.resolve(p);
  while (!fs.existsSync(existing)) existing = path.dirname(existing);
  return path.join(fs.realpathSync.native(existing), path.relative(existing, path.resolve(p)));
};
const realTarget = realPath(targetDir);
if (fs.existsSync(targetDir) && !fs.statSync(targetDir).isDirectory())
  fail(NAME, `--dir ${realTarget} is a file; use a folder that holds only StyleProof maps`);
for (const [held, what] of [
  [process.cwd(), 'the working directory'],
  [baseDir, '--base-dir'],
]) {
  const realHeld = realPath(held);
  if (isWithinDirectoryOnDisk(targetDir, held))
    fail(
      NAME,
      `--dir ${realTarget} is or contains ${what} (${realHeld}); use a folder that holds only StyleProof maps`,
    );
}
// Outside a Git repository rev-parse fails and there is no Git metadata to protect.
const gitDirs = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'], {
  encoding: 'utf8',
});
for (const gitDir of gitDirs.status === 0 ? gitDirs.stdout.split(/\r?\n/).filter(Boolean) : []) {
  const realGitDir = realPath(gitDir);
  if (isWithinDirectoryOnDisk(gitDir, targetDir) || isWithinDirectoryOnDisk(targetDir, gitDir))
    fail(
      NAME,
      `--dir ${realTarget} is within or contains a Git directory (${realGitDir}); use a folder that holds only StyleProof maps`,
    );
}

/** Discard a capture that must not publish: only what a capture writes, then the folder if that emptied it. */
function discardCapture() {
  removeOwnedBundleEntries(targetDir);
  try {
    fs.rmdirSync(targetDir);
  } catch {
    // Files StyleProof did not write are still there; they stay.
  }
}

/** Restore a published map by SHA; returns the exit code: 0 restored, 4 cache miss (recapture),
 *  5 map-store or network fault after retries. */
function restoreFromStore() {
  const restoreSide = dir === 'base' || dir === 'head' ? dir : 'restore';
  try {
    const manifest = restoreMapBundle({
      sha,
      outDir: targetDir,
      branch: cacheBranch,
      remote,
      gitTimeoutMs: projectConfig.mapStore?.gitTimeoutMs,
      // The upload keyed the bundle by this job's BASE_URL (writeMapManifest), so the lookup must too.
      compatibilityKey: expectedCompatibilityKey({ spec, baseUrl: env.BASE_URL }),
      harnessHash: expectedHarnessHash({ spec, harnessFiles: dirtyAllow }),
    });
    // Greppable exact-hit line for consumer Visual / CI watchers (#734). Soft-pass HOLD: observe only.
    // CI suppresses this when it emits the final decision line itself.
    if (env.STYLEPROOF_SUPPRESS_MAP_RESTORE_OBSERVE !== '1') {
      console.error(
        formatMapRestoreDecisionLine({
          side: restoreSide,
          sha,
          baseHit: 'exact',
          restoredSha: manifest.sha,
        }),
      );
    }
    console.log(`${NAME}: restored ${manifest.sha.slice(0, 12)} (${manifest.compatibilityKey}) to ${targetDir}`);
    return 0;
  } catch (error) {
    // 4 = bundle absent (expected miss → recapture); 5 = infrastructure fault after retries.
    if (error instanceof MapStoreNotFoundError) {
      const coldReason = error.coldReason ?? classifyColdReasonFromMissMessage(errorMessage(error));
      // Always emit miss lines so styleproof-ci can extract cold_reason= from stderr.
      console.error(formatMapRestoreDecisionLine({ side: restoreSide, sha, baseHit: 'miss', coldReason }));
      console.error(
        `${NAME}: no cached map for ${sha} on ${cacheBranch} (cache miss)\n${errorMessage(error)}\n` +
          `Next: run ${NAME} at that commit to build/upload the map, or let CI recapture both sides.`,
      );
      return 4;
    }
    console.error(
      `${NAME}: could not reach the map store to restore ${sha} from ${cacheBranch}\n${errorMessage(error)}\n` +
        'Next: retry — this is a transient map-store/network fault, not a missing bundle.',
    );
    return 5;
  }
}

// Selective-remap inputs: captureAndPublish seeds the reuse set, captureEnv passes the only-set on.
const reuseFrom = (env.STYLEPROOF_REUSE_FROM ?? '').trim();
const onlySurfaces = reuseFrom
  ? parseOnlySurfacesEnv(env.STYLEPROOF_ONLY_SURFACES)
  : parseOnlySurfacesEnv(env.STYLEPROOF_ONLY_SURFACES);

const hasConfigArg = playwrightArgs.some((arg) => arg === '--config' || arg === '-c' || arg.startsWith('--config='));
const configArgs =
  fs.existsSync(STYLEPROOF_PLAYWRIGHT_CONFIG) && !hasConfigArg ? ['--config', STYLEPROOF_PLAYWRIGHT_CONFIG] : [];

const cpus = os.availableParallelism();
let workerSelection;

try {
  if (!opts.restore) {
    workerSelection = await selectCaptureWorkers(
      [...configArgs, ...playwrightArgs],
      env.STYLEPROOF_WORKERS,
      cpus,
      process.cwd(),
    );
  }
} catch (error) {
  fail(NAME, errorMessage(error));
}

const workerArgs = workerSelection ? [`--workers=${workerSelection.count}`] : [];

if (workerSelection) {
  const reason = workerSelection.source === 'default' ? `default: ${cpus} cpus` : workerSelection.source;

  console.error(`${NAME}: workers=${workerSelection.count} (${reason})`);
}

// The spec process clock is frozen alongside the browser clock so module-level `new Date()` fixtures match across sides.
const captureEnv = (label) => ({
  ...captureSourceMapsEnv(env),
  STYLEMAP_DIR: label,
  STYLEPROOF_BASEDIR: baseDir,
  STYLEPROOF_SCREENSHOTS: screenshots,
  STYLEPROOF_FREEZE_SPEC_CLOCK: env.STYLEPROOF_FREEZE_SPEC_CLOCK ?? '1',
  ...(tolerateSurfaceFailures ? { STYLEPROOF_TOLERATE_SURFACE_FAILURES: '1' } : {}),
  // Always pass through an explicit only-set when selective reuse is active (empty = capture none).
  ...(onlySurfaces ? { STYLEPROOF_ONLY_SURFACES: [...onlySurfaces].join(',') } : {}),
});
const externalServer = Boolean(opts['external-server'] || env.BASE_URL);
let selectedConfig;
try {
  selectedConfig = opts.restore
    ? undefined
    : capturePlaywrightConfig([...configArgs, ...playwrightArgs], process.cwd());
} catch (error) {
  fail(NAME, errorMessage(error));
}
// Wrappers stay beside the config so relative Playwright paths retain their meaning.
// A killed process may leave a wrapper; only reap files whose owning process is gone.
if (selectedConfig) {
  const folder = path.dirname(selectedConfig);
  for (const name of fs.readdirSync(folder)) {
    const match = /^\.styleproof-capture-(\d+)-[0-9a-f-]{36}\.config\.mjs$/.exec(name);
    if (!match) continue;
    try {
      process.kill(Number(match[1]), 0);
    } catch (error) {
      if (error.code === 'ESRCH') fs.rmSync(path.join(folder, name), { force: true });
    }
  }
}
const runCapture = async (label, extraEnv = {}) => {
  const runDir = path.normalize(path.isAbsolute(label) ? label : path.join(baseDir, label));
  const wrapper = selectedConfig
    ? path.join(path.dirname(selectedConfig), `.styleproof-capture-${process.pid}-${randomUUID()}.config.mjs`)
    : undefined;
  const heldServerPrefixes = path.join(os.tmpdir(), `styleproof-server-output-${process.pid}-${randomUUID()}.json`);
  const serverOutput = serverOutputTail(heldServerPrefixes);
  const cleanup = () => {
    if (wrapper) fs.rmSync(wrapper, { force: true });
    fs.rmSync(heldServerPrefixes, { force: true });
  };
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
  const pending = { stdout: '', stderr: '' };
  let foreignServer = false;
  let interruptedSignal;
  const emit = (stream, line) => {
    if (stream === 'stdout' && serverOutput.hold(line)) return;
    serverOutput.see(line);
    const displayLine = wrapper
      ? line
          .replaceAll(wrapper, () => selectedConfig)
          .replaceAll(path.basename(wrapper), () => path.basename(selectedConfig))
      : line;
    const refusal = !externalServer && captureServerRefusal(line);
    if (refusal) {
      foreignServer = true;
      console.error(`${NAME}: ${refusal}`);
    } else process[stream].write(displayLine);
  };
  try {
    if (wrapper) {
      try {
        fs.writeFileSync(
          wrapper,
          `import imported from ${JSON.stringify(pathToFileURL(selectedConfig).href)};
import { serverCoverageConfig } from ${JSON.stringify(new URL('./server-coverage.mjs', import.meta.url).href)};
import { pipeServerOutput } from ${JSON.stringify(new URL('../dist/runner/capture-server.js', import.meta.url).href)};
const config = await (imported?.default ?? imported);
const instrument = server => serverCoverageConfig(server, ${JSON.stringify(path.join(runDir, 'server-v8'))}, ${externalServer});
export default config && typeof config === 'object' ? { ...config, webServer: config.webServer && pipeServerOutput(Array.isArray(config.webServer)
  ? config.webServer.map(instrument)
  : instrument(config.webServer), ${JSON.stringify(heldServerPrefixes)}) } : config;
`,
        );
      } catch (error) {
        throw new Error(
          `cannot write capture wrapper in ${path.dirname(selectedConfig)}: the Playwright config directory must be writable. ${errorMessage(error)}`,
          { cause: error },
        );
      }
    }
    const result = await projectPlaywrightAsync(
      [
        'test',
        '--grep',
        CAPTURE_TEST_GREP,
        ...configArgs,
        ...playwrightArgs,
        ...(wrapper ? ['--config', wrapper] : []),
        ...workerArgs,
      ],
      { env: { ...captureEnv(label), ...extraEnv } },
      (stream, chunk) => {
        pending[stream] += chunk;
        let newline;
        while ((newline = pending[stream].indexOf('\n')) !== -1) {
          emit(stream, pending[stream].slice(0, newline + 1));
          pending[stream] = pending[stream].slice(newline + 1);
        }
      },
    );
    persistServerCoverage(runDir, process.cwd());
    interruptedSignal = result.interruptedSignal;
    for (const stream of ['stdout', 'stderr']) if (pending[stream]) emit(stream, pending[stream]);
    if (result.status !== 0) for (const line of serverOutput.failureLines(NAME)) process.stderr.write(line);
    return { ...result, foreignServer, status: foreignServer ? 2 : result.status };
  } finally {
    cleanup();
    process.removeListener('SIGINT', cleanup);
    process.removeListener('SIGTERM', cleanup);
    // CI distinguishes an interrupted capture from an ordinary cold-base miss.
    if (interruptedSignal) process.kill(process.pid, interruptedSignal);
  }
};

/** Capture test titles are `<surface> @ <width|auto>`; any other failed or unfinished test is unexplained. */
function failureLedgered(outcome, failures) {
  const match = /^(.+) @ (\d+|auto)$/.exec(outcome.title);
  return Boolean(match) && failures.some((f) => baselineFailureMatchesSurface(`${match[1]}@${match[2]}`, f.key));
}

/** Ready targetDir for a capture: sample the tree state the capture is ABOUT to render (a source
 *  edit or HEAD move mid-capture must not let the map publish clean for a SHA it never rendered),
 *  clear old output, and seed reused surfaces. Returns the sample for stampManifest. */
function prepareCapture() {
  let dirtyBeforeCapture = false;
  let headBeforeCapture;
  try {
    dirtyBeforeCapture = workingTreeDirty(process.cwd(), dirtyAllow);
    headBeforeCapture = currentGitSha(process.cwd());
  } catch {
    // git unreadable — the manifest falls back to `uncommitted`
  }

  // Clear the reserved generated namespace so a smaller capture set cannot leave prior maps looking current.
  try {
    clearCaptureOutput(targetDir);
  } catch (error) {
    fail(NAME, `cannot reuse capture directory ${targetDir}\n${errorMessage(error)}`);
  }

  // Opt-in selective remap (CI sets STYLEPROOF_REUSE_FROM + STYLEPROOF_ONLY_SURFACES):
  // seed unaffected surfaces from the base dir, then capture only the recapture set.
  if (reuseFrom && env.STYLEPROOF_ONLY_SURFACES === undefined) {
    fail(
      NAME,
      'STYLEPROOF_REUSE_FROM requires STYLEPROOF_ONLY_SURFACES (comma-separated recapture keys; empty string = reuse all, capture none)',
    );
  }
  if (reuseFrom) {
    if (!fs.existsSync(reuseFrom)) {
      fail(NAME, `STYLEPROOF_REUSE_FROM directory does not exist: ${reuseFrom}`);
    }
    const baseKeys = surfaceKeysInMapDir(reuseFrom);
    const reuseKeys = [...baseKeys].filter((k) => !onlySurfaces || !surfaceMatchesOnlySet(k, onlySurfaces)).sort();
    const { copied } = copyReuseSurfaceArtifacts({ fromDir: reuseFrom, toDir: targetDir, reuseKeys });
    console.error(
      `${NAME}: selective remap seeded ${copied} artifact(s) from base for ${reuseKeys.length} reuse surface(s); capturing ${onlySurfaces ? onlySurfaces.size : 0} surface(s)`,
    );
  }
  return { dirtyBeforeCapture, headBeforeCapture };
}

/** The fatal self-check marker the capture left, if any. */
function fatalCaptureFailureIn(captureDir) {
  try {
    return readFatalCaptureFailure(captureDir);
  } catch (error) {
    // A marker that exists but cannot be read is still a fatal marker: fail closed.
    return errorMessage(error);
  }
}

/** Publish survivors ONLY when EVERY failed test is a ledgered surface failure (head/default AND tolerate).
 *  Soft-pass HOLD: without --tolerate-surface-failures the process stays red after publish;
 *  with tolerate, exit becomes 0 (cold-base behavior unchanged). Returns the status to carry and
 *  whether the survivors publish. */
function failedCaptureVerdict(status, captured, unsuccessfulTests, toleratedFailures) {
  if (status === 0 || captured === 0) return { status, publishPartial: false };
  const unexplainedTests = unsuccessfulTests.filter((outcome) => !failureLedgered(outcome, toleratedFailures));
  if (toleratedFailures.length > 0 && unsuccessfulTests.length > 0 && unexplainedTests.length === 0) {
    const label = tolerateSurfaceFailures ? 'tolerated' : 'ledgered';
    console.error(
      `${NAME}: Playwright exited ${status} but ${captured} surface map(s) were captured — publishing partial baseline (${toleratedFailures.length} ${label} failure(s))` +
        (tolerateSurfaceFailures ? '' : ' — Soft-pass HOLD: exit stays non-zero'),
    );
    return { status: tolerateSurfaceFailures ? 0 : status, publishPartial: true };
  }
  if (toleratedFailures.length > 0) {
    const unexplained = unexplainedTests.length
      ? `: ${unexplainedTests.map((outcome) => `"${outcome.title}" (${outcome.status})`).join(', ')}`
      : ' (no failed capture test was recorded — a worker, hook, or config error)';
    console.error(
      `${NAME}: Playwright exited ${status} with ${toleratedFailures.length} ledgered surface failure(s) but also a failure the ledger does not explain${unexplained} — failing the capture.`,
    );
  } else {
    console.error(
      `${NAME}: Playwright exited ${status} with ${captured} surface map(s) but NO ledgered surface failure — an unrecorded failure class (e.g. a self-check/nondeterminism failure) is not publishable; failing the capture.`,
    );
  }
  return { status, publishPartial: false };
}

/** Capture this tree through Playwright, decide what the capture may publish, then stamp the
 *  manifest and upload it; returns the exit code. */
async function captureAndPublish() {
  const before = prepareCapture();
  const crawlStatus = runVariantCrawl(captureEnv(dir));
  if (crawlStatus !== 0) return crawlStatus;
  // Even with an empty only-set, run capture so coverage ledger + browser-build tests stamp the dir.
  // Every capture test records its outcome here, so one tolerated failure can never mask another failure.
  const outcomesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-outcomes-'));
  let result;
  try {
    result = await runCapture(dir, { [CAPTURE_OUTCOMES_ENV]: outcomesDir });
  } catch (error) {
    removeTree(outcomesDir);
    fail(NAME, errorMessage(error));
  }
  const unsuccessfulTests = readCaptureTestOutcomes(outcomesDir).filter((outcome) => outcome.status !== 'passed');
  removeTree(outcomesDir);
  if (result.error) fail(NAME, playwrightMissingMessage(result.error.message).replace(`${NAME}: `, ''));
  if (result.foreignServer) {
    discardCapture();
    return 2;
  }
  const captureStatus = result.status ?? 1;
  const captured = captureKeysIn(targetDir).length;
  const toleratedFailures = readSurfaceCaptureFailures(targetDir);
  const fatalCaptureFailure = fatalCaptureFailureIn(targetDir);
  if (fatalCaptureFailure) {
    console.error(
      `${NAME}: fatal self-check failure; discarding ${captured} captured surface map(s) and refusing publication — ${fatalCaptureFailure}`,
    );
    discardCapture();
    return captureStatus || 1;
  }
  const { status, publishPartial } = failedCaptureVerdict(
    captureStatus,
    captured,
    unsuccessfulTests,
    toleratedFailures,
  );
  // Playwright flushes detection HARs even when navigation fails; honor default cleanup before exiting.
  if (!keepHar) removeHarFiles(targetDir);
  if (status !== 0 && !publishPartial) return status;
  // Zero maps must not stamp a manifest: a bare dir means "no baseline yet" (first adoption).
  if (captured === 0) {
    console.error(
      `${NAME}: 0 surfaces captured — no manifest written; if this is the base side of a first adoption, the diff will treat it as no-baseline`,
    );
    return 0;
  }
  if (opts['prove-determinism']) {
    const oracleExit = await proveDeterminism();
    if (oracleExit !== 0) return oracleExit;
  }
  // The first failing step's exit code, else the capture's own status.
  return stampManifest(before) || (await upload(targetDir)) || status;
}

// After the restore or capture work, exit by draining rather than process.exit(), which can deadlock.
exitWhenDrained(opts.restore ? restoreFromStore() : await captureAndPublish());

/** Capture runs 2..N into fresh dirs; returns the first non-zero exit, else 0. */
async function runOracleCaptures(extraRunDirs) {
  for (let run = 2; run <= DETERMINISM_ORACLE_RUNS; run += 1) {
    const label = `${dir}.oracle-run-${run}`;
    const runDir = path.isAbsolute(label) ? label : path.join(baseDir, label);
    clearCaptureOutput(runDir);
    extraRunDirs.push(runDir);
    console.error(`${NAME}: determinism oracle run ${run}/${DETERMINISM_ORACLE_RUNS}`);
    const result = await runCapture(label);
    if (result.error) {
      console.error(playwrightMissingMessage(result.error.message));
      return 2;
    }
    if ((result.status ?? 1) !== 0) {
      console.error(
        `${NAME}: determinism oracle run ${run}/${DETERMINISM_ORACLE_RUNS} failed (exit ${result.status ?? 1})`,
      );
      return result.status ?? 1;
    }
  }
  return 0;
}

function oracleReceipt(runDir) {
  return determinismRunReceipt(
    fs
      .readdirSync(runDir)
      .filter(isMapFile)
      .map((file) => [file.replace(/\.json(\.gz)?$/, ''), loadStyleMap(path.join(runDir, file))]),
  );
}

/** Compare every run's receipt; on success stamp the receipt + ledger. Returns the exit code. */
function recordOracleVerdict(runDirs) {
  const verdict = assessDeterminismOracle(runDirs.map(oracleReceipt));
  if (verdict.status !== 'deterministic') {
    console.error(
      `${NAME}: determinism oracle FAILED (${verdict.reason}) — ${verdict.matchingRuns}/${verdict.requiredRuns} runs matched:`,
    );
    for (const diagnostic of verdict.diagnostics) console.error(`  ${diagnostic}`);
    return 1;
  }
  fs.writeFileSync(
    path.join(targetDir, DETERMINISM_RECEIPT),
    `${JSON.stringify({ schemaVersion: 1, producer: NAME, verdict }, null, 2)}\n`,
  );
  const ledgerPath = path.join(targetDir, COVERAGE_LEDGER);
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  fs.writeFileSync(ledgerPath, `${JSON.stringify({ ...ledger, determinism: 'oracle-proven' }, null, 2)}\n`);
  console.error(
    `${NAME}: determinism oracle PASSED — ${verdict.observedRuns}/${verdict.requiredRuns} runs identical across ${verdict.stateKeys.length} surface map(s)`,
  );
  return 0;
}

/** The five-run oracle: four more captures in fresh contexts must hash identically to the
 *  first, or the bundle is discarded — a flake must never become a baseline. Returns the exit code. */
async function proveDeterminism() {
  const extraRunDirs = [];
  let oracleExit;
  try {
    oracleExit = (await runOracleCaptures(extraRunDirs)) || recordOracleVerdict([targetDir, ...extraRunDirs]);
  } catch (error) {
    console.error(`${NAME}: determinism oracle errored\n${errorMessage(error)}`);
    oracleExit = 2;
  } finally {
    for (const runDir of extraRunDirs) removeTree(runDir);
  }
  if (oracleExit !== 0) {
    console.error(`${NAME}: discarding the capture — an unproven bundle must never become a baseline`);
    discardCapture();
  }
  return oracleExit;
}

/** Bind the map to the commit it started rendering; a tree edited or a HEAD moved
 *  mid-capture marks the manifest dirty so publish refuses to push a stale map. Returns the exit code. */
function stampManifest({ dirtyBeforeCapture, headBeforeCapture }) {
  const manifestSha = sha || headBeforeCapture || 'uncommitted';
  let dirty = manifestSha === 'uncommitted' ? true : dirtyBeforeCapture;
  try {
    const rel = path.relative(process.cwd(), targetDir);
    const headAfter = currentGitSha(process.cwd(), captureEnv(dir));
    if (workingTreeDirty(process.cwd(), dirtyAllow, [rel]) || (headBeforeCapture && headAfter !== headBeforeCapture))
      dirty = true;
  } catch {
    // git unreadable now — keep the pre-capture verdict rather than guess
  }
  try {
    const manifest = writeMapManifest({
      dir: targetDir,
      spec,
      sha: manifestSha,
      screenshots: screenshots !== '0',
      dirty,
      dirtyAllow,
      env: captureEnv(dir),
    });
    console.error(`${NAME}: wrote ${targetDir} for ${manifest.sha.slice(0, 12)} (${manifest.compatibilityKey})`);
    return 0;
  } catch (error) {
    console.error(`${NAME}: could not write map manifest\n${errorMessage(error)}`);
    return 2;
  }
}
