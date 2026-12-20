// Shared preamble for the two commands that compare a base and a head capture
// (styleproof-diff and styleproof-report): the cached-map source, the ledger
// flags, trusted source SHAs, and the read-while-the-dirs-exist bracket.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { captureMap, ExitError } from './ci-shared.mjs';
import path from 'node:path';
import { withStyleMapReadScope } from '../dist/capture/map-io.js';
import { cachedMapsUnavailableMessage, missingManualCaptureMessage, projectConfigOrExit } from '../dist/cli-errors.js';
import {
  loadStyleProofConfigWithLocation,
  resolveProjectSpec,
  resolveStyleProofConfigPath,
  specPathForCwd,
} from '../dist/config.js';
import { readCoverageLedgerLenient } from '../dist/confidence-ledger.js';
import { hasDuplicateJsonKeys } from '../dist/map-store/json.js';
import { COVERAGE_LEDGER } from '../dist/coverage.js';
import { readPolicyConfigFile } from '../dist/policy-snapshot.js';
import { detectPackageManagerPlan } from '../dist/ci.js';
import { inferBaseRef } from '../dist/gitref.js';
import {
  criticalStatesGateArmed,
  readCriticalStatesFile,
  resolveConfiguredCriticalStatesPath,
} from '../dist/critical-obligations.js';
import {
  legacyPairsGateArmed,
  readLegacyPairsAckFile,
  resolveConfiguredLegacyPairsPath,
} from '../dist/legacy-pairs.js';
import {
  DEFAULT_MAP_STORE_BRANCH,
  DEFAULT_REMOTE,
  assertCompatibleMapDirs,
  captureEvidenceBindingReceipt,
  cleanupCachedCaptureDirs,
  expectedSourceShaFlagsError,
  manifestlessError,
  manifestlessSide,
  resolveCachedCaptureDirs,
} from '../dist/map-store.js';
import { errorMessage, fail } from './cli.mjs';

/** Flags every compare command accepts. */
export function compareFlags() {
  return {
    'capture-base': { help: 'capture missing maps with the base in a temporary detached worktree' },
    spec: {
      value: 'path',
      help: 'StyleProof spec used to select compatible cached maps (default: e2e/styleproof.spec.ts)',
    },
    'cache-branch': { value: 'b', help: `map store branch for cached-map mode (default: ${DEFAULT_MAP_STORE_BRANCH})` },
    remote: { value: 'name', help: `git remote for the map store (default: ${DEFAULT_REMOTE})` },
    'require-state-identity': {
      help: 'require explicit matching productState {id, revision} on every paired capture; undeclared pairs are non-certifying',
    },
    'legacy-pairs': {
      value: 'file',
      help: 'declare pairs with no product-state declared ({"<surface>":"<why>"}); undeclared unproven pairs fail closed, declared pairs stay advisory. Flag and $STYLEPROOF_PRODUCT_STATE override config; an empty env value drops the config path, but a default file in cwd still arms the gate',
    },
    'critical-states': {
      value: 'file',
      blankError: '--critical-states requires a non-empty file path. ' + staleOutputs,
      help: 'declare at least one obligation that must produce certifying evidence ({"<surface>":{"owner":"...","reason":"..."}}); unproven, unresolved, or coverage-excluded obligations fail closed. Flag overrides $STYLEPROOF_CRITICAL_STATES, then config. An empty environment value keeps config. Without a path, the default file in cwd still arms the gate and must contain an obligation',
    },
    'expected-before-sha': {
      value: 'sha',
      help: 'trusted full base commit SHA; pair with --expected-after-sha',
      allowEmpty: true,
    },
    'expected-after-sha': {
      value: 'sha',
      help: 'trusted full head commit SHA; pair with --expected-before-sha',
      allowEmpty: true,
    },
    migration: {
      help: 'migration showcase mode: structure changes (added/removed elements) become reviewable instead of advisory',
    },
    'policy-config': {
      value: 'file',
      help: "read the project's gate-policy settings from this JSON file (data only) instead of discovering a styleproof.config; config-declared paths resolve from the working directory",
    },
  };
}

/** Flag > env > config file > built-in, so compare computes the same compatibility key as capture did. */
function captureSource(name, opts) {
  const config = projectConfigOrExit(name);
  const resolved = resolveProjectSpec({ startDir: process.cwd(), requireSpec: false });
  const specForCwd = specPathForCwd(resolved.spec, process.cwd());
  return {
    spec: opts.spec ?? (path.isAbsolute(specForCwd) ? resolved.specDeclared : specForCwd),
    branch:
      opts['cache-branch'] ?? process.env.STYLEPROOF_CACHE_BRANCH ?? config.cacheBranch ?? DEFAULT_MAP_STORE_BRANCH,
    remote: opts.remote ?? process.env.STYLEPROOF_REMOTE ?? config.remote ?? DEFAULT_REMOTE,
    gitTimeoutMs: config.mapStore?.gitTimeoutMs,
    captureMissing: opts['capture-base'] ? captureMissing : undefined,
  };
}

