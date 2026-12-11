# Report delivery contract

StyleProof delivers one reviewable evidence package when publication is needed. The published report is authoritative. The pull-request comment is a bounded summary with a receipt-bound link when a report was published.

## Report storage

`report-storage` selects where the rendered report lives:

- `artifact` (default) — the Action uploads the report directory as a workflow artifact on the run that produced it. Nothing is written to the adopter's git history; retention is bounded by `report-retention-days` (a required positive integer — `0` is rejected because it selects the repository default; GitHub bounds it to 90 days unless repository settings allow more) and the artifact cannot be replaced once uploaded. The advertised URL is the artifact entry `https://github.com/<owner>/<repo>/actions/runs/<run-id>/artifacts/<artifact-id>`, or the run page that lists it.
- `release` — the report uploads exactly as in `artifact` mode (same artifact, name, digest marker, expiry footer, receipt and approval readback). In addition, on a pull request, the images the comment shows — each change's before and after crops and Where map, nothing else — upload as assets of one shared pre-release of the project, **StyleProof report images**, tag `styleproof-images`. StyleProof creates it on first use: the tag points at a commit with the empty tree and no parent, so it is on no branch and a clone fetches nothing else; the release is a pre-release created with `make_latest: false`, so it never becomes the project's latest release. Its notes say what it is, that StyleProof manages it, and that deleting it is safe and only removes images from older comments. Asset names are `pr-<number>-run-<run-id>-<attempt>-<marker-hash>-<crop-file>`; the comment's image addresses are `https://github.com/<owner>/<repo>/releases/download/styleproof-images/<asset-name>`. Two runs that create the release at once converge on one release (GitHub refuses the second tag and release with a 422, and the run reads the existing one). Release storage needs `contents: write`. The Action's default storage stays `artifact`; `styleproof-init` writes `release` for a new install with no flags (the two-job layout) and with `--storage release`. In the two-job layout that token, and `pull-requests: write` and `statuses: write`, are given only to the report job, which never checks out, installs or runs the repository's code; the capture job that runs the pull request's code may only read. In the one-job layout the token is given to the job that runs the pull request's code; `--workflow split` keeps it in the report stage, which never checks out or runs that code. A report job without a checkout reads the project's StyleProof settings from the capture job's snapshot (`policy-dir`); when it cannot use them, the comment says the built-in defaults were used, in one line placed before the images line.
- `branch` — the Action publishes one `pr-<number>/` directory per PR, or `run-<run_id>/` for runs without a resolved PR, to the configured orphan report branch through the GitHub git-data API. The advertised URL pins the resulting report-branch commit SHA rather than the moving branch name: `https://github.com/<owner>/<repo>/blob/<publication-sha>/pr-<number>/report.md`. Branch storage keeps the report rendered in-browser, including crop images, at the cost of evidence living in repository history until the generated prune jobs remove it.

`report-upload: on-change` (default) skips publication in either storage mode when the trusted verdict is `NO_REVIEWABLE_STYLE_CHANGES`, the capture is trusted, and no advisory content changes were included. The verdict remains in the comment and run summary. Style-review and failure verdicts, untrusted fork captures (even clean ones), and runs with `include-content: true` and a positive content-change count still publish. The decision uses trusted step outputs, never report contents. Set `report-upload: always` to retain clean-run publication; any other value fails validation.

A complete publication contains:

- `report.md`, the human review surface;
- `report.html`, the same report rendered as a self-contained page — the in-browser review surface for packages that ship no rendered view (artifact storage, local output);
- `report.json`, the machine-readable report;
- Artifact mode ships only these three files. HTML embeds crop images within `report-max-bytes` (default 2,000,000 HTML bytes; Markdown and JSON receipts are excluded); omitted images have captions and a visible notice pointing to the full data in `report.json`. If HTML text cannot fit, publication fails with an error naming `report-max-bytes`; the verdict is never replaced with a truncation-only page. Markdown crop links are local-only; branch mode still ships `crops/`.

