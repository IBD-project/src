import { cx } from './cx';

interface Option<T> {
  value: T;
  label: string;
}

/** Mutually exclusive choice between 2-6 short options (zoom levels, modes). */
export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  label,
  full,
}: {
  options: readonly Option<T>[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  full?: boolean;
}) {
  return (
    <div className={cx('seg-control', full && 'full')} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={cx(o.value === value && 'active')}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
