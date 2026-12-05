import { useState, type MouseEvent } from 'react';
import type { SegmentSummary } from '../../api/types';
import { SEG_MS } from '../../config';
import { dbToUnit, fmtDb, toDb } from '../../lib/audio';
import { setupCanvas, token } from '../../lib/canvas';
import { clamp, fmtHM, fmtTime } from '../../lib/time';
import { segEndMs, segStartMs, slotOf } from '../../lib/timeline';
import { useCanvasDraw } from '../../hooks/useCanvasDraw';

interface Props {
  segments: readonly SegmentSummary[];
  startMs: number;
  endMs: number;
  cursorMs: number;
  /** Dashed red line at "now" when the stream is live. */
  liveEdgeMs: number | null;
  /** RMS of a played segment, undefined when not measured. */
  rmsOf: (startTs: number) => number | undefined;
  /** Bumps when new RMS values arrive. */
  rmsVersion: number;
  onPick: (ms: number) => void;
}

const TOP = 10;
const AXIS_H = 22;
const LANE_H = 6;
const LANE_GAP = 4;

/**
 * DVR bar chart over [startMs, endMs).
 * - Presence lane (bottom strip): recorded audio from hls-server /segments; gaps hatched red;
 *   white ticks mark discontinuities.
 * - Bars: RMS in dBFS of segments played in this browser session (frontend-computed). Segments
 *   not yet played have no bar.
 * When zoomed out, one bar groups several 6 s slots and shows the peak.
 */
