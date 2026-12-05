import type { ReactNode } from 'react';
import { errorMessage } from '../../api/http';
import { Button } from './Button';
import { WaveIcon } from './icons';
import { cx } from './cx';

/** Every data-driven view renders one of: content, Skeleton, EmptyState, ErrorState. */

export function EmptyState({ title, children, compact }: { title: string; children?: ReactNode; compact?: boolean }) {
  return (
    <div className={cx('empty-state', compact && 'compact')}>
      <WaveIcon />
      <b>{title}</b>
      {children && <span className="muted">{children}</span>}
    </div>
  );
}

export function ErrorState({
  title,
  error,
  hint,
  onRetry,
}: {
  title: string;
  error: unknown;
  hint?: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="error-state" role="alert">
      <b>{title}</b>
      <code>{errorMessage(error)}</code>
      {hint && <span className="muted">{hint}</span>}
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function Skeleton({ width = '100%', height = 12 }: { width?: number | string; height?: number }) {
  return <span className="skeleton" style={{ width, height }} aria-hidden="true" />;
}
