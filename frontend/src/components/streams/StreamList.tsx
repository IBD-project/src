import type { UseQueryResult } from '@tanstack/react-query';
import { useState } from 'react';
import type { SegmentSummary, StreamInfo } from '../../api/types';
import type { StreamStatus } from '../../lib/timeline';
import { Card, CardHead } from '../ui/Card';
import { Input } from '../ui/Input';
import { EmptyState, ErrorState, Skeleton } from '../ui/States';
import { StreamListItem } from './StreamListItem';

export function StreamList({
  query,
  statuses,
  selectedId,
}: {
  query: UseQueryResult<StreamInfo[]>;
  statuses: Map<string, { status: StreamStatus; recent: SegmentSummary[] | undefined }>;
  selectedId: string | undefined;
}) {
  const [filter, setFilter] = useState('');
  const q = filter.trim().toLowerCase();
  const items = (query.data ?? []).filter(
    (s) => !q || s.id.toLowerCase().includes(q) || (s.name ?? '').toLowerCase().includes(q),
  );

  let body;
  if (query.isPending) {
    body = (
      <ul className="stream-list" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <li key={i} className="stream-item skeleton-row">
            <Skeleton width={8} height={8} />
            <div className="si-text">
              <Skeleton width="60%" />
              <Skeleton width="85%" height={10} />
            </div>
          </li>
        ))}
      </ul>
    );
  } else if (query.isError) {
    body = (
      <div className="pad">
        <ErrorState
          title="Could not load streams"
          error={query.error}
          hint={
            <>
              <code>GET /api/streams</code> is a proposed core-backend endpoint, not implemented yet. A stream can still
              be opened directly at <code>/streams/&lt;uuid&gt;</code>.
            </>
          }
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  } else if (!items.length) {
    body = (
      <EmptyState compact title={query.data.length ? 'No streams match' : 'No streams yet'}>
        {query.data.length ? 'Try another filter.' : 'Streams appear once a streamer connects.'}
      </EmptyState>
    );
  } else {
    body = (
      <ul className="stream-list">
        {items.map((s) => {
          const st = statuses.get(s.id);
          return (
            <StreamListItem
              key={s.id}
              stream={s}
              status={st?.status ?? { kind: 'unknown' }}
              recent={st?.recent}
              active={s.id === selectedId}
            />
          );
        })}
      </ul>
    );
  }

  return (
    <Card className="stream-list-card">
      <CardHead
        title="Streamers"
        actions={
          <Input
            size="sm"
            type="search"
            aria-label="Filter streams"
            placeholder="Filter by name or id…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        }
      />
      {body}
    </Card>
  );
}
