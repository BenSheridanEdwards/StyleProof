// Release storage (#1592): the images a pull request comment shows live as assets of one
// shared pre-release of the project, so the comment can show them on public and private
// repositories alike. GitHub serves a private repository's release assets only to a
// signed-in reader who can read it. The full report still uploads as a workflow artifact.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseRunAttemptReceiptMarker } from './comment-supersession.js';

export const RELEASE_IMAGES_TAG = 'styleproof-images';
export const RELEASE_IMAGES_TITLE = 'StyleProof report images';
export const RELEASE_IMAGES_NOTES =
  "The before and after images in StyleProof's pull request comments. StyleProof manages this " +
  'pre-release and removes the images of closed pull requests. Deleting it is safe: it only removes ' +
  'the images from older comments.';
/** GitHub's limit on the assets of one release. */
export const RELEASE_ASSET_LIMIT = 1000;
/** Git's empty tree: the tag's commit has no files and no parent, so it sits on no branch. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ASSET_NAME = /^pr-(\d+)-run-(\d+)-(\d+)-([0-9a-f]{8})-[A-Za-z0-9._-]+$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CREATE_ATTEMPTS = 5;

type Repo = { owner: string; repo: string };
type Asset = { id: number; name: string; created_at?: string };
type Release = { id: number };
type Response<Data> = Promise<{ data: Data }>;

/** The parts of github-script's Octokit client this module calls. */
export type ReleaseImagesGitHub = {
  paginate(route: unknown, parameters: Record<string, unknown>): Promise<unknown[]>;
  rest: {
    repos: {
      getReleaseByTag(parameters: Repo & { tag: string }): Response<Release>;
      createRelease(
        parameters: Repo & {
          tag_name: string;
          name: string;
          body: string;
          draft: boolean;
          prerelease: boolean;
          make_latest: 'false';
        },
      ): Response<Release>;
      listReleaseAssets: unknown;
      uploadReleaseAsset(
        parameters: Repo & { release_id: number; name: string; data: Buffer; headers: Record<string, string | number> },
      ): Response<Asset>;
      deleteReleaseAsset(parameters: Repo & { asset_id: number }): Promise<unknown>;
    };
    git: {
      createCommit(parameters: Repo & { message: string; tree: string; parents: string[] }): Response<{ sha: string }>;
      createRef(parameters: Repo & { ref: string; sha: string }): Promise<unknown>;
    };
    pulls: { list: unknown };
    issues: { listComments: unknown };
  };
};

export type ReleaseImagesFailure = 'read-only' | 'blocked' | 'failed';

type RunIdentity = { prNumber: number; runId: string; runAttempt: string; marker: string };

function checkRun({ prNumber, runId, runAttempt }: RunIdentity): void {
  if (!Number.isSafeInteger(prNumber) || prNumber < 1) throw new Error('pull-request number is malformed');
  if (!/^\d+$/.test(runId) || !/^\d+$/.test(runAttempt)) throw new Error('run identity is malformed');
}

/** Two Action instances on one pull request (distinct comment markers) keep apart images. */
const instanceOf = (marker: string): string => createHash('sha256').update(marker).digest('hex').slice(0, 8);

/** This run's image names start with this: one pull request, run attempt and comment marker. */
export function releaseImagePrefix(run: RunIdentity): string {
  checkRun(run);
  return `pr-${run.prNumber}-run-${run.runId}-${run.runAttempt}-${instanceOf(run.marker)}-`;
}

/** The address prefix of this run's images; a crop's address is this plus its file name. */
export function releaseImageBase(options: RunIdentity & { repository: string }): string {
  if (!REPOSITORY.test(options.repository)) throw new Error('repository identity is malformed');
  return `https://github.com/${options.repository}/releases/download/${RELEASE_IMAGES_TAG}/${releaseImagePrefix(options)}`;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The crop files a rendered comment shows under `imageBase`, each once, in order. */
export function commentImageFiles(comment: string, imageBase: string): string[] {
  const pattern = new RegExp(`${escapeRegExp(imageBase)}([A-Za-z0-9._-]+)`, 'g');
  return [...new Set([...comment.matchAll(pattern)].map((match) => match[1]))];
}

/** The image names an existing comment shows from the images release. */
function referencedNames(comment: string): Set<string> {
  const pattern = new RegExp(`/releases/download/${RELEASE_IMAGES_TAG}/([A-Za-z0-9._-]+)`, 'g');
  return new Set([...comment.matchAll(pattern)].map((match) => match[1]));
}

type ParsedName = { prNumber: number; runId: number; runAttempt: number; instance: string };

function parseName(name: string): ParsedName | null {
  const match = ASSET_NAME.exec(name);
  return match
    ? { prNumber: Number(match[1]), runId: Number(match[2]), runAttempt: Number(match[3]), instance: match[4] }
    : null;
}

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
}

