import { Card } from './Card';

// Its id, grüße-кнопка--default, differs from größe-кнопка--default only in non-ASCII letters of
// equal length, so a file-name rule that replaces them alone would give both one name. It renders a
// card around its primary button, so a change to that button is shown for each story on its own.
export default { title: 'Grüße/Кнопка', component: Card };

export const Default = { args: { title: 'Grüße' } };
