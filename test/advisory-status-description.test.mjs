// #1611: in advisory mode the `StyleProof` status is green, and its comment has no approval box.
// The status description must say what the comment says for every verdict it can carry: never a
// tick, a box, a sign-off or an approval.
// Review-gate keeps every description it had.
import assert from 'node:assert/strict';
import test from 'node:test';
import { formatDegradedBaselineStatusDescription, formatPartialBaselineStatusDescription } from '../dist/map-store.js';
import { forkPendingDescription, reviewRun, signOffDescription } from './review-gate-test-harness.mjs';

const STATES = [
  'NO_REVIEWABLE_STYLE_CHANGES',
  'STYLE_REVIEW_REQUIRED',
  'DATA_RESIDUE_UNACKNOWLEDGED',
  'INVENTORY_REMOVAL_UNACKNOWLEDGED',
  'CERTIFICATION_FAILED',
  'PARTIAL_BASELINE',
  'DEGRADED_BASELINE',
];
const ADVISORY_REVIEW = 'StyleProof found changes to review — advisory, the check stays green';
const APPROVAL_WORDS = /tick|\bbox\b|sign-?off|approv/i;

/** One run of the comment and status steps for this verdict, with no approval standing unless `approved`. */
async function run(
  state,
  {
    mode,
    blocking = 'true',
    untrustedCapture = false,
    deliveryFailed = false,
    approved = false,
    baseCaptureFailed = false,
  },
) {
  const review = reviewRun({
    mode,
    existingComment: false,
    untrustedCapture,
    changed: state !== 'NO_REVIEWABLE_STYLE_CHANGES',
    reportJson: { actionTrustState: state },
  });
  if (!approved) review.withdraw();
  review.values['steps.verdict.outputs.state'] = state;
  review.values['steps.config.outputs.blocking'] = blocking;
  review.values['inputs.base-capture-failed'] = String(baseCaptureFailed);
  if (deliveryFailed) {
    review.values['steps.comment.outputs.delivery-failed'] = 'true';
  } else {
    await review.runStep('comment');
  }
  await review.runStep('status');
  return { status: review.statuses[0], comment: review.comments.at(-1)?.body ?? '' };
}

for (const [name, options] of [
  ['mode: advisory', { mode: 'advisory' }],
  ["review-gate with blocking: 'advisory'", { mode: 'review-gate', blocking: 'advisory' }],
]) {
  test(`${name}: every verdict's green status reads like its comment`, async () => {
    const disagreements = [];
    for (const state of STATES.filter((verdict) => verdict !== 'DEGRADED_BASELINE')) {
      const { status, comment } = await run(state, options);
      assert.equal(status.state, 'success', state);
      assert.doesNotMatch(
        comment,
        /- \[[ x]\] \*\*Approve all changes\*\*/,
        `${state}: an advisory comment has no box`,
      );
      if (APPROVAL_WORDS.test(status.description)) disagreements.push(`${state} status: ${status.description}`);
    }
    assert.deepEqual(disagreements, []);
    const review = await run('STYLE_REVIEW_REQUIRED', options);
    assert.equal(review.status.description, ADVISORY_REVIEW);
    assert.match(review.comment, /the \*\*StyleProof\*\* check remains green/);
  });
}

// #1615: a base that could not be captured is a failed capture, and a failed capture is red in
// every mode. Its comment and status say the base could not be captured; neither lists new pages.
test('a base that could not be captured is red in advisory mode too, and says so', async () => {
  for (const options of [
    { mode: 'advisory' },
    { mode: 'review-gate', blocking: 'advisory' },
    { mode: 'review-gate' },
  ]) {
    const { status, comment } = await run('DEGRADED_BASELINE', { ...options, baseCaptureFailed: true });
    assert.deepEqual([status.state, status.description], ['failure', formatDegradedBaselineStatusDescription(true)]);
    assert.match(comment, /StyleProof could not capture the base commit, so nothing was compared\./);
    assert.match(comment, /_Next: fix what that log shows\./);
    assert.doesNotMatch(comment, /- \[[ x]\] \*\*Approve all changes\*\*/, 'approval cannot clear it');
  }
});

test('advisory: a report comment it could not confirm turns the status red without asking for a tick', async () => {
  const { status } = await run('STYLE_REVIEW_REQUIRED', { mode: 'advisory', deliveryFailed: true });
  assert.equal(status.state, 'failure', 'fails closed as before');
  assert.equal(status.description, 'StyleProof could not confirm its report comment — re-run for a verdict');
  // A fork's advisory comment does carry the box, so its fail-closed status still asks for the tick.
  const fork = await run('STYLE_REVIEW_REQUIRED', { mode: 'advisory', untrustedCapture: true, deliveryFailed: true });
  assert.equal(fork.status.description, signOffDescription);
});

test('advisory: a fork capture still waits for a maintainer, as its comment says', async () => {
  const { status, comment } = await run('STYLE_REVIEW_REQUIRED', { mode: 'advisory', untrustedCapture: true });
  assert.equal(status.state, 'pending');
  assert.equal(status.description, forkPendingDescription);
  assert.match(comment, /- \[ \] \*\*Approve all changes\*\*/);
  // A fork is where approval exists in advisory mode, so its data-residue status keeps saying it cannot clear it.
  const residue = await run('DATA_RESIDUE_UNACKNOWLEDGED', { mode: 'advisory', untrustedCapture: true });
  assert.deepEqual(
    [residue.status.state, residue.status.description],
    ['pending', 'Data residue must be fixed or acknowledged — approval cannot clear it'],
  );
});

test('advisory: an approval that stands for this commit keeps its receipt as the status', async () => {
  for (const options of [{ mode: 'advisory' }, { mode: 'review-gate', blocking: 'advisory' }]) {
    const { status } = await run('STYLE_REVIEW_REQUIRED', { ...options, approved: true });
    assert.deepEqual([status.state, status.description], ['success', 'Approved by @reviewer (run 555)'], options.mode);
  }
});

test('review-gate keeps every status description it had', async () => {
  const expected = {
    NO_REVIEWABLE_STYLE_CHANGES: ['success', 'No reviewable computed-style changes'],
    STYLE_REVIEW_REQUIRED: ['failure', signOffDescription],
    DATA_RESIDUE_UNACKNOWLEDGED: ['failure', 'Data residue must be fixed or acknowledged — approval cannot clear it'],
    INVENTORY_REMOVAL_UNACKNOWLEDGED: ['failure', 'Navigable removal must be fixed or acknowledged'],
    CERTIFICATION_FAILED: ['failure', 'Evidence incomplete on named surface+SHA — not a base recapture failure'],
    PARTIAL_BASELINE: ['failure', formatPartialBaselineStatusDescription([])],
    DEGRADED_BASELINE: ['failure', formatDegradedBaselineStatusDescription(false)],
  };
  for (const state of STATES) {
    const { status, comment } = await run(state, { mode: 'review-gate' });
    assert.deepEqual([status.state, status.description], expected[state], state);
    if (state === 'PARTIAL_BASELINE') assert.match(comment, /Reviewer approval cannot clear the missing baseline/);
  }
  const failed = await run('STYLE_REVIEW_REQUIRED', { mode: 'review-gate', deliveryFailed: true });
  assert.deepEqual([failed.status.state, failed.status.description], ['failure', signOffDescription]);
});
