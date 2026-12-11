import { useState } from 'react';
import { Button } from './Button';

export function Card({ title }: { title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="fx-card">
      <h2 className="fx-card__title">{title}</h2>
      {open ? <p data-testid="card-details">More about this card.</p> : null}
      <Button label={open ? 'Less' : 'More'} onClick={() => setOpen(!open)} />
    </section>
  );
}