Branch publication succeeds only after the publisher reads the advertised commit back and verifies the run receipt embedded in `report.md`, which names the source head SHA, run ID and run attempt, and confirms `report.json` parses with no duplicate keys. Artifact publication appends the same run receipt to `report.md` before the upload step runs, so the approval readback binds both substrates identically; `if-no-files-found: error` makes an empty report directory a publication failure rather than a silent no-op. Both modes publish Markdown and JSON receipts; branch mode also publishes crop files, while artifact HTML embeds the images that fit. Artifact Markdown crop links require the original local crops.

Artifact names are immutable per workflow run, so the upload sets `overwrite: true`: re-running the job in the same run replaces the earlier report artifact instead of failing on the name, and the comment and status always link the newest artifact.

Regardless of storage mode, the Action also appends `report.md` to the GitHub job summary, so the run page itself shows the verdict and summary tables without a download. Crop paths are relative to the report directory and cannot resolve on the run page, so crop images are removed from the summary copy while captions and literal change values remain.

## Pull-request comment

The Action upserts one comment identified by `<!-- styleproof-report -->`. It reads every page of the thread and only reuses a comment a bot account wrote, so a person's comment that quotes the marker is never edited. It contains:

- the bounded report summary;
- the approval checkbox when review-gate mode requires one;
- when published, one canonical link — the commit-bound blob URL in branch mode, the run/artifact URL in artifact mode;
- after an artifact upload, one digest marker and a disclosure that the report artifact expires `report-retention-days` days after upload;
- the exact source-head and run-attempt receipt markers.

Release-mode cleanup runs after the comment step and never fails the job. It reads the live comment (the oldest bot comment carrying the marker) and removes every image of a pull request that is no longer open. It removes this pull request's images from this run attempt and earlier ones that the live comment does not show only when that comment carries this run attempt's receipt or a later one; a newer run's images are always left to that run. So a comment read from before this run's write landed, or a write that never landed, or an older run's comment that overtook this one, removes none of this pull request's images; a later run removes them. One case cannot be closed from inside one run: an older run whose comment write lands after this run's cleanup has read the comment. That comment then shows images this cleanup removed, until the pull request's next run. This is the same read-then-write window the comment step's own supersession guard has. GitHub allows 1,000 assets per release. When an upload would pass that limit, closed pull requests' images go first; if open pull requests still hold too many, whole image sets of the other open pull requests whose newest image is oldest go next, never this pull request's own. A pull request that lost its images gets them back on its next run. If there is still no room, the comment falls back as above.

When clean-run publication is skipped, the comment has no report link, artifact digest marker, expiry footer, or approval box. It says: _Nothing changed, so no report was uploaded. The verdict is in the run summary._ Fork captures still publish evidence for maintainer sign-off.

Artifact uploads also emit a `::notice` annotation on the run naming the storage mode, the expiry bound, and the `report-storage: branch` remediation, so an adopter whose effective mode flipped on an Action upgrade learns it from the run rather than from a changed comment link.

The visual-first comment carries every change section or row from `report.md` in report order, including any summaries and omission count retained by a compact report. In branch mode it includes the crops on public and private repositories alike, as commit-bound `https://github.com/<owner>/<repo>/blob/<publication-sha>/pr-<number>/crops/<file>?raw=1` addresses. In release mode it includes them as this run's `releases/download/styleproof-images/` addresses, and only after every image it shows has uploaded. If the release cannot be created or an upload fails — a read-only token (`contents: write` not granted), a tag or release rule, an immutable-releases setting, or any other refusal — the comment is exactly artifact mode's plus one line under the summary that says the images could not be added and names the one fix (`contents: write`; allowing the `styleproof-images` tag and its release; re-running the workflow). The job never fails for it. In artifact mode there is no image host, so it drops the report's before/after crop tables, keeps each Where caption as text, and says once that the crops are in the full report; that line is left out if it would cost a change section. The report content has a 50,000-character budget. When it would exceed that limit, the comment keeps the sections that fit in order and closes with a count of the remaining sections and a pointer to the full report.

