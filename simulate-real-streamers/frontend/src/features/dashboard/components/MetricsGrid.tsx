import React from 'react';
import { Users, Cpu, Radio, ShieldCheck } from 'lucide-react';
import { Card } from '../../../components/ui/Card';

export interface MetricsGridProps {
  totalUsers: number;
  totalDevices: number;
  runningContainers: number;
  isOrchestratorOnline: boolean | null;
}

export const MetricsGrid: React.FC<MetricsGridProps> = ({
  totalUsers,
  totalDevices,
  runningContainers,
  isOrchestratorOnline,
}) => {
  return (
    <div className="metrics-grid">
      <Card highlight="cyan">
        <div className="metric-header">
          <span>Total Users</span>
          <Users size={16} color="var(--brand-cyan)" />
        </div>
        <div className="metric-value">{totalUsers}</div>
        <div className="metric-footer">Stream Relay Account Tenants</div>
      </Card>

      <Card highlight="violet">
        <div className="metric-header">
          <span>Registered Devices</span>
          <Cpu size={16} color="var(--brand-violet)" />
        </div>
        <div className="metric-value">{totalDevices}</div>
        <div className="metric-footer">Hardware Provisioning Records</div>
      </Card>

      <Card highlight="green">
        <div className="metric-header">
          <span>Running Containers</span>
          <Radio size={16} color="var(--status-active)" />
        </div>
        <div className="metric-value" style={{ color: 'var(--status-active)' }}>
          {runningContainers}
        </div>
        <div className="metric-footer">Active Simulated IoT Devices</div>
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
        <div className="metric-footer">Docker Simulated IoT Devices</div>
      </Card>
    </div>
  );
};

