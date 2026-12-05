import type { ReactNode } from 'react';
import { cx } from './cx';

export type Tone = 'neutral' | 'ok' | 'warn' | 'live' | 'info' | 'danger';

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx('badge', tone !== 'neutral' && tone)}>{children}</span>;
}

/** Pulsing red dot for "live"; grey when `live` is false. */
export function LiveDot({ live }: { live: boolean }) {
  return <span className={cx('dot', live && 'live')} aria-hidden="true" />;
}