The legacy comment carries the opening report summary. Per-element tables and crops are available in the full report.

## Public and private access

Public and private repositories use the same linked-comment shape.

- Branch mode: public viewers open the GitHub blob URL directly; private viewers need repository access and an authenticated GitHub session. Crops use relative paths inside the committed report. The comment's crops use the same commit-bound `github.com` blob addresses, which GitHub leaves as `github.com` addresses rather than proxying them. GitHub serves those addresses only to a signed-in reader who can read the repository, so on a private repository no one else sees them.
- Release mode: the comment's images are release assets. GitHub serves a public repository's to anyone and a private repository's only to a signed-in reader who can read the repository; an anonymous fetch gets a 404. The full report is the artifact, as below.
- Artifact mode: viewers follow the artifact entry or run page, download the report, and open `report.html` for the rendered page — GitHub always authenticates artifact downloads, so the link works identically for public and private repositories, and images travel inside the HTML.

StyleProof does not route private images through anonymous `raw.githubusercontent.com` or GitHub Camo fetches.

`buildReportDelivery` constructs the only legal branch-mode URL from the trusted repository, current pull request number, and verified publication SHA. `buildArtifactReportDelivery` accepts only a URL inside the repository's own workflow run. Each rejects every input outside its canonical shape, as well as malformed identity or unknown repository visibility.

## Required permissions

The generated trusted report workflow requests only the capabilities used by delivery:

- `actions: read` to retrieve the untrusted capture artifact;
- `contents: write` only in branch mode, to publish the report-branch commit, and in release mode, to create the images pre-release and its tag and to upload and remove its images — artifact mode runs `contents: read`;
- `pull-requests: write` to create or update the report comment;
- `statuses: write` to set the `StyleProof` commit status, which carries the verdict to the PR head.

Under split + certify, requiring `StyleProof` in branch protection blocks every fork PR: even a clean fork capture stays `pending`, because certify approves nothing. Use `--mode review-gate` to let a maintainer sign forks off. Before each certify status write, the report checks for a newer capture run or attempt for the same head commit and skips the write only when superseded by successfully completed captures. A newer failed, cancelled, unfinished or unknown capture instead triggers `failure`, since it cannot be relied on to deliver a replacement verdict. After writing `success`, it checks again and writes `failure` if now superseded or ordering cannot be proved, so a delayed API response cannot leave stale green. A failed status request also triggers corrective `failure` even when superseded, since a lost response may hide an applied `success`. This conservatively fails even if the newer capture is also clean.

The capture workflow remains read-only and never receives report-publication credentials.

The generated approval caller grants the reusable approval workflow:

- `statuses: write` to flip the gate;
- `pull-requests: write` to resolve the PR head and author, edit the report comment, and post refusal replies — `issues: write` does not cover pull request comments, so a caller granting only `pull-requests: read` fails every comment write with a 403;
- `contents: read` to verify branch-published reports at the publication commit;
- `actions: read` to verify artifact-published reports inside the run's report artifact.

## Action outputs

The composite Action exposes:

- `changed`, whether style review is required;
- `report-url`, the verified publication receipt — the commit-bound blob URL in branch mode, the artifact entry or run page in artifact mode;
- `trust-state`, the terminal machine classification, including `REPORT_PUBLICATION_FAILED`;
- `content-changes`, the advisory content/structure count;
- `data-residue-keys`, the unacknowledged residue identities.
- `base-sha`, `comparison-base`, and `base-tip-sha`, the expected "before" commit, the policy that selected it, and the trusted PR base tip.

`report-url` is meaningful only after the selected publication step has emitted and verified its publication receipt. It is empty when clean-run publication is skipped.

