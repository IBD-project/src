import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

export function Card({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <section className={cx('card', className)} {...rest} />;
}

/** Card title row. `actions` go right-aligned (toolbar, filter input). */
export function CardHead({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return (
    <div className="card-head">
      <h2>{title}</h2>
      {actions}
    </div>
  );
}
