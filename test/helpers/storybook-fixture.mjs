// Unpack a recorded Storybook build (written by scripts/build-storybook-fixtures.mjs) into a
// fresh folder. Offline: the bundle holds the build's files, nothing is installed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'storybook');

/** The Storybook versions with a recorded build, newest first. */
export const STORYBOOK_VERSIONS = fs
  .readdirSync(fixtures)
  .flatMap((name) => name.match(/^storybook-(\d+\.\d+\.\d+)\.br$/)?.[1] ?? [])
  .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

/** Unpack the recorded build for `version`; returns the static build folder. */
export function unpackStorybook(version, parent = fs.mkdtempSync(path.join(os.tmpdir(), 'styleproof-storybook-'))) {
  const bundle = zlib.brotliDecompressSync(fs.readFileSync(path.join(fixtures, `storybook-${version}.br`)));
  const newline = bundle.indexOf(10);
  const header = JSON.parse(bundle.subarray(0, newline).toString('utf8'));
  if (header.format !== 1 || header.storybook !== version) throw new Error(`unexpected Storybook fixture ${version}`);
  const dir = path.join(parent, `storybook-${version}`);
  let offset = newline + 1;
  for (const [name, length] of header.files) {
    const file = path.join(dir, name);
    if (!file.startsWith(dir + path.sep)) throw new Error(`Storybook fixture entry escapes its folder: ${name}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bundle.subarray(offset, offset + length));
    offset += length;
  }
  if (offset !== bundle.length) throw new Error(`Storybook fixture ${version} has trailing bytes`);
  return dir;
}