function describe(error: unknown): string {
  const data = (error as { response?: { data?: unknown } } | null)?.response?.data;
  return `${error instanceof Error ? error.message : String(error)} ${data === undefined ? '' : JSON.stringify(data)}`;
}

/** Why GitHub refused, in the three cases the comment explains differently. */
export function classifyReleaseImagesFailure(error: unknown): ReleaseImagesFailure {
  const status = statusOf(error);
  const detail = describe(error);
  if ((status === 403 || status === 422) && /\brules?\b|protected|immutable/i.test(detail)) return 'blocked';
  return status === 403 && !/rate limit/i.test(detail) ? 'read-only' : 'failed';
}

/** What github-script's `context` tells about the run, as far as the token goes. */
export type RunEvent = {
  eventName?: string;
  /** The user whose privileges the run has; a re-run keeps the first run's actor. */
  actor?: string;
  payload?: { pull_request?: { head?: { repo?: { full_name?: string } | null } } };
};

/**
 * Whether GitHub gives this run a read-only token whatever the workflow asks for: a
 * `pull_request` run for a fork's pull request, or one Dependabot triggered.
 */
export function readOnlyPullRequestRun(run: RunEvent, repository: string): boolean {
  if (run.eventName !== 'pull_request') return false;
  if (run.actor === 'dependabot[bot]') return true;
  // A deleted fork leaves no head repository: the run is still a fork's.
  return run.payload?.pull_request?.head?.repo?.full_name !== repository;
}

/** One plain line for the comment when the images could not be attached. */
export function releaseImagesFallbackLine(reason: ReleaseImagesFailure, { readOnlyRun = false } = {}): string {
  const lead = 'StyleProof could not add the before and after images to this comment';
  const line = {
    'read-only': readOnlyRun
      ? `${lead}: GitHub gives a fork or Dependabot pull request's workflow a read-only token, whatever the workflow asks for. Run \`styleproof-init --upgrade --workflow split\` to show them here.`
      : `${lead}: this workflow may only read the repository. Give the StyleProof workflow \`contents: write\` permission to show them here.`,
    blocked: `${lead}: a rule on this repository stopped it saving them as the “${RELEASE_IMAGES_TITLE}” pre-release. Allow the \`${RELEASE_IMAGES_TAG}\` tag and its release to show them here.`,
    failed: `${lead}: GitHub did not accept the upload. Re-run the workflow to show them here.`,
  }[reason];
  return `_${line}_`;
}

async function findRelease(github: ReleaseImagesGitHub, repo: Repo): Promise<Release | null> {
  try {
    return (await github.rest.repos.getReleaseByTag({ ...repo, tag: RELEASE_IMAGES_TAG })).data;
  } catch (error) {
    if (statusOf(error) === 404) return null;
    throw error;
  }
}

/**
 * The shared pre-release, created once: its tag points at an empty commit with no parent, so a
 * clone fetches nothing else, and it is never "latest". Two runs that create it at once both end
 * on the one release; GitHub refuses the second tag and the second release with a 422.
 */
async function ensureRelease(
  github: ReleaseImagesGitHub,
  repo: Repo,
  sleep: (milliseconds: number) => Promise<void>,
): Promise<Release> {
  for (let attempt = 1; attempt <= CREATE_ATTEMPTS; attempt++) {
    const found = await findRelease(github, repo);
    if (found) return found;
    try {
      const { data: commit } = await github.rest.git.createCommit({
        ...repo,
        message: RELEASE_IMAGES_TITLE,
        tree: EMPTY_TREE,
        parents: [],
      });
      await github.rest.git
        .createRef({ ...repo, ref: `refs/tags/${RELEASE_IMAGES_TAG}`, sha: commit.sha })
        .catch((error: unknown) => {
          // The tag already exists: another run created it, or the release was deleted without it.
          if (statusOf(error) !== 422 || classifyReleaseImagesFailure(error) === 'blocked') throw error;
        });
      const { data } = await github.rest.repos.createRelease({
        ...repo,
        tag_name: RELEASE_IMAGES_TAG,
        name: RELEASE_IMAGES_TITLE,
        body: RELEASE_IMAGES_NOTES,
        draft: false,
        prerelease: true,
        make_latest: 'false',
      });
      return data;
    } catch (error) {
      if (statusOf(error) !== 422 || classifyReleaseImagesFailure(error) === 'blocked') throw error;
    }
    await sleep(attempt * 1000);
  }
  throw new Error('the images release could not be created');
}

