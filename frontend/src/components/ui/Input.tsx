import type { InputHTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: 'md' | 'sm';
}

/** Pair with a visible <label> (see FieldInline) unless the context labels it (aria-label). */
export function Input({ size = 'md', className, ...rest }: Props) {
  return <input className={cx('input', size === 'sm' && 'small', className)} {...rest} />;
}

export function FieldInline({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field-inline">
      <span>{label}</span>
      {children}
    </label>
  );
}
