#!/usr/bin/env node
// Record this checkout's StyleProof settings for a report job that never checks out the
// repository (the two-job layout, #1592): the gate-policy keys of styleproof.config and the
// acknowledgement files, as one data-only snapshot beside the maps. Loading the config runs a
// .ts/.mjs/.js file, so this runs in the capture job, where the pull request's code already runs.
// Settings it cannot carry fail it, so the capture job fails and the report says the capture
// failed: a loaded config is never replaced by the built-in defaults.
import { PolicySnapshotError, collectPolicySnapshot, writePolicySnapshot } from '../dist/policy-snapshot.js';
import { defineCli, errorMessage } from './cli.mjs';

const NAME = 'styleproof-policy';
const cli = defineCli({
  name: NAME,
  usage: [`${NAME} --out <dir>`],
  flags: {
    out: { value: 'dir', help: 'folder to write styleproof-policy.json into', required: true },
  },
});

const { opts } = cli.parse();
let snapshot;
try {
  snapshot = collectPolicySnapshot(process.cwd());
} catch (error) {
  // A config that cannot load fails here as it fails the one-job report step. Settings that load
  // but cannot be carried fail it too: the report job would otherwise use the defaults instead.
  console.error(
    error instanceof PolicySnapshotError
      ? `${NAME}: this project's StyleProof settings cannot be carried to the report job, so the capture stops here: ${errorMessage(error)}`
      : `${NAME}: ${errorMessage(error)}`,
  );
  process.exit(1);
}
const file = writePolicySnapshot(opts.out, snapshot);
const names = Object.keys(snapshot.files);
console.log(
  `${NAME}: recorded ${Object.keys(snapshot.config).length ? 'the StyleProof config settings' : 'no StyleProof config settings'} and ${names.length ? names.join(', ') : 'no acknowledgement files'} in ${file}`,
);
