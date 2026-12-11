import { writeFileSync } from 'node:fs';

// Shared by every pinned Storybook version this fixture is built with.
export default {
  stories: ['../src/**/*.stories.tsx'],
  addons: ['@storybook/addon-docs'],
  framework: { name: '@storybook/react-vite', options: {} },
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
  // scripts/build-storybook-fixtures.mjs sets this to list the modules the preview bundle holds,
  // for the licence notice. It records names only; the bundle is the same without it.
  viteFinal: (config: { plugins?: unknown[] }) => {
    const out = process.env.STYLEPROOF_FIXTURE_MODULES;
    if (!out) return config;
    const ids = new Set<string>();
    const record = {
      name: 'styleproof-fixture-modules',
      generateBundle(
        _options: unknown,
        bundle: Record<string, { type: string; moduleIds?: string[]; modules?: object }>,
      ) {
        for (const chunk of Object.values(bundle))
          if (chunk.type === 'chunk') for (const id of chunk.moduleIds ?? Object.keys(chunk.modules ?? {})) ids.add(id);
        writeFileSync(out, JSON.stringify([...ids].sort(), null, 1));
      },
    };
    return { ...config, plugins: [...(config.plugins ?? []), record] };
  },
};
