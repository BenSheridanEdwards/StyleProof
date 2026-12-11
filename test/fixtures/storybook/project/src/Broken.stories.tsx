import { Button } from './Button';

// Stories that must fail a capture. The tests exclude them from the passing runs.
export default { title: 'Broken', component: Button };

export const RenderThrows = {
  render: () => {
    throw new Error('fixture render failure');
  },
};

export const PlayThrows = {
  args: { label: 'Save' },
  play: async () => {
    throw new Error('fixture play failure');
  },
};

export const NeverFinishes = {
  args: { label: 'Wait' },
  play: async () => {
    await new Promise(() => {});
  },
};