export function SegmentHistogram(props: Props) {
  const { segments, startMs, endMs, cursorMs, liveEdgeMs, rmsOf, rmsVersion, onPick } = props;
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  const [tipX, setTipX] = useState(0);

  const ref = useCanvasDraw(
    (canvas) => {
      const { ctx, w, h } = setupCanvas(canvas);
      const span = endMs - startMs;
      const pxPerMs = w / span;
      const xOf = (t: number) => (t - startMs) * pxPerMs;
      const plotH = h - AXIS_H - TOP - LANE_H - LANE_GAP;
      const laneY = TOP + plotH + LANE_GAP;

      // Horizontal grid at -45/-30/-15/0 dBFS (with a -60 dB floor).
      ctx.strokeStyle = token('--chart-grid');
      ctx.lineWidth = 1;
      for (let g = 0.25; g <= 1; g += 0.25) {
        const y = Math.round(TOP + plotH * (1 - g)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Time ticks aligned to local time.
      const stepMin = [1, 2, 5, 10, 15, 30, 60, 120, 180].find((m) => m * 60_000 * pxPerMs >= 80) ?? 360;
      const step = stepMin * 60_000;
      const tz = new Date(startMs).getTimezoneOffset() * 60_000;
      ctx.font = `11px ${token('--font')}`;
      ctx.textAlign = 'center';
      for (let t = Math.ceil((startMs + tz) / step) * step - tz; t <= endMs; t += step) {
        const x = Math.round(xOf(t)) + 0.5;
        ctx.strokeStyle = token('--chart-grid');
        ctx.beginPath();
        ctx.moveTo(x, TOP);
        ctx.lineTo(x, laneY + LANE_H);
        ctx.stroke();
        ctx.fillStyle = token('--muted');
        ctx.fillText(fmtHM(t), clamp(x, 16, w - 16), h - 6);
      }

      // Index segments by slot.
      const bySlot = new Map<number, SegmentSummary>();
      for (const s of segments) bySlot.set(slotOf(segStartMs(s)), s);
      const firstRec = segments.length ? Math.min(...segments.map(segStartMs)) : Infinity;
      const lastRec = segments.length ? Math.max(...segments.map(segEndMs)) : -Infinity;

      const segPx = SEG_MS * pxPerMs;
      const per = Math.max(1, Math.ceil(3 / segPx));
      const firstSlot = slotOf(startMs);
      const lastSlot = Math.ceil(endMs / SEG_MS);
      const cursorSlot = slotOf(cursorMs);
      const hoverSlot = hoverMs == null ? null : slotOf(hoverMs);
      const bw = per * segPx;
      const inset = bw > 4 ? 1 : 0;
      const inGroup = (b: number, slot: number | null) => slot != null && slot >= b && slot < b + per;

      for (let b = firstSlot - (((firstSlot % per) + per) % per); b < lastSlot; b += per) {
        const x = xOf(b * SEG_MS);
        let recorded = false;
        let peakDb = -Infinity;
        for (let k = 0; k < per; k++) {
          const s = bySlot.get(b + k);
          if (!s) continue;
          recorded = true;
          const rms = rmsOf(s.start_ts);
          if (rms !== undefined) peakDb = Math.max(peakDb, toDb(rms));
          if (s.discontinuity && segPx >= 2) {
            ctx.fillStyle = token('--text');
            ctx.fillRect(Math.round(xOf(segStartMs(s))), laneY - 2, 1, LANE_H + 4);
          }
        }

        const t0 = b * SEG_MS;
        if (recorded) {
          ctx.fillStyle = token('--lane');
          ctx.fillRect(x, laneY, bw, LANE_H);
        } else if (t0 >= firstRec && t0 + SEG_MS <= lastRec) {
          ctx.fillStyle = token('--gap');
          ctx.fillRect(x, laneY, bw, LANE_H);
        }

        if (peakDb > -Infinity) {
          const bh = Math.max(1, dbToUnit(peakDb) * plotH);
          ctx.fillStyle = inGroup(b, cursorSlot)
            ? token('--cursor')
            : inGroup(b, hoverSlot)
              ? token('--accent-hover')
              : t0 < cursorMs
                ? token('--accent')
                : token('--accent-dim');
          ctx.fillRect(x + inset, TOP + plotH - bh, Math.max(1, bw - inset), bh);
        }
      }

      ctx.fillStyle = token('--chart-baseline');
      ctx.fillRect(0, TOP + plotH, w, 1);

      if (liveEdgeMs != null && liveEdgeMs >= startMs && liveEdgeMs <= endMs + 1) {
        const x = Math.round(Math.min(xOf(liveEdgeMs), w - 1)) + 0.5;
        ctx.strokeStyle = token('--live');
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x, TOP);
        ctx.lineTo(x, laneY + LANE_H);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (cursorMs >= startMs && cursorMs <= endMs) {
        const x = Math.round(xOf(cursorMs));
        ctx.fillStyle = token('--cursor');
        ctx.fillRect(x - 1, TOP - 4, 2, plotH + LANE_GAP + LANE_H + 4);
        ctx.beginPath();
        ctx.moveTo(x - 5, TOP - 8);
        ctx.lineTo(x + 5, TOP - 8);
        ctx.lineTo(x, TOP - 2);
        ctx.fill();
      }
    },
    [segments, startMs, endMs, cursorMs, liveEdgeMs, rmsVersion, hoverMs],
  );

  const msAt = (e: MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return startMs + ((e.clientX - r.left) / r.width) * (endMs - startMs);
  };

  const hoverSeg =
    hoverMs == null ? undefined : segments.find((s) => slotOf(segStartMs(s)) === slotOf(hoverMs));
  const hoverRms = hoverSeg ? rmsOf(hoverSeg.start_ts) : undefined;

  return (
    <div className="histogram-wrap">
      <canvas
        ref={ref}
        className="histogram"
        role="img"
        aria-label="Recorded audio and measured RMS per 6 second segment. Click to place the cursor."
        onMouseMove={(e) => {
          setHoverMs(msAt(e));
          setTipX(e.clientX - e.currentTarget.getBoundingClientRect().left);
        }}
        onMouseLeave={() => setHoverMs(null)}
        onClick={(e) => onPick(msAt(e))}
      />
      {hoverMs != null && (
        <div className="tooltip" style={{ left: tipX + 12, top: 6 }}>
          {fmtTime(slotOf(hoverMs) * SEG_MS)}
          <br />
          {hoverSeg ? (
            <>
              {(hoverSeg.duration_ms / 1000).toFixed(1)} s recorded
              {hoverSeg.discontinuity && ' · discontinuity'}
              <br />
              {hoverRms !== undefined ? <>RMS <b>{fmtDb(hoverRms)}</b></> : <span className="muted">Not played yet</span>}
            </>
          ) : (
            <span className="muted">No recording</span>
          )}
        </div>
      )}
    </div>
  );
}
