import type { SegmentSummary } from '../../api/types';
import { SEG_MS } from '../../config';
import { fmtDb } from '../../lib/audio';
import { fmtHM, fmtTime } from '../../lib/time';
import { segEndMs, segStartMs, segmentAt, slotOf } from '../../lib/timeline';
import { rmsStore } from '../../state/rmsStore';
import { InfoCard } from '../ui/Stat';

export function InfoGrid({
  streamId,
  segments,
  cursorMs,
  startMs,
  endMs,
}: {
  streamId: string;
  segments: readonly SegmentSummary[] | undefined;
  cursorMs: number;
  startMs: number;
  endMs: number;
  /** Not read; forces a re-render when RMS values change. */
  rmsVersion: number;
}) {
  const seg = segments ? segmentAt(segments, cursorMs) : undefined;
  const rms = seg ? rmsStore.get(streamId, seg.start_ts) : undefined;

  const total = Math.max(0, slotOf(endMs) - slotOf(startMs));
  const recorded = segments?.length ?? 0;
  const measured = segments?.filter((s) => rmsStore.get(streamId, s.start_ts) !== undefined).length ?? 0;

  return (
    <div className="info-grid">
      <InfoCard
        label="Segment at cursor"
        value={seg ? fmtTime(segStartMs(seg)) : '—'}
        sub={
          seg
            ? `until ${fmtTime(segEndMs(seg))} · ${(seg.duration_ms / 1000).toFixed(1)} s${seg.discontinuity ? ' · discontinuity' : ''}`
            : 'No recording here'
        }
      />
      <InfoCard
        label="RMS at cursor"
        value={rms !== undefined ? fmtDb(rms) : '—'}
        sub={!seg ? 'No recording here' : rms !== undefined ? `linear ${rms.toFixed(4)}` : 'Not played yet'}
      />
      <InfoCard
        label="S3 object"
        value={seg ? `${seg.start_ts}.m4s` : '—'}
        sub={`stream-${streamId.slice(0, 8)}…/ via hls-server`}
      />
      <InfoCard
        label="Visible window"
        value={`${fmtHM(startMs)} – ${fmtHM(endMs)}`}
        sub={`${recorded}/${total} slots of ${SEG_MS / 1000} s recorded · ${measured} measured`}
      />
    </div>
  );
}
