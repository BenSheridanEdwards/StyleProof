import fs from 'node:fs';
import path from 'node:path';
import { gitOutput } from '../cli.mjs';

/** Only share an install across an explicit workspace boundary within this checkout. */
export function workspaceFor(cwd) {
  const root = gitOutput(['rev-parse', '--show-toplevel'], cwd) || cwd;
  const relative = path.relative(root, cwd).split(path.sep).join('/');
  const fallback = { root: cwd, project: '' };
  if (!relative || relative.startsWith('../')) return fallback;
  const manifest = path.join(root, 'package.json');
  const workspace =
    fs.existsSync(path.join(root, 'pnpm-workspace.yaml')) ||
    (fs.existsSync(manifest) && JSON.parse(fs.readFileSync(manifest, 'utf8')).workspaces);
  if (!workspace) return fallback;
  if (!/^[a-zA-Z0-9_.@ /-]+$/.test(relative))
    throw new Error('Use a workspace path containing letters, numbers, spaces, dots, @, hyphens or underscores.');
  return { root, project: relative };
}

/** Run project commands in the package. Dependency installation stays beside the shared lockfile. */
export function packageWorkflow(yaml, project) {
  if (!project) return yaml;
  const dir = '        working-directory: ' + JSON.stringify(project);
  const lines = yaml.split('\n');
  return lines
    .map((line, index) => {
      if (line === '        run: |') {
        for (let i = index + 1; i < lines.length && (lines[i].startsWith('          ') || lines[i] === ''); i++) {
          if (lines[i].includes('node node_modules/styleproof/bin/')) return dir + '\n' + line;
        }
      }
      return line.replaceAll(
        'node node_modules/styleproof/bin/',
        'node "$(dirname "$(node -p \'require.resolve("styleproof/package.json")\')")"/bin/',
      );
    })
    .join('\n');
}
