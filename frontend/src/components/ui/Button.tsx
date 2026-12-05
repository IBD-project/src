import type { ButtonHTMLAttributes } from 'react';
import { cx } from './cx';

export type ButtonVariant = 'default' | 'primary' | 'ghost';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  block?: boolean;
}

/** One `primary` per section. Icon-only buttons need `aria-label`. */
export function Button({ variant = 'default', size = 'md', block, className, type = 'button', ...rest }: Props) {
  return (
    <button
      type={type}
      className={cx('btn', variant !== 'default' && variant, size === 'sm' && 'small', block && 'block', className)}
      {...rest}
    />
  );
}