const staleOutputs = 'Comparison stopped. Any previous outputs are stale and unchanged. Fix the policy and rerun.';

/** The capture dirs (restored or explicit), trusted SHAs, and armed ledgers a compare needs. Exits 2 on usage problems. */
export function resolveCompareInputs(name, { opts, args, purpose, usage }) {
  if (opts['capture-base'] && args.length > 1)
    fail(name, '--capture-base requires cached mode with at most one baseRef');
  let config;
  let configDir;
  try {
    ({ config, configDir } =
      opts['policy-config'] === undefined
        ? loadStyleProofConfigWithLocation()
        : { config: readPolicyConfigFile(opts['policy-config']), configDir: process.cwd() });
  } catch (error) {
    fail(name, errorMessage(error) + '\n' + staleOutputs);
  }
  const configPath = (value) => (value ? resolveStyleProofConfigPath(value, configDir) : undefined);
  const requireStateIdentity = opts['require-state-identity'] || config.productState?.requireIdentity === true;
  const legacyPairsPath = resolveConfiguredLegacyPairsPath(
    opts['legacy-pairs'],
    configPath(config.productState?.legacyPairs),
  );
  const criticalStatesPath = resolveConfiguredCriticalStatesPath(
    opts['critical-states'],
    configPath(config.productState?.critical),
  );
  const expectedBeforeSha = opts['expected-before-sha'];
  const expectedAfterSha = opts['expected-after-sha'];
  const shaError = expectedSourceShaFlagsError({
    beforeProvided: expectedBeforeSha !== undefined,
    beforeSha: expectedBeforeSha,
    afterProvided: expectedAfterSha !== undefined,
    afterSha: expectedAfterSha,
  });
  if (shaError) fail(name, shaError);

  let ledgers;
  try {
    if (criticalStatesPath?.trim() === '') throw new Error('--critical-states requires a non-empty file path');
    const criticalStatesArmed = criticalStatesGateArmed(criticalStatesPath);
    const criticalObligations = criticalStatesArmed ? readCriticalStatesFile(criticalStatesPath) : {};
    if (criticalStatesArmed && Object.keys(criticalObligations).length === 0) {
      if (criticalStatesPath === undefined) {
        throw new Error(
          'Discovered styleproof.critical-states.json is empty. Declare a required surface or surface@width. ' +
            'Rename unused templates to styleproof.critical-states.example.json.',
        );
      }
      throw new Error(
        'Explicit critical states file is empty. Declare at least one required surface or surface@width.',
      );
    }
    ledgers = {
      legacyPairDeclarations: readLegacyPairsAckFile(legacyPairsPath),
      legacyPairsArmed: legacyPairsGateArmed(legacyPairsPath),
      criticalObligations,
      criticalStatesArmed,
    };
  } catch (error) {
    console.error(errorMessage(error));
    console.error(staleOutputs);
    process.exit(2);
  }

  const dirs = args.length <= 1 ? cachedDirs(name, opts, args, purpose, usage) : explicitDirs(name, args);
  return {
    ...dirs,
    requireStateIdentity,
    expectedBeforeSha,
    expectedAfterSha,
    ...ledgers,
    changeReach: config.changeReach ?? 'warn',
  };
}

function cachedDirs(name, opts, args, purpose, usage) {
  try {
    const cacheCapture = resolveCachedCaptureDirs({
      command: name,
      args,
      ...captureSource(name, opts),
      baseUrl: process.env.BASE_URL,
      usage,
    });
    return { beforeDir: cacheCapture.beforeDir, afterDir: cacheCapture.afterDir, cacheCapture };
  } catch (error) {
    if (error instanceof ExitError) {
      console.error(error.message);

      return process.exit(error.exitCode);
    }

    console.error(
      cachedMapsUnavailableMessage(name, purpose, error, {
        ...localCompareHint(args[0]),
        captureBase: opts['capture-base'],
      }),
    );
    return process.exit(2);
  }
}

function captureMissing(cwd, outDir, spec, side) {
  if (side === 'base') withBaseSignals(() => installBase(cwd));

  const capture = () =>
    captureMap('compare', ['--spec', spec, '--base-dir', path.dirname(outDir), '--dir', path.basename(outDir)], {
      cwd,
    });

  const status = side === 'base' ? withBaseSignals(capture) : capture();

  if (side === 'base' && (status === 130 || status === 143))
    throw new ExitError(`capture interrupted by ${status === 130 ? 'SIGINT' : 'SIGTERM'}`, status);

  if (status !== 0) {
    throw new Error(
      `${side} capture failed in ${side === 'base' ? 'worktree ' : ''}${cwd}: styleproof-map --spec ${spec} --base-dir ${path.dirname(outDir)} --dir ${path.basename(outDir)} (exit ${status})`,
    );
  }
}

