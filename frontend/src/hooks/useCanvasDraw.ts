import { useEffect, useRef } from 'react';

/**
 * Calls `draw` whenever `deps` change and whenever the canvas is resized.
 * `draw` receives the canvas. Use lib/canvas.setupCanvas inside it.
 */
export function useCanvasDraw(draw: (canvas: HTMLCanvasElement) => void, deps: readonly unknown[]) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => drawRef.current(canvas));
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (ref.current && ref.current.clientWidth) draw(ref.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return ref;
}

/** requestAnimationFrame loop while `active`. Stops when the tab hides; the browser pauses rAF. */
export function useAnimationFrame(active: boolean, frame: () => void) {
  const frameRef = useRef(frame);
  frameRef.current = frame;
  useEffect(() => {
    if (!active) return;
    let id = 0;
    const loop = () => {
      frameRef.current();
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [active]);
}
