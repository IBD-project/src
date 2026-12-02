import { useRef, useState } from 'react';
import { fmtHz, toDb } from '../../lib/audio';
import { setupCanvas, token } from '../../lib/canvas';
import { clamp } from '../../lib/time';
import { useAnimationFrame } from '../../hooks/useCanvasDraw';

/** Live charts driven by an AnalyserNode. They draw only while `active` (playing). */

export function Oscilloscope({ analyser, active }: { analyser: AnalyserNode; active: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const buf = useRef<Float32Array<ArrayBuffer>>(new Float32Array(analyser.fftSize));
  useAnimationFrame(active, () => {
    const canvas = ref.current;
    if (!canvas?.clientWidth) return;
    const { ctx, w, h } = setupCanvas(canvas);
    analyser.getFloatTimeDomainData(buf.current);
    const data = buf.current;
    ctx.strokeStyle = token('--chart-grid');
    ctx.beginPath();
    ctx.moveTo(0, h / 2 + 0.5);
    ctx.lineTo(w, h / 2 + 0.5);
    ctx.stroke();
    ctx.strokeStyle = token('--accent');
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < data.length; i++) {
      const x = (i / (data.length - 1)) * w;
      const y = h / 2 - clamp(data[i], -1, 1) * (h / 2 - 2);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  });
  return <canvas ref={ref} className="chart" role="img" aria-label="Waveform of the audio being played" />;
}

const BANDS = 64;
const F_MIN = 20;

/** Log-spaced bands from 20 Hz to Nyquist; each bar is the loudest FFT bin in its band. */
export function Spectrum({ analyser, sampleRate, active }: { analyser: AnalyserNode; sampleRate: number; active: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const buf = useRef<Float32Array<ArrayBuffer>>(new Float32Array(analyser.frequencyBinCount));
  const nyquist = sampleRate / 2;
  useAnimationFrame(active, () => {
    const canvas = ref.current;
    if (!canvas?.clientWidth) return;
    const { ctx, w, h } = setupCanvas(canvas);
    analyser.getFloatFrequencyData(buf.current);
    const data = buf.current;
    const binHz = nyquist / data.length;
    const { minDecibels: lo, maxDecibels: hi } = analyser;
    const bw = w / BANDS;
    ctx.fillStyle = token('--spectrum');
    for (let b = 0; b < BANDS; b++) {
      const f0 = F_MIN * (nyquist / F_MIN) ** (b / BANDS);
      const f1 = F_MIN * (nyquist / F_MIN) ** ((b + 1) / BANDS);
      const i0 = Math.floor(f0 / binHz);
      const i1 = Math.max(i0 + 1, Math.ceil(f1 / binHz));
      let peak = -Infinity;
      for (let i = i0; i < i1 && i < data.length; i++) peak = Math.max(peak, data[i]);
      const v = clamp((peak - lo) / (hi - lo), 0, 1);
      const bh = Math.max(1, v * (h - 1));
      ctx.fillRect(b * bw + 0.5, h - bh, Math.max(1, bw - 1), bh);
    }
  });
  return (
    <>
      <canvas ref={ref} className="chart" role="img" aria-label="Frequency spectrum of the audio being played" />
      <div className="axis-labels">
        <span>{fmtHz(F_MIN)}</span>
        <span>log scale · {analyser.minDecibels}…{analyser.maxDecibels} dB</span>
        <span>{fmtHz(nyquist)}</span>
      </div>
    </>
  );
}

/** Momentary RMS (one analyser window, ~43 ms at 48 kHz) as dBFS, with a 1.5 s peak hold. */
export function LevelMeter({ analyser, active }: { analyser: AnalyserNode; active: boolean }) {
  const buf = useRef<Float32Array<ArrayBuffer>>(new Float32Array(analyser.fftSize));
  const peak = useRef({ db: -Infinity, at: 0 });
  const [state, setState] = useState({ db: -Infinity, peakDb: -Infinity });
  const lastSet = useRef(0);

  useAnimationFrame(active, () => {
    analyser.getFloatTimeDomainData(buf.current);
    let sum = 0;
    for (const v of buf.current) sum += v * v;
    const db = toDb(Math.sqrt(sum / buf.current.length));
    const now = performance.now();
    if (db >= peak.current.db || now - peak.current.at > 1500) peak.current = { db, at: now };
    if (now - lastSet.current > 80) {
      lastSet.current = now;
      setState({ db, peakDb: peak.current.db });
    }
  });

  const pct = (db: number) => `${clamp((db + 60) / 60, 0, 1) * 100}%`;
  const show = active && Number.isFinite(state.db);
  return (
    <div className="meter" role="meter" aria-label="Signal level" aria-valuemin={-60} aria-valuemax={0}
      aria-valuenow={show ? Math.round(state.db) : -60}>
      <div className="meter-track">
        <i style={{ width: show ? pct(state.db) : 0 }} />
        {show && <b style={{ left: pct(state.peakDb) }} />}
      </div>
      <span className="meter-value">{show ? `${state.db.toFixed(1)} dBFS` : '— dBFS'}</span>
    </div>
  );
}
