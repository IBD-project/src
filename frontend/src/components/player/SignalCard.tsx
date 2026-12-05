import { useState } from 'react';
import type { AudioGraph } from '../../hooks/useAudioAnalysis';
import { LevelMeter, Oscilloscope, Spectrum } from '../charts/SignalCharts';
import { Badge } from '../ui/Badge';
import { Card, CardHead } from '../ui/Card';
import { EmptyState } from '../ui/States';

/** Live view of the audio being played: level, waveform, spectrum. Computed in the browser. */
export function SignalCard({
  graph,
  playing,
  onVolume,
}: {
  graph: AudioGraph | null;
  playing: boolean;
  onVolume: (v: number) => void;
}) {
  const [volume, setVolume] = useState(1);
  return (
    <Card>
      <CardHead
        title="Audio signal"
        actions={
          <div className="toolbar">
            {graph && (
              <Badge tone={graph.rmsMode === 'exact' ? 'ok' : 'warn'}>
                RMS {graph.rmsMode === 'exact' ? 'exact (AudioWorklet)' : 'approx. (no AudioWorklet)'}
              </Badge>
            )}
            <label className="field-inline">
              <span>Volume</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  onVolume(v);
                }}
              />
            </label>
          </div>
        }
      />
      {!graph ? (
        <EmptyState compact title="No audio yet">
          Press play. The waveform, spectrum and level are computed from what you hear.
        </EmptyState>
      ) : (
        <>
          <LevelMeter analyser={graph.analyser} active={playing} />
          <div className="signal-grid">
            <div>
              <h3>Waveform</h3>
              <div className="chart-wrap">
                <Oscilloscope analyser={graph.analyser} active={playing} />
              </div>
            </div>
            <div>
              <h3>Spectrum</h3>
              <div className="chart-wrap">
                <Spectrum analyser={graph.analyser} sampleRate={graph.sampleRate} active={playing} />
              </div>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
