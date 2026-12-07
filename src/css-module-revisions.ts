import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { classifyStyleChange, isCssModule } from './affected-surfaces.js';

const MAX_BYTES = 1024 * 1024;

function runGit(root: string, args: string[]): string {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: MAX_BYTES,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
  });
  if (result.error || result.status !== 0) throw new Error('Git read failed');
  return result.stdout;
}

function revisionModule(root: string, revision: string, file: string): string | undefined {
  const entry = runGit(root, ['--literal-pathspecs', 'ls-tree', '-z', revision, '--', file]);
  if (!entry) return undefined;
  const match = /^100(?:644|755) blob ([a-f0-9]+)\t[^\0]+\0$/.exec(entry);
  if (!match) throw new Error('CSS Module is not a regular blob');
  return runGit(root, ['cat-file', 'blob', match[1]!]);
}

function workingModule(root: string, file: string): string | undefined {
  const resolved = path.resolve(fs.realpathSync(root), file);
  const stat = fs.lstatSync(resolved, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile() || stat.size > MAX_BYTES || fs.realpathSync(resolved) !== resolved) {
    throw new Error('CSS Module is not a readable regular file');
  }
  return fs.readFileSync(resolved, 'utf8');
}

function localModuleText(root: string, base: string, head: string | undefined, file: string): string | undefined {
  try {
    const before = revisionModule(root, base, file);
    const after = head === undefined ? workingModule(root, file) : revisionModule(root, head, file);
    for (const source of [before, after]) {
      if (source !== undefined && classifyStyleChange(file, () => source) === 'all') return undefined;
    }
    return after ?? before;
  } catch {
    return undefined;
  }
}

/** A missing head denotes the working tree. A missing base cannot prove scope. */
export function checkModuleRevisions(
  files: string[],
  root: string,
  base: string | undefined,
  head?: string,
): { reason?: string; sources: Map<string, string> } {
  const sources = new Map<string, string>();
  for (const file of files.filter(isCssModule)) {
    if (!base) return { sources, reason: `${file} has no base revision to check` };
    if (file !== path.posix.normalize(file) || path.isAbsolute(file) || file.startsWith('../')) {
      return { sources, reason: `${file} is outside the source paths that can be checked` };
    }
    const source = localModuleText(root, base, head, file);
    if (source === undefined) return { sources, reason: `${file} could not be proven local in base and head` };
    sources.set(file, source);
  }
  return { sources };
}

export function moduleMergeBase(root: string, ref: string): string | undefined {
  try {
    return runGit(root, ['merge-base', '--', ref, 'HEAD']).trim() || undefined;
  } catch {
    return undefined;
  }
}
