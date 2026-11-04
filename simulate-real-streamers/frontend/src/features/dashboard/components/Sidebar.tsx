import React, { useState, useEffect } from 'react';
import { Radio, Users, Cpu, Layers, Key, Volume2, HardDrive } from 'lucide-react';

export interface SidebarProps {
  runningCount: number;
  totalUsers: number;
  totalDevices: number;
  activeTab: 'devices' | 'users' | 'audio';
  onTabChange: (tab: 'devices' | 'users' | 'audio') => void;
  audioCount?: number;
}

// GET /health/check/stream-relay: status flags of the services the orchestrator monitors
interface StreamRelayHealthResponse {
  enc_keys_api_ok: boolean;
  audio_gateway_ok: boolean;
  message: string;
}

export const Sidebar: React.FC<SidebarProps> = ({
  runningCount,
  totalUsers,
  totalDevices,
  activeTab,
  onTabChange,
  audioCount,
}) => {
  const [relayStatus, setRelayStatus] = useState<'online' | 'offline'>('online');
  const [orchestratorStatus, setOrchestratorStatus] = useState<'online' | 'offline'>('online');
  const [encKeysStatus, setEncKeysStatus] = useState<'online' | 'offline'>('offline');
  const [audioGatewayStatus, setAudioGatewayStatus] = useState<'online' | 'offline'>('offline');

  useEffect(() => {
    let isMounted = true;

    const checkHealth = async () => {
      // 1. Stream Relay backend check
      try {
        const ctrl = new AbortController();
        const timeout = setTimeout(() => ctrl.abort(), 3500);
        const res = await fetch('/api/relay/health', { signal: ctrl.signal });
        clearTimeout(timeout);
        if (isMounted) {
          setRelayStatus(res.ok || (res.status > 0 && res.status < 500) ? 'online' : 'offline');
        }
      } catch {
        if (isMounted) {
          setRelayStatus('offline');
        }
      }

      // 2. Orchestrator check
      try {
        const ctrl = new AbortController();
        const timeout = setTimeout(() => ctrl.abort(), 3500);
        const res = await fetch('/api/orchestrator/health/check', { signal: ctrl.signal });
        clearTimeout(timeout);
        if (isMounted) {
          setOrchestratorStatus(res.ok || (res.status > 0 && res.status < 500) ? 'online' : 'offline');
        }
      } catch {
        if (isMounted) {
          setOrchestratorStatus('offline');
        }
      }

      // 3. Services monitored by the orchestrator (enc keys API, audio gateway)
      try {
        const ctrl = new AbortController();
        const timeout = setTimeout(() => ctrl.abort(), 3500);
        const res = await fetch('/api/orchestrator/health/check/stream-relay', { signal: ctrl.signal });
        clearTimeout(timeout);
        const data: StreamRelayHealthResponse | null = res.ok ? await res.json().catch(() => null) : null;
        if (isMounted) {
          setEncKeysStatus(data?.enc_keys_api_ok ? 'online' : 'offline');
          setAudioGatewayStatus(data?.audio_gateway_ok ? 'online' : 'offline');
        }
      } catch {
        if (isMounted) {
          setEncKeysStatus('offline');
          setAudioGatewayStatus('offline');
        }
      }
    };

    checkHealth();
    const interval = setInterval(checkHealth, 10000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

  return (
    <aside className="admin-sidebar">
      <div className="sidebar-header">
        <div className="brand-logo-box">
          <Radio size={20} color="#FFFFFF" />
        </div>
        <div className="brand-text">
          <span className="brand-title">STREAMER LAB</span>
          <span className="brand-subtitle">IoT Audio Sentry</span>
        </div>
      </div>

      <nav className="sidebar-nav">
        <div className="nav-section-title">Telemetry & Control</div>

        <button
          type="button"
          className={`nav-link-btn ${activeTab === 'devices' ? 'active' : ''}`}
          onClick={() => onTabChange('devices')}
        >
          <Layers size={16} />
          <span>Device Matrix</span>
          <span className="nav-badge active-count">{runningCount} Running</span>
        </button>

        <button
          type="button"
          className={`nav-link-btn ${activeTab === 'users' ? 'active' : ''}`}
          onClick={() => onTabChange('users')}
        >
          <Users size={16} />
          <span>Users Directory</span>
          <span className="nav-badge">{totalUsers}</span>
        </button>

        <button
          type="button"
          className={`nav-link-btn ${activeTab === 'audio' ? 'active' : ''}`}
          onClick={() => onTabChange('audio')}
          aria-label="Audio Storage"
        >
          <HardDrive size={16} />
          <span>Audio Storage</span>
          {audioCount !== undefined && <span className="nav-badge">{audioCount}</span>}
        </button>

        <div className="nav-section-title" style={{ marginTop: '16px' }}>
          Infrastructure
        </div>
        <div style={{ padding: '8px 12px', fontSize: '11px', color: 'var(--text-muted)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
            <Cpu size={12} color="var(--brand-cyan)" />
            <span>Devices Provisioned: {totalDevices}</span>
          </div>
        </div>

        <div className="nav-section-title" style={{ marginTop: '12px' }}>
          Architecture Bridges
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', padding: '0 4px' }}>
          {/* Stream Relay backend */}
          <div
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                <svg
                  viewBox="0 0 24 24"
                  width="15"
                  height="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  style={{ flexShrink: 0, opacity: 0.8 }}
                >
                  <polyline points="16 18 22 12 16 6" />
                  <polyline points="8 6 2 12 8 18" />
                </svg>
                <span
                  title="Stream Relay backend"
                  style={{
                    fontWeight: 500,
                    fontSize: '11px',
                    color: 'var(--text-secondary)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  Stream Relay backend
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
                <span
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    backgroundColor: relayStatus === 'online' ? '#10B981' : '#EF4444',
                    boxShadow: relayStatus === 'online' ? '0 0 6px rgba(16, 185, 129, 0.7)' : '0 0 6px rgba(239, 68, 68, 0.7)',
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 600,
                    color: relayStatus === 'online' ? '#10B981' : '#EF4444',
                  }}
                >
                  {relayStatus === 'online' ? 'Online' : 'Offline'}
                </span>
              </div>
            </div>

            <div style={{ paddingLeft: '23px', display: 'flex', alignItems: 'center' }}>
              <span
                className="nav-badge"
                style={{
                  color: '#10B981',
                  fontSize: '9px',
                  padding: '1px 5px',
                  fontFamily: 'var(--font-mono, monospace)',
                }}
              >
                host.docker.internal:3030
              </span>
            </div>
          </div>

          {/* Orchestrator */}
          <div
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                <svg
                  viewBox="0 0 24 24"
                  width="15"
                  height="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  style={{ flexShrink: 0, opacity: 0.8 }}
                >
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
                  <path d="M2 12h20" />
                </svg>
                <span
                  title="Orchestrator"
                  style={{
                    fontWeight: 500,
                    fontSize: '11px',
                    color: 'var(--text-secondary)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  Orchestrator
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
                <span
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    backgroundColor: orchestratorStatus === 'online' ? '#10B981' : '#EF4444',
                    boxShadow: orchestratorStatus === 'online' ? '0 0 6px rgba(16, 185, 129, 0.7)' : '0 0 6px rgba(239, 68, 68, 0.7)',
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 600,
                    color: orchestratorStatus === 'online' ? '#10B981' : '#EF4444',
                  }}
                >
                  {orchestratorStatus === 'online' ? 'Online' : 'Offline'}
                </span>
              </div>
            </div>

            <div style={{ paddingLeft: '23px', display: 'flex', alignItems: 'center' }}>
              <span
                className="nav-badge"
                style={{
                  color: '#06B6D4',
                  fontSize: '9px',
                  padding: '1px 5px',
                  fontFamily: 'var(--font-mono, monospace)',
                }}
              >
                :8000
              </span>
            </div>
          </div>

          {/* Encryption Keys API */}
          <div
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                <Key size={14} style={{ flexShrink: 0, opacity: 0.8 }} />
                <span
                  title="Encryption Keys API"
                  style={{
                    fontWeight: 500,
                    fontSize: '11px',
                    color: 'var(--text-secondary)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  Enc Keys API
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
                <span
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    backgroundColor: encKeysStatus === 'online' ? '#10B981' : '#EF4444',
                    boxShadow: encKeysStatus === 'online' ? '0 0 6px rgba(16, 185, 129, 0.7)' : '0 0 6px rgba(239, 68, 68, 0.7)',
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 600,
                    color: encKeysStatus === 'online' ? '#10B981' : '#EF4444',
                  }}
                >
                  {encKeysStatus === 'online' ? 'Online' : 'Offline'}
                </span>
              </div>
            </div>

            <div style={{ paddingLeft: '22px', display: 'flex', alignItems: 'center' }}>
              <span
                className="nav-badge"
                style={{
                  color: '#A855F7',
                  fontSize: '9px',
                  padding: '1px 5px',
                  fontFamily: 'var(--font-mono, monospace)',
                }}
              >
                :7070
              </span>
            </div>
          </div>

          {/* Audio Gateway */}
          <div
            style={{
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                <Volume2 size={14} style={{ flexShrink: 0, opacity: 0.8 }} />
                <span
                  title="Audio Gateway"
                  style={{
                    fontWeight: 500,
                    fontSize: '11px',
                    color: 'var(--text-secondary)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  Audio Gateway
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
                <span
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    backgroundColor: audioGatewayStatus === 'online' ? '#10B981' : '#EF4444',
                    boxShadow: audioGatewayStatus === 'online' ? '0 0 6px rgba(16, 185, 129, 0.7)' : '0 0 6px rgba(239, 68, 68, 0.7)',
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 600,
                    color: audioGatewayStatus === 'online' ? '#10B981' : '#EF4444',
                  }}
                >
                  {audioGatewayStatus === 'online' ? 'Online' : 'Offline'}
                </span>
              </div>
            </div>

            <div style={{ paddingLeft: '22px', display: 'flex', alignItems: 'center' }}>
              <span
                className="nav-badge"
                style={{
                  color: '#F59E0B',
                  fontSize: '9px',
                  padding: '1px 5px',
                  fontFamily: 'var(--font-mono, monospace)',
                }}
              >
                :4444
              </span>
            </div>
          </div>
        </div>
      </nav>

      <div className="sidebar-footer">
        <div className="api-status-card">
          <div className="api-status-row">
            <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Dual API Gateway</span>
            <span className="status-dot-indicator" />
          </div>
          <div className="api-status-row" style={{ color: 'var(--text-muted)', fontSize: '10px', fontFamily: 'var(--font-mono)' }}>
            <span>Relay + Swarm</span>
            <span>CRUD Mode</span>
          </div>
        </div>
      </div>
    </aside>
  );
};
