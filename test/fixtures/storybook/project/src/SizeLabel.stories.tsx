import { Button } from './Button';

// Storybook keeps non-ASCII letters in ids: this story's id is größe-кнопка--default.
export default { title: 'Größe/Кнопка', component: Button };

export const Default = { args: { label: 'Größe' } };
