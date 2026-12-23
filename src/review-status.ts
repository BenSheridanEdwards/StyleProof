/**
 * The review-gate commit-status decision, shared by the Action's comment and status
 * steps so the approval box and the status can never disagree. Certify mode reuses it
 * from a `workflow_run` report job, where the status is the PR's only verdict.
 *
 * Untrusted capture (a fork PR in the capture/report split): both the base and the
 * head maps were produced by a job that ran the fork's code, so the fork controls the
 * verdict — identical maps would read as "no changes". Such a verdict is advisory:
 * the status is never set to success automatically, only by a maintainer's approval.
 */

export const UNTRUSTED_CAPTURE_STATUS_DESCRIPTION =
  'Fork PR — maps captured in an untrusted job; maintainer approval required';

/**
 * Whether a run is advisory: `mode: advisory`, or config `blocking: 'advisory'` outside the certify
 * gate. Certify (without `require-approval`) fails on any diff whatever the config says, exactly as
 * "Fail on diff" does, so it is never advisory. The comment and the status both decide with this.
 */
export function runIsAdvisory(
  mode: string | undefined,
  blocking: string | undefined,
  requireApproval: boolean | string | undefined,
): boolean {
  const certify = mode === 'certify' && String(requireApproval).toLowerCase() !== 'true';
  return mode === 'advisory' || (!certify && blocking === 'advisory');
}

export type ReviewStatusInput = {
  /** The canonical trust state from the verdict step. */
  trustState: string;
  /** A canonical approval (success by github-actions[bot]) already exists for this head SHA. */
  approved: boolean;
  /** Advisory mode: same-repo verdicts never block. */
  advisoryMode: boolean;
  /** The maps were captured by a job that ran untrusted (fork) code. */
  untrustedCapture: boolean;
  /** Certify mode: a style diff fails like a certification failure and is never approvable. */
  certify?: boolean;
  /**
   * The missing page list is the only gap and it fails the job (report.json `pageListRequired`), so
   * the status is red too, even when config `blocking: 'advisory'` makes a review-gate run advisory (#1631).
   */
  pageListRequired?: boolean;
};

export type ReviewStatusDecision = {
  state: 'success' | 'failure' | 'pending';
  /** A reviewer tick can turn this run green, so the comment carries the approval box. */
  approvable: boolean;
  /** Pending only because the capture is untrusted: use the fork description. */
  awaitingMaintainer: boolean;
};

export function decideReviewStatus({
  trustState,
  approved,
  advisoryMode,
  untrustedCapture,
  certify = false,
  pageListRequired = false,
}: ReviewStatusInput): ReviewStatusDecision {
  const reviewable = trustState === 'STYLE_REVIEW_REQUIRED' && !certify;
  // A base that could not be captured is a failed capture, red in every mode (#1615): nothing was compared.
  if (trustState === 'DEGRADED_BASELINE') return { state: 'failure', approvable: false, awaitingMaintainer: false };
  if (!untrustedCapture) {
    const green =
      (advisoryMode && !(pageListRequired && trustState === 'CERTIFICATION_FAILED')) ||
      trustState === 'NO_REVIEWABLE_STYLE_CHANGES' ||
      (reviewable && approved);
    return { state: green ? 'success' : 'failure', approvable: reviewable, awaitingMaintainer: false };
  }
  // A clean fork verdict is only the fork's own claim, so it needs sign-off too.
  const approvable = reviewable || trustState === 'NO_REVIEWABLE_STYLE_CHANGES';
  if (approvable && approved) return { state: 'success', approvable, awaitingMaintainer: false };
  if (approvable) return { state: 'pending', approvable, awaitingMaintainer: true };
  // Certification failures stay red; advisory mode never blocks, so it waits instead.
  return { state: advisoryMode ? 'pending' : 'failure', approvable, awaitingMaintainer: false };
}
