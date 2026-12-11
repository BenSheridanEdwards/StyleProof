export function Button({ label, variant = 'primary', onClick }: { label: string; variant?: 'primary' | 'secondary'; onClick?: () => void }) {
  return (
    <button type="button" className={`fx-button fx-button--${variant}`} onClick={onClick}>
      {label}
    </button>
  );
}
