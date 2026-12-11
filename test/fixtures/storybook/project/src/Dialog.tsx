import { createPortal } from 'react-dom';
import { Button } from './Button';

// Renders outside the story root, the way dialog and popover libraries do.
export function Dialog({ title }: { title: string }) {
  return createPortal(
    <div role="dialog" aria-label={title} className="fx-dialog">
      <p>{title}</p>
      <Button label="Close" variant="secondary" />
    </div>,
    document.body,
  );
}
