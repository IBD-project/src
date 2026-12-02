import { Link } from '@tanstack/react-router';
import type { SegmentSummary, StreamInfo } from '../../api/types';
import { RECENT_WINDOW_MS, SEG_MS } from '../../config';
import { fmtAgo } from '../../lib/time';
import { slotOf, type StreamStatus } from '../../lib/timeline';
import { BarCanvas } from '../charts/BarCanvas';
import { LiveDot } from '../ui/Badge';
import { cx } from '../ui/cx';

const SLOTS = RECENT_WINDOW_MS / SEG_MS;

/** Recorded fraction of each 6 s slot over the last 5 minutes. */
function presence(recent: readonly SegmentSummary[] | undefined, nowMs: number): (number | null)[] {
  const first = slotOf(nowMs) - SLOTS;
  const out: (number | null)[] = Array(SLOTS).fill(null);
  for (const s of recent ?? []) {
    const i = slotOf(s.start_ts * 1000) - first;
    if (i >= 0 && i < SLOTS) out[i] = s.duration_ms / SEG_MS;
  }
  return out;
}

function statusText(status: StreamStatus): string {
  switch (status.kind) {
    case 'live':
      return 'Live';
    case 'offline':
      return `Offline · last audio ${fmtAgo(Date.now() - status.lastEndMs)} ago`;
    case 'quiet':
      return 'No audio in the last 5 min';
    case 'unknown':
      return 'Checking…';
  }
}

export function StreamListItem({
  stream,
  status,
  recent,
  active,
}: {
  stream: StreamInfo;
  status: StreamStatus;
  recent: readonly SegmentSummary[] | undefined;
  active: boolean;
}) {
  const live = status.kind === 'live';
  return (
    <li>
      <Link
        to="/streams/$streamId"
        params={{ streamId: stream.id }}
        className={cx('stream-item', active && 'active')}
        aria-current={active ? 'page' : undefined}
      >
        <LiveDot live={live} />
        <div className="si-text">
          <div className="si-name">{stream.name ?? 'Unnamed stream'}</div>
          <div className="si-meta">{stream.id}</div>
          <div className={cx('si-status', live && 'live')}>{statusText(status)}</div>
        </div>
        <BarCanvas
          className="spark"
          values={presence(recent, Date.now())}
          colorToken={live ? '--accent' : '--accent-dim'}
          label="Recorded audio in the last 5 minutes"
        />
      </Link>
    </li>
  );
}
