import fs from 'node:fs';

/** What is at `file` without following a symlink, or undefined when nothing is. */
export function entryAt(file: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * Write `file` as its own entry: an earlier link with its name (a symlink, or a file hard-linked
 * elsewhere) is unlinked first, so nothing is written through it. Anything else is written as main.
 */
export function writeEntry(file: string, content: string | Uint8Array): void {
  const earlier = entryAt(file);
  if (earlier && (earlier.isSymbolicLink() || (earlier.isFile() && earlier.nlink > 1))) fs.unlinkSync(file);
  fs.writeFileSync(file, content);
}
