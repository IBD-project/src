import React from 'react';
import { Cpu, Radio, ShieldCheck } from 'lucide-react';
import { Card } from '../../../components/ui/Card';

export interface MetricsGridProps {
  totalStreamers: number;
  runningContainers: number;
  isOrchestratorOnline: boolean | null;
}

export const MetricsGrid: React.FC<MetricsGridProps> = ({
  totalStreamers,
  runningContainers,
  isOrchestratorOnline,
}) => {
  return (
    <div className="metrics-grid">
      <Card highlight="violet">
        <div className="metric-header">
          <span>Registered Audio Streamers</span>
          <Cpu size={16} color="var(--brand-violet)" />
        </div>
        <div className="metric-value">{totalStreamers}</div>
        <div className="metric-footer">Audio Streamer Provisioning Records</div>
      </Card>

      <Card highlight="green">
        <div className="metric-header">
          <span>Running Containers</span>
          <Radio size={16} color="var(--status-active)" />
        </div>
        <div className="metric-value" style={{ color: 'var(--status-active)' }}>
          {runningContainers}
        </div>
        <div className="metric-footer">Active Simulated Audio Streamers</div>
      </Card>

      <Card highlight="amber">
        <div className="metric-header">
          <span>Orchestrator Status</span>
          <ShieldCheck size={16} color={isOrchestratorOnline ? 'var(--status-active)' : 'var(--status-revoked)'} />
        </div>
        <div
          className="metric-value"
          style={{
            fontSize: '18px',
            color: isOrchestratorOnline === null ? 'var(--text-muted)' : isOrchestratorOnline ? 'var(--status-active)' : 'var(--status-revoked)',
          }}
        >
          {isOrchestratorOnline === null ? 'Checking...' : isOrchestratorOnline ? 'ONLINE' : 'UNREACHABLE'}
        </div>
        <div className="metric-footer">Docker Simulated Audio Streamers</div>
      </Card>
    </div>
  );
};
