import { setupCanvas, token } from '../../lib/canvas';
import { clamp } from '../../lib/time';
import { useCanvasDraw } from '../../hooks/useCanvasDraw';
import { cx } from '../ui/cx';

/**
 * Minimal bar chart: `values` in [0, 1], one bar each, left to right. `null` draws nothing.
 * Used for sparklines. Colour is a CSS token name.
 */
export function BarCanvas({
  values,
  colorToken = '--accent',
  className,
  label,
}: {
  values: readonly (number | null)[];
  colorToken?: string;
  className?: string;
  label: string;
}) {
  const ref = useCanvasDraw(
    (canvas) => {
      const { ctx, w, h } = setupCanvas(canvas);
      const n = values.length;
      if (!n) return;
      const bw = w / n;
      const gap = bw > 4 ? 1 : 0;
      ctx.fillStyle = token(colorToken);
      values.forEach((v, i) => {
        if (v == null) return;
        const bh = Math.max(1, clamp(v, 0, 1) * (h - 1));
        ctx.fillRect(i * bw + gap / 2, h - bh, Math.max(1, bw - gap), bh);
      });
    },
    [values, colorToken],
  );
  return <canvas ref={ref} className={cx('chart', className)} role="img" aria-label={label} />;
}