## Failure semantics

No publication receipt means no new delivery claim for that run.

- A failed publish or artifact upload produces no new comment and terminal state `REPORT_PUBLICATION_FAILED`.
- A failed comment or review-status update, including on a clean run without publication, also produces `REPORT_PUBLICATION_FAILED`.
- A clean run that skips publication by design preserves `NO_REVIEWABLE_STYLE_CHANGES`.
- A skipped or cancelled publish caused by an earlier evidence failure preserves the earlier bounded trust verdict when available; otherwise it reports `CERTIFICATION_FAILED`.
- A late earlier run attempt cannot overwrite the comment or status from a newer attempt. The guard checks every marker comment written by a bot or by an `OWNER`/`MEMBER`/`COLLABORATOR` account, including user-authored comments it would never edit, and ignores comments from other accounts.
- A prior valid report or approval for the same immutable source commit is not described as newly delivered by the failed run.

## Approval binding

The separate default-branch approval workflow treats the report comment as untrusted input. A tick can turn the `StyleProof` status green only after GitHub read APIs prove all of the following still agree:

- the edited comment is the one current marker comment authored by `github-actions[bot]`;
- its source-head, run ID, run attempt, pull-request number, repository, and publication identities are singular and canonical — the publication is either the commit-bound blob URL or the run/artifact URL, and an artifact link's run must equal the run named by the comment's receipt markers;
- the newest `StyleProof` status in GitHub's newest 100 commit-status records for the current pull-request head was created by `github-actions[bot]`, is the exact pending `STYLE_REVIEW_REQUIRED` status, and targets that publication; if that bounded read cannot find it, approval fails closed;
- `report.md` and `report.json` are readable from the immutable publication — the publication commit in branch mode, or the run's `styleproof-report-pr-<number>` artifact zip in artifact mode (the artifact name follows `comment-marker`, so only the canonical marker produces this name) — the JSON parses, and the publisher's receipt in Markdown exactly matches the comment's source head, run ID, and run attempt, and the immutable JSON records the canonical `STYLE_REVIEW_REQUIRED` machine verdict;
- in artifact mode, the downloaded zip's SHA-256 equals the `styleproof-artifact-digest` marker the publisher wrote from `upload-artifact`'s digest output — the comment carries exactly one well-formed marker, so the bytes approved are the bytes uploaded;
- a final comment, status, and pull-request read immediately before mutation shows that no rerun, superseding publication, or push changed those facts.

Missing, malformed, stale, mismatched, superseded, or non-approvable evidence produces no success status. A ticked comment with no report link makes no status write, including with older approval workflow copies. Human-readable status descriptions never establish approvability by themselves: even after an untick or refused self-approval, the immutable published `report.json` must still record `actionTrustState: STYLE_REVIEW_REQUIRED`. Unticking remains fail-safe: it can set the current source commit red without publication readback.

Report artifacts are kept 14 days by default; an explicit `report-retention-days: 30` still keeps them for 30 days. StyleProof’s dogfood workflow inherits the default. Internal e2e shard handoffs retain only `shard.json`, `determinism-oracle.json`, and `inventory.json` for 1 day; the evidence job still verifies all 7 shards. Gitleaks keeps its scan and pass/fail result without uploading an artifact.

Artifact retention bounds the approval window in artifact mode: an expired report artifact cannot be read back, so a tick after expiry fails closed instead of approving unverifiable evidence. Because a silent refusal leaves the reviewer at a dead-end, an unavailable artifact (expired, deleted, or unreachable) is the one refusal class that explains itself: the workflow unticks the box and leaves one bounded reply naming the remediation — re-run the StyleProof workflow to publish a fresh report, then tick again. Integrity failures (ambiguous, mismatched, or tampered evidence) stay silent.

The report link is delivery evidence. A green job, an existing `dist/` directory, or a generated URL string without publication readback is not.
