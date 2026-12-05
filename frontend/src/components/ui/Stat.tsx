import type { ReactNode } from 'react';

/** Small header metric: big value, caption below. */
export function StatMini({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="stat-mini">
      <b>{value}</b>
      <small>{label}</small>
    </div>
  );
}

/** Card with caption, monospace value and a muted sub-line. Used in the 4-up info grid. */
export function InfoCard({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="card info">
      <small>{label}</small>
      <b>{value}</b>
      <span className="muted">{sub}</span>
    </div>
  );
}
