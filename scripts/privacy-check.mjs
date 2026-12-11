import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TEXT_EXT = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.jsonc',
  '.md',
  '.mjs',
  '.sh',
  '.ts',
  '.txt',
  '.yaml',
  '.yml',
]);
const ALLOWED_GITHUB = new Set([
  'github.com/bensheridanedwards/styleproof',
  'raw.githubusercontent.com/bensheridanedwards/styleproof',
  'github.com/bensheridanedwards/', // maintainer profile (no repo segment)
  'github.com/owner/repo', // docs placeholder
  // Public open-source tools the repo's tooling credits or links to.
  'github.com/abhigyanpatwari/gitnexus',
  // Vendored upstream sources (vendor/anti-slop).
  'github.com/dmmulroy/anti-slop',
  'github.com/eslint/eslint',
  'github.com/eslint-stylistic/eslint-stylistic',
  'github.com/gitleaks/gitleaks',
  'github.com/humanlayer/skills',
  'github.com/vojtaholik/good-css',
]);
// Generated lockfile: third-party registry metadata (funding links), not authored content.
// Generated licence notice: third-party licence texts, which must stay verbatim (some name their repository).
const GITHUB_URL_EXEMPT = new Set(['pnpm-lock.yaml', 'test/fixtures/storybook/THIRD_PARTY_NOTICES.md']);

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

const RULES = [
  [
    'absolute local path',
    /(?:^|[\s"'(=])(?:\/Users\/|\/private\/|\/home\/[^/\s]+\/|\/var\/folders\/|[A-Za-z]:\\Users\\)[^\s)"'<>]*/g,
  ],
  ['file url', /\bfile:\/\/[^\s)"'<>]+/g],
  ['private network url', /\bhttps?:\/\/(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)[^\s)"'<>]*/g],
  ['internal hostname', /\bhttps?:\/\/[A-Za-z0-9.-]+\.(?:corp|internal|lan|private)(?::\d+)?(?:\/[^\s)"'<>]*)?/gi],
];

function githubUrlFindings(out, file, text) {
  const urlRe = /https?:\/\/(?:github\.com|raw\.githubusercontent\.com)\/[^\s)"'<>]+/gi;
  for (const match of text.matchAll(urlRe)) {
    const value = match[0];
    if (value.includes('${')) continue;
    const bits = value.replace(/^https?:\/\//i, '').split('/');
    bits[2] = (bits[2] ?? '').replace(/(?:\.git)?(?:[#?].*)?$/, '');
    const repo = bits.slice(0, 3).join('/').toLowerCase();
    if (!ALLOWED_GITHUB.has(repo)) {
      out.push({ file, line: lineOf(text, match.index ?? 0), rule: 'github url outside allowlist', match: value });
    }
  }
}

export function findPrivacyFindings(entries, denylist = []) {
  const out = [];
  for (const { file, text } of entries) {
    for (const [rule, regex] of RULES) {
      for (const match of text.matchAll(regex)) {
        out.push({ file, line: lineOf(text, match.index ?? 0), rule, match: match[0].trim() });
      }
    }
    if (!GITHUB_URL_EXEMPT.has(file)) githubUrlFindings(out, file, text);

    for (const token of denylist) {
      const at = text.toLowerCase().indexOf(token.toLowerCase());
      if (at !== -1) out.push({ file, line: lineOf(text, at), rule: 'denylist token', match: token });
    }
  }
  return out;
}

function textFile(file) {
  return TEXT_EXT.has(path.extname(file).toLowerCase());
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
}

// Pack a lifecycle-stripped copy, never `root` itself: npm 10 (bundled with Node
// 18/20/22) runs `prepare` on `npm pack --dry-run` even under --ignore-scripts, and
// this repo's `prepare` is `tsc` — it rewrote the shared dist/ while other unit-test
// files were importing it ("does not provide an export named …"). Copying the
// `files` allowlist keeps npm's own packlist rules deciding what ships.
function npmPackFiles(root) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-privacy-pack-'));
  try {
    for (const rel of manifest.files ?? []) {
      const src = path.join(root, rel);
      if (fs.existsSync(src)) fs.cpSync(src, path.join(stage, rel), { recursive: true });
    }
    delete manifest.scripts;
    fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(manifest, null, 2));
    const pack = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: stage,
      encoding: 'utf8',
    });
    if (pack.status !== 0) throw new Error(pack.stderr || pack.stdout || 'npm pack --dry-run failed');
    return JSON.parse(pack.stdout)[0].files.map((file) => file.path);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

function gitTrackedFiles(root) {
  const git = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
  if (git.status !== 0) return null;
  return git.stdout.split('\0').filter(Boolean);
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

export function publicFiles(root) {
  const files = new Set(npmPackFiles(root).filter(textFile));
  const tracked = gitTrackedFiles(root);
  if (tracked) {
    // Every tracked file is public on GitHub, not just what npm ships.
    for (const rel of tracked) {
      if ((textFile(rel) || path.extname(rel) === '') && isFile(path.join(root, rel))) files.add(rel);
    }
    return [...files].sort();
  }
  // Not a git checkout (e.g. an unpacked tarball): scan the known public dirs.
  for (const rel of ['action.yml', 'CHANGELOG.md', 'README.md']) files.add(rel);
  for (const dir of ['.github/workflows', 'docs', 'example', 'test', 'bench', 'scripts']) {
    for (const file of walk(path.join(root, dir))) {
      const rel = path.relative(root, file);
      if (textFile(rel)) files.add(rel);
    }
  }
  return [...files].sort();
}

export function denylist(root) {
  const values = [];
  if (process.env.STYLEPROOF_PRIVACY_DENYLIST) values.push(...process.env.STYLEPROOF_PRIVACY_DENYLIST.split(/[,\n]/));
  const file = path.join(root, '.styleproof-privacy-denylist');
  if (fs.existsSync(file)) values.push(...fs.readFileSync(file, 'utf8').split('\n'));
  return values.map((v) => v.trim()).filter((v) => v.length >= 3 && !v.startsWith('#'));
}

export function missingDenylistWarning(tokens, env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true' || tokens.length) return null;
  return '::warning::privacy-check: STYLEPROOF_PRIVACY_DENYLIST secret is not configured; denylist tokens were not checked';
}

function main() {
  const root = path.dirname(fileURLToPath(import.meta.url));
  const repo = path.resolve(root, '..');
  const files = publicFiles(repo);
  const entries = files.map((file) => ({ file, text: fs.readFileSync(path.join(repo, file), 'utf8') }));
  const tokens = denylist(repo);
  const warning = missingDenylistWarning(tokens);
  if (warning) console.log(warning);
  const findings = findPrivacyFindings(entries, tokens);
  if (findings.length) {
    for (const f of findings) console.error(`${f.file}:${f.line}: ${f.rule}: ${f.match}`);
    process.exit(1);
  }
  console.log(`privacy-check: scanned ${entries.length} public text file(s)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
