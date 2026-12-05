import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useServiceHealth, useStreamStatuses, useStreams } from '../../hooks/queries';
import { Badge } from '../ui/Badge';
import { StreamsIcon, WaveIcon } from '../ui/icons';

function ServiceStatus() {
  const { hls, core } = useServiceHealth();
  const row = (label: string, q: typeof hls) => (
    <div className="svc-row">
      <span>{label}</span>
      <Badge tone={q.isSuccess ? 'ok' : q.isError ? 'danger' : 'neutral'}>
        {q.isSuccess ? 'up' : q.isError ? 'down' : '…'}
      </Badge>
    </div>
  );
  return (
    <div className="sidebar-foot">
      <h3>Services</h3>
      {row('hls-server', hls)}
      {row('core-backend', core)}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const streams = useStreams();
  const statuses = useStreamStatuses(streams.data);
  const liveCount = [...statuses.values()].filter((s) => s.status.kind === 'live').length;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <WaveIcon className="brand-mark" />
          <div>
            <strong>Sound Analysis</strong>
            <small>Real-time streams</small>
          </div>
        </div>
        <nav className="nav" aria-label="Main">
          <Link to="/" className="nav-item" activeProps={{ className: 'active' }} activeOptions={{ exact: false }}>
            <StreamsIcon />
            Live streams
            <span className="nav-count" aria-label={`${liveCount} live`}>
              {liveCount}
            </span>
          </Link>
        </nav>
        <ServiceStatus />
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
