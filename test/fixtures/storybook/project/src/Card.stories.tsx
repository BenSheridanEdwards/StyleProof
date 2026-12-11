import { Card } from './Card';

export default { title: 'Example/Card', component: Card };

export const Collapsed = { args: { title: 'Plans' } };

// The play function opens the card, so a capture taken before it finishes shows the wrong state.
export const Expanded = {
  args: { title: 'Plans' },
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    canvasElement.querySelector('button')?.click();
  },
};
