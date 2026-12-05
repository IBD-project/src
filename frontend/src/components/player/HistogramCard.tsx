import type { SegmentSummary } from '../../api/types';
import { RMS_FLOOR_DB, WINDOW_OPTIONS_MIN } from '../../config';
import { fmtDuration } from '../../lib/time';
import { rmsStore } from '../../state/rmsStore';
import { SegmentHistogram } from '../charts/SegmentHistogram';
import { Button } from '../ui/Button';
import { Card, CardHead } from '../ui/Card';
import { SegmentedControl } from '../ui/SegmentedControl';
import { ErrorState, Skeleton } from '../ui/States';

interface Props {
  streamId: string;
  segments: readonly SegmentSummary[] | undefined;
  segmentsError: unknown;
  onRetry: () => void;
  startMs: number;
  endMs: number;
  windowMs: number;
  cursorMs: number;
  liveEdgeMs: number | null;
  rmsVersion: number;
  onWindow: (ms: number) => void;
  onPan: (dir: -1 | 1) => void;
  onPick: (ms: number) => void;
}

const WINDOW_OPTIONS = WINDOW_OPTIONS_MIN.map((m) => ({ value: m * 60_000, label: fmtDuration(m * 60_000) }));

export function HistogramCard(p: Props) {
  return (
    <Card>
      <CardHead
        title={
          <>
            RMS per 6 s segment{' '}
            <span className="muted thin">(dBFS, {RMS_FLOOR_DB}…0, measured from played audio)</span>
          </>
        }
        actions={
          <div className="toolbar">
            <Button size="sm" aria-label="Pan left" onClick={() => p.onPan(-1)}>
              ◀
            </Button>
            <SegmentedControl label="Visible window" options={WINDOW_OPTIONS} value={p.windowMs} onChange={p.onWindow} />
            <Button size="sm" aria-label="Pan right" onClick={() => p.onPan(1)}>
              ▶
            </Button>
          </div>
        }
      />

      {p.segmentsError && !p.segments ? (
        <ErrorState title="Could not load the segment timeline" error={p.segmentsError} onRetry={p.onRetry} />
      ) : !p.segments ? (
        <div className="histogram-wrap">
          <Skeleton height={220} />
        </div>
      ) : (
        <SegmentHistogram
          segments={p.segments}
          startMs={p.startMs}
          endMs={p.endMs}
          cursorMs={p.cursorMs}
          liveEdgeMs={p.liveEdgeMs}
          rmsOf={(ts) => rmsStore.get(p.streamId, ts)}
          rmsVersion={p.rmsVersion}
          onPick={p.onPick}
        />
      )}

      <div className="legend">
        <span><i className="sw sw-bar" />RMS, before cursor</span>
        <span><i className="sw sw-bar-dim" />RMS, after cursor</span>
        <span><i className="sw sw-cursor" />Cursor</span>
        <span><i className="sw sw-lane" />Recorded</span>
        <span><i className="sw sw-gap" />No recording</span>
        <span><i className="sw sw-edge" />Live edge</span>
        <span className="muted hint">
          Bars appear only for segments played in this browser session. Click to place the cursor.
        </span>
      </div>
    </Card>
  );
}