function withBaseSignals(run) {
  const ignore = () => {};

  process.on('SIGINT', ignore);
  process.on('SIGTERM', ignore);

  try {
    return run();
  } finally {
    process.removeListener('SIGINT', ignore);
    process.removeListener('SIGTERM', ignore);
  }
}

function installBase(cwd) {
  const plan = detectPackageManagerPlan(cwd);
  const result = spawnSync(plan.install[0], plan.install.slice(1), { cwd, stdio: ['ignore', 2, 2] });

  const signal = result.signal ?? { 130: 'SIGINT', 143: 'SIGTERM' }[result.status];

  if (signal === 'SIGINT' || signal === 'SIGTERM') {
    throw new ExitError(`install interrupted by ${signal}`, signal === 'SIGINT' ? 130 : 143);
  }

  if (result.status !== 0) {
    throw new Error(
      `base install failed in worktree ${cwd}: ${plan.install.join(' ')} (exit ${result.status}${result.signal ? `, signal ${result.signal}` : ''})${result.error ? `: ${result.error.message}` : ''}`,
    );
  }
}

/** The base ref this run compared against and the project's install command, for the local hint. */
function localCompareHint(baseArg) {
  const attempt = (read) => {
    try {
      return read();
    } catch {
      return undefined;
    }
  };
  return {
    baseRef: baseArg ?? attempt(() => inferBaseRef()),
    install: attempt(() => detectPackageManagerPlan(process.cwd()).install.join(' ')),
  };
}

function explicitDirs(name, args) {
  if (args.length !== 2) {
    console.error(`usage: ${name} <beforeDir> <afterDir> [options]  (--help for all options)`);
    process.exit(2);
  }
  const missing = args.find((dir) => !fs.existsSync(dir));
  if (missing) {
    console.error(missingManualCaptureMessage(name, missing));
    process.exit(2);
  }
  return { beforeDir: args[0], afterDir: args[1], cacheCapture: null };
}

/** The head coverage ledger's exclusions — a declared critical obligation that is also opted out is contradictory. */
export function coverageExclusions(afterDir) {
  const ledgerPath = path.join(afterDir, COVERAGE_LEDGER);
  if (!fs.existsSync(ledgerPath)) return {};
  return JSON.parse(fs.readFileSync(ledgerPath, 'utf8'))?.exclude ?? {};
}

// Older bundles may omit coverage. Never downgrade a present but invalid file to that case.
function validOptionalCoverage(dir) {
  try {
    const file = path.join(dir, COVERAGE_LEDGER);
    const entry = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!entry) return true;
    return (
      entry.isFile() && readCoverageLedgerLenient(dir) !== null && !hasDuplicateJsonKeys(fs.readFileSync(file, 'utf8'))
    );
  } catch {
    return false;
  }
}

/** Bind both manifests to the trusted SHAs, run `read`, and prove the evidence did not change
 *  underneath it. Restored dirs are removed afterwards, so read everything inside `read`. Exits 2 on failure. */
export function withCaptureDirs(name, inputs, read) {
  const { beforeDir, afterDir } = inputs;
  // `read` and the catch below may exit the process (a ledger `fail()`), which skips `finally`;
  // an exit hook still removes the restored dirs. Removal is idempotent, so both paths are safe.
  const cleanup = () => cleanupCachedCaptureDirs(inputs.cacheCapture);
  process.once('exit', cleanup);
  try {
    const manifestless = manifestlessSide(beforeDir, afterDir);
    if (manifestless) throw new Error(manifestlessError(manifestless));
    const initialEvidenceBinding = captureEvidenceBindingReceipt(beforeDir, afterDir);
    const sourceBinding = assertCompatibleMapDirs(beforeDir, afterDir, {
      beforeSha: inputs.expectedBeforeSha,
      afterSha: inputs.expectedAfterSha,
    });

    for (const [side, dir] of [
      ['base', beforeDir],
      ['head', afterDir],
    ]) {
      if (!validOptionalCoverage(dir))
        throw new Error(
          `Comparison stopped: corrupt coverage ledger on ${side}. Check the registry, exclusion reasons and determinism, then recapture that revision. Previous outputs are stale and unchanged.`,
        );
    }
    const result = withStyleMapReadScope(() => read(sourceBinding));
    const evidenceBinding = captureEvidenceBindingReceipt(beforeDir, afterDir);
    if (JSON.stringify(evidenceBinding) !== JSON.stringify(initialEvidenceBinding)) {
      throw new Error(`capture evidence changed while ${name} was reading it`);
    }
    return { ...result, sourceBinding, evidenceBinding };
  } catch (error) {
    console.error(errorMessage(error));
    process.exit(2);
  } finally {
    process.removeListener('exit', cleanup);
    cleanup();
  }
}