async function listAssets(github: ReleaseImagesGitHub, repo: Repo, release: Release): Promise<Asset[]> {
  return (await github.paginate(github.rest.repos.listReleaseAssets, {
    ...repo,
    release_id: release.id,
    per_page: 100,
  })) as Asset[];
}

async function openPullRequests(github: ReleaseImagesGitHub, repo: Repo): Promise<Set<number>> {
  const pulls = (await github.paginate(github.rest.pulls.list, { ...repo, state: 'open', per_page: 100 })) as {
    number: number;
  }[];
  return new Set(pulls.map((pull) => pull.number));
}

async function deleteAssets(github: ReleaseImagesGitHub, repo: Repo, assets: readonly Asset[]): Promise<void> {
  for (const asset of assets) {
    try {
      await github.rest.repos.deleteReleaseAsset({ ...repo, asset_id: asset.id });
    } catch (error) {
      // Another run already removed it.
      if (statusOf(error) !== 404) throw error;
    }
  }
}

/**
 * Room for `needed` more images under GitHub's per-release limit. Closed pull requests' images
 * go first. When open pull requests still hold too many, whole sets of the pull requests whose
 * images are oldest go next, never this pull request's own: the newest work keeps its images,
 * and a pull request that lost them gets them back on its next run.
 */
async function makeRoom(
  github: ReleaseImagesGitHub,
  repo: Repo,
  assets: Asset[],
  needed: number,
  own: (parsed: ParsedName) => boolean,
): Promise<void> {
  if (assets.length + needed <= RELEASE_ASSET_LIMIT) return;
  const open = await openPullRequests(github, repo);
  const closed = assets.filter((asset) => {
    const parsed = parseName(asset.name);
    return parsed !== null && !open.has(parsed.prNumber);
  });
  await deleteAssets(github, repo, closed);
  let count = assets.length - closed.length;
  const sets = new Map<string, { newest: string; assets: Asset[] }>();
  for (const asset of assets) {
    const parsed = parseName(asset.name);
    if (!parsed || !open.has(parsed.prNumber) || own(parsed)) continue;
    const key = `${parsed.prNumber}-${parsed.instance}`;
    const set = sets.get(key) ?? { newest: '', assets: [] };
    set.assets.push(asset);
    if ((asset.created_at ?? '') > set.newest) set.newest = asset.created_at ?? '';
    sets.set(key, set);
  }
  for (const set of [...sets.values()].sort((a, b) => a.newest.localeCompare(b.newest))) {
    if (count + needed <= RELEASE_ASSET_LIMIT) return;
    await deleteAssets(github, repo, set.assets);
    count -= set.assets.length;
  }
  if (count + needed > RELEASE_ASSET_LIMIT) throw new Error('the images release has no room left');
}

function readPng(file: string): Buffer {
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw new Error(`${path.basename(file)} is not a regular file`);
  const bytes = fs.readFileSync(file);
  if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error(`${path.basename(file)} is not a PNG image`);
  }
  return bytes;
}

export type AttachReleaseImagesOptions = RunIdentity & {
  github: ReleaseImagesGitHub;
  repo: Repo;
  /** The comment's report content, rendered with `imageBase`. */
  comment: string;
  imageBase: string;
  /** The report's crop directory. */
  cropsDir: string;
  log?: (line: string) => void;
  sleep?: (milliseconds: number) => Promise<void>;
};

/**
 * Upload exactly the images `comment` shows to the shared pre-release. Never throws: on any
 * failure it returns the reason, and the caller posts the comment without images.
 */
