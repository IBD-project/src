import { useRef } from 'react';
import { useSegments } from '../../hooks/queries';
import { useRmsVersion } from '../../state/rmsStore';
import { Badge, LiveDot } from '../ui/Badge';
import { Card } from '../ui/Card';
import { Popup } from '../ui/Popup';
import { HistogramCard } from './HistogramCard';
import { InfoGrid } from './InfoGrid';
import { SignalCard } from './SignalCard';
import { Transport } from './Transport';
import { useDvrController } from './useDvrController';

/** Player + DVR histogram + info + live signal for one stream. Remount (key) per stream. */
export function DvrPlayer({ streamId, name }: { streamId: string; name: string | null }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const dvr = useDvrController(streamId, audioRef);
  const rmsVersion = useRmsVersion();
  const viewTouchesNow = dvr.viewEndMs >= Date.now() - 1000;
  const segQ = useSegments(streamId, dvr.viewStartMs, dvr.viewEndMs, viewTouchesNow);

  const { status } = dvr;
  const lastEndMs = status.kind === 'live' || status.kind === 'offline' ? status.lastEndMs : null;

  return (
    <div className="dvr">
      {/* No native controls: the transport drives it. hls.js attaches MSE to it. */}
      <audio ref={audioRef} preload="none" />

      <Card className="player">
        <div className="player-top">
          <div>
            <h2>{name ?? 'Unnamed stream'}</h2>
            <p className="muted mono-sm">{streamId} · Opus in fMP4 over HLS</p>
          </div>
          {status.kind === 'live' ? (
            <Badge tone="live">
              <LiveDot live />
              Streaming
            </Badge>
          ) : (
            <Badge>{status.kind === 'unknown' ? 'Checking…' : status.kind === 'quiet' ? 'No recent audio' : 'Offline'}</Badge>
          )}
        </div>
        <Transport
          playing={dvr.playing}
          buffering={dvr.buffering}
          atLiveEdge={dvr.atLiveEdge}
          isLive={dvr.isLive}
          cursorMs={dvr.cursorMs}
          lastEndMs={lastEndMs}
          onTogglePlay={dvr.togglePlay}
          onStep={dvr.step}
          onLive={() => dvr.goLive(true)}
          onGoto={(ms) => dvr.seek(ms, dvr.playing)}
        />
        <Popup message={dvr.popup} onClose={dvr.closePopup} />
      </Card>

      <HistogramCard
        streamId={streamId}
        segments={segQ.data}
        segmentsError={segQ.error}
        onRetry={() => void segQ.refetch()}
        startMs={dvr.viewStartMs}
        endMs={dvr.viewEndMs}
        windowMs={dvr.windowMs}
        cursorMs={dvr.cursorMs}
        liveEdgeMs={dvr.isLive ? Date.now() : null}
        rmsVersion={rmsVersion}
        onWindow={dvr.setWindowMs}
        onPan={dvr.pan}
        onPick={(ms) => dvr.seek(ms, dvr.playing)}
      />

      <InfoGrid
        streamId={streamId}
        segments={segQ.data}
        cursorMs={dvr.cursorMs}
        startMs={dvr.viewStartMs}
        endMs={dvr.viewEndMs}
        rmsVersion={rmsVersion}
      />

      <SignalCard graph={dvr.graph} playing={dvr.playing} onVolume={dvr.setVolume} />
    </div>
  );
}
