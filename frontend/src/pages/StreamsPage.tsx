import { DvrPlayer } from '../components/player/DvrPlayer';
import { StreamList } from '../components/streams/StreamList';
import { EmptyState } from '../components/ui/States';
import { StatMini } from '../components/ui/Stat';
import { MAX_DVR_RANGE_S, SEG_S } from '../config';
import { useStreamStatuses, useStreams } from '../hooks/queries';

/** Live streams + DVR (PRD §5.3). `streamId` comes from /streams/$streamId. */
export function StreamsPage({ streamId }: { streamId?: string }) {
  const streams = useStreams();
  const statuses = useStreamStatuses(streams.data);
  const values = [...statuses.values()];
  const live = values.filter((s) => s.status.kind === 'live').length;
  const known = values.filter((s) => s.status.kind !== 'unknown').length;
  const selected = streams.data?.find((s) => s.id === streamId);

  return (
    <>
      <header className="view-head">
        <div>
          <h1>Live streams</h1>
          <p className="muted">
            Streamers push audio over WebSocket. Listeners get HLS in {SEG_S} s segments. <span className="ref">PRD §5</span>
          </p>
        </div>
        <div className="head-stats">
          <StatMini value={streams.isSuccess ? live : '—'} label="live" />
          <StatMini value={streams.isSuccess ? known - live : '—'} label="not live" />
          <StatMini value={`${SEG_S} s`} label="HLS segment" />
          <StatMini value={`${MAX_DVR_RANGE_S / 3600} h`} label="max DVR range" />
        </div>
      </header>

      <div className="streams-layout">
        <StreamList query={streams} statuses={statuses} selectedId={streamId} />
        {streamId ? (
          <DvrPlayer key={streamId} streamId={streamId} name={selected?.name ?? null} />
        ) : (
          <div className="card">
            <EmptyState title="No stream selected">Pick a streamer from the list to listen live or rewind.</EmptyState>
          </div>
        )}
      </div>
    </>
  );
}