export async function attachReleaseImages(
  options: AttachReleaseImagesOptions,
): Promise<{ attached: number } | { reason: ReleaseImagesFailure }> {
  const { github, repo, comment, imageBase } = options;
  const sleep = options.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  try {
    const prefix = releaseImagePrefix(options);
    if (!imageBase.endsWith(`/releases/download/${RELEASE_IMAGES_TAG}/${prefix}`)) {
      throw new Error('image address does not belong to this run');
    }
    const files = commentImageFiles(comment, imageBase);
    if (!files.length) return { attached: 0 };
    const images = files.map((file) => ({
      name: `${prefix}${file}`,
      data: readPng(path.join(options.cropsDir, file)),
    }));
    const release = await ensureRelease(github, repo, sleep);
    const assets = await listAssets(github, repo, release);
    const names = new Map(assets.map((asset) => [asset.name, asset]));
    const instance = instanceOf(options.marker);
    await makeRoom(
      github,
      repo,
      assets,
      images.filter((image) => !names.has(image.name)).length,
      (parsed) => parsed.prNumber === options.prNumber && parsed.instance === instance,
    );
    for (const image of images) {
      // A retried step re-uploads under the same name: replace what is there.
      const existing = names.get(image.name);
      if (existing) await deleteAssets(github, repo, [existing]);
      await github.rest.repos.uploadReleaseAsset({
        ...repo,
        release_id: release.id,
        name: image.name,
        data: image.data,
        headers: { 'content-type': 'image/png', 'content-length': image.data.length },
      });
    }
    return { attached: images.length };
  } catch (error) {
    options.log?.(`StyleProof: the comment's images were not attached — ${describe(error).trim()}`);
    return { reason: classifyReleaseImagesFailure(error) };
  }
}

type RunKey = { runId: number; runAttempt: number };

/** Whether run attempt `a` came before `b` (or is `b`, unless `strictly`). */
function atOrBefore(a: RunKey, b: RunKey, strictly = false): boolean {
  if (a.runId !== b.runId) return a.runId < b.runId;
  return strictly ? a.runAttempt < b.runAttempt : a.runAttempt <= b.runAttempt;
}

export type PruneReleaseImagesOptions = RunIdentity & {
  github: ReleaseImagesGitHub;
  repo: Repo;
  log?: (line: string) => void;
};

/**
 * After the comment is written: remove this pull request's images from this run and earlier ones
 * that the live comment no longer shows, and every image of a pull request that is no longer
 * open. This pull request's images go only when the live comment carries this run attempt's
 * receipt or a later one; a newer run's images are left for that run. One run cannot see an older
 * run whose comment write lands after this cleanup; that comment shows missing images until the
 * pull request's next run.
 */
export async function pruneReleaseImages(options: PruneReleaseImagesOptions): Promise<{ removed: number }> {
  const { github, repo, prNumber, marker } = options;
  checkRun(options);
  const release = await findRelease(github, repo);
  if (!release) return { removed: 0 };
  const assets = await listAssets(github, repo, release);
  const comments = (await github.paginate(github.rest.issues.listComments, {
    ...repo,
    issue_number: prNumber,
    per_page: 100,
  })) as { body?: string | null; user?: { type?: string } | null }[];
  // The comment step's own rule: the oldest bot comment carrying the marker is the live one.
  const live = comments.find((comment) => comment.body?.includes(marker) && comment.user?.type === 'Bot');
  const shown = referencedNames(live?.body ?? '');
  const instance = instanceOf(marker);
  const thisRun = { runId: Number(options.runId), runAttempt: Number(options.runAttempt) };
  // The fetched comment proves what is live only when it was written by this run attempt or a
  // later one. An older receipt is a read from before this run's write landed, or a write that
  // never landed: this pull request's images then stay, and a later run removes them.
  const receipt = parseRunAttemptReceiptMarker(live?.body ?? '');
  const liveIsCurrent =
    receipt !== null &&
    !atOrBefore({ runId: Number(receipt.runId), runAttempt: Number(receipt.runAttempt) }, thisRun, true);
  const open = await openPullRequests(github, repo);
  const removable = assets.filter((asset) => {
    const parsed = parseName(asset.name);
    if (!parsed) return false;
    if (!open.has(parsed.prNumber)) return true;
    if (!liveIsCurrent || parsed.prNumber !== prNumber || parsed.instance !== instance) return false;
    return !shown.has(asset.name) && atOrBefore(parsed, thisRun);
  });
  await deleteAssets(github, repo, removable);
  if (removable.length) options.log?.(`StyleProof: removed ${removable.length} image(s) no comment shows.`);
  return { removed: removable.length };
}
