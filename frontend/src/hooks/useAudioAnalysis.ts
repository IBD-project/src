import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export type RmsMode = 'exact' | 'approx';

export interface AudioGraph {
  analyser: AnalyserNode;
  sampleRate: number;
  rmsMode: RmsMode;
}

const WORKLET_URL = `${import.meta.env.BASE_URL}worklets/rms-processor.js`;

/**
 * Web Audio graph on the <audio> element that hls.js feeds:
 *
 *   MediaElementSource -> Gain (volume) -> destination
 *                      -> Analyser       (waveform, spectrum, level meter)
 *                      -> RMS worklet    (sum of squares, every sample)
 *
 * The analyser and RMS taps sit before the gain, so the volume slider does not change measured
 * values. The AudioContext must be created inside a user gesture (autoplay policy), so call
 * `ensure()` from click handlers. AudioWorklet needs a secure context (https or localhost).
 * Without it, RMS falls back to sampling the analyser ("approx": mono downmix, overlapping windows).
 */
export function useAudioAnalysis(
  audioRef: RefObject<HTMLAudioElement | null>,
  onRms: (sumSq: number, count: number) => void,
) {
  const [graph, setGraph] = useState<AudioGraph | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const pendingRef = useRef<Promise<void> | null>(null);
  const intervalRef = useRef<number | null>(null);
  const onRmsRef = useRef(onRms);
  onRmsRef.current = onRms;

  const ensure = useCallback(() => {
    const existing = ctxRef.current;
    if (existing) return existing.state === 'suspended' ? existing.resume() : Promise.resolve();
    if (pendingRef.current) return pendingRef.current;

    const audio = audioRef.current;
    if (!audio) return Promise.resolve();

    pendingRef.current = (async () => {
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      // Can only be called once per element, so the graph lives as long as the element.
      const src = ctx.createMediaElementSource(audio);
      const gain = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.7;
      src.connect(gain).connect(ctx.destination);
      src.connect(analyser);
      gainRef.current = gain;

      let rmsMode: RmsMode = 'approx';
      if (ctx.audioWorklet) {
        try {
          await ctx.audioWorklet.addModule(WORKLET_URL);
          // One silent output, connected so the node is always pulled by the render graph.
          const node = new AudioWorkletNode(ctx, 'rms-processor', { outputChannelCount: [1] });
          node.port.onmessage = (e: MessageEvent<{ sumSq: number; count: number }>) =>
            onRmsRef.current(e.data.sumSq, e.data.count);
          src.connect(node).connect(ctx.destination);
          rmsMode = 'exact';
        } catch (err) {
          console.warn('RMS worklet unavailable, falling back to analyser sampling', err);
        }
      }
      if (rmsMode === 'approx') {
        const buf = new Float32Array(analyser.fftSize);
        intervalRef.current = window.setInterval(() => {
          analyser.getFloatTimeDomainData(buf);
          let sumSq = 0;
          for (const v of buf) sumSq += v * v;
          onRmsRef.current(sumSq, buf.length);
        }, Math.floor((analyser.fftSize / ctx.sampleRate) * 1000));
      }

      setGraph({ analyser, sampleRate: ctx.sampleRate, rmsMode });
    })();
    return pendingRef.current;
  }, [audioRef]);

  const setVolume = useCallback((v: number) => {
    if (gainRef.current) gainRef.current.gain.value = v;
  }, []);

  useEffect(
    () => () => {
      if (intervalRef.current != null) window.clearInterval(intervalRef.current);
      void ctxRef.current?.close();
    },
    [],
  );

  return { graph, ensure, setVolume };
}
