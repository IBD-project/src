import React, { useState } from 'react';
import { Search, Play, Square, Info, KeyRound, X, Terminal } from 'lucide-react';
import { Device } from '../types';
import { User } from '../../users/types';
import { AudioConfig, OrchestratorSettings, DevicePayload } from '../../orchestrator/types';
import { orchestratorApi } from '../../orchestrator/api';
import { AppError } from '../../../services/errorParser';
import { useModals } from '../../../context/ModalContext';
import { DeviceStatusBadge } from './DeviceStatusBadge';
import { Button } from '../../../components/ui/Button';
import { Spinner } from '../../../components/ui/Spinner';
import { CreateDeviceConfigModal } from '../../orchestrator/components/CreateDeviceConfigModal';
import { DeviceConfigReminderModal } from '../../orchestrator/components/DeviceConfigReminderModal';
import { StreamerAckModal } from '../../orchestrator/components/StreamerAckModal';

export interface DeviceTableProps {
  devices: Device[];
  users: User[];
  selectedUser: User | null;
  onClearUserFilter: () => void;
  runningDeviceIds: Set<string>;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: string;
  onStatusFilterChange: (status: string) => void;
  onStartStreamer: (payload: DevicePayload) => Promise<boolean>;
  onStopStreamer: (deviceId: string) => Promise<boolean>;
  onSelectLogsDevice: (device: Device) => void;
  activeLogDeviceId?: string | null;
  isLoading: boolean;
  isActionLoading: boolean;
  orchestratorSettings: OrchestratorSettings;
}

export const DeviceTable: React.FC<DeviceTableProps> = ({
  devices,
  users,
  selectedUser,
  onClearUserFilter,
  runningDeviceIds,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  onStartStreamer,
  onStopStreamer,
  onSelectLogsDevice,
  activeLogDeviceId,
  isLoading,
  isActionLoading,
  orchestratorSettings,
}) => {
  const { showError } = useModals();

  const [activeDevice, setActiveDevice] = useState<Device | null>(null);
  const [existingConfig, setExistingConfig] = useState<AudioConfig | null>(null);
  const [checkingDeviceId, setCheckingDeviceId] = useState<string | null>(null);

  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [isReminderModalOpen, setIsReminderModalOpen] = useState(false);
  const [isAckModalOpen, setIsAckModalOpen] = useState(false);
  const [isSubmittingConfig, setIsSubmittingConfig] = useState(false);

  const usersById = React.useMemo(() => {
    const map = new Map<string, User>();
    users.forEach((u) => map.set(u.id, u));
    return map;
  }, [users]);

  const filterTabs = [
    { id: 'all', label: 'All' },
    { id: 'active', label: 'Active' },
    { id: 'pending', label: 'Pending' },
    { id: 'offline', label: 'Offline' },
    { id: 'revoked', label: 'Revoked' },
  ];

  const handleLaunchClick = async (device: Device) => {
    setCheckingDeviceId(device.id);
    setActiveDevice(device);

    try {
      const config = await orchestratorApi.getDeviceAudioConfig(device.id);
      // Status OK: config exists -> launch streamer with audio_config unset -> open reminder modal
      const success = await onStartStreamer({ device_id: device.id });
      if (success) {
        setExistingConfig(config);
        setIsReminderModalOpen(true);
      }
    } catch (err: unknown) {
      if (err instanceof AppError && err.statusCode === 404) {
        // Status NOT_FOUND: one-time setup required -> open CreateDeviceConfigModal
        setIsConfigModalOpen(true);
      } else {
        showError(err, 'Failed to fetch device audio configuration');
      }
    } finally {
      setCheckingDeviceId(null);
    }
  };

  const handleShowConfigClick = async (device: Device) => {
    setCheckingDeviceId(device.id);
    setActiveDevice(device);

    try {
      const config = await orchestratorApi.getDeviceAudioConfig(device.id);
      setExistingConfig(config);
      setIsReminderModalOpen(true);
    } catch (err: unknown) {
      if (err instanceof AppError && err.statusCode === 404) {
        showError(err, 'This device has not received an audio configuration yet');
      } else {
        showError(err, 'Failed to fetch device audio configuration');
      }
    } finally {
      setCheckingDeviceId(null);
    }
  };

  const handleCreateConfigSubmit = async (config: AudioConfig): Promise<boolean> => {
    if (!activeDevice) return false;
    setIsSubmittingConfig(true);
    try {
      const success = await onStartStreamer({
        device_id: activeDevice.id,
        audio_config: config,
      });

      if (success) {
        setIsConfigModalOpen(false);
        setIsAckModalOpen(true);
        return true;
      }
      return false;
    } finally {
      setIsSubmittingConfig(false);
    }
  };

  return (
    <div className="panel-container" style={{ flex: 1 }}>
      {/* Table search & filter bar */}
      <div className="table-filter-bar">
        <div className="search-input-box">
          <Search size={14} className="search-icon" />
          <input
            type="text"
            className="search-input"
            placeholder="Search devices by name or UUID..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="btn btn-ghost btn-sm"
              style={{ padding: '2px 4px', color: 'var(--text-muted)' }}
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className="filter-tabs">
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              className={`filter-tab-btn ${statusFilter === tab.id ? 'active' : ''}`}
              onClick={() => onStatusFilterChange(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Selected Owner Banner */}
      <div className="selected-user-banner">
        {selectedUser ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
            <span>
              Filtered by User: <strong>{selectedUser.first_name} {selectedUser.last_name}</strong> (@{selectedUser.username})
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={onClearUserFilter}
              style={{ padding: '2px 8px', fontSize: '11px' }}
              leftIcon={<X size={11} />}
            >
              Clear Filter
            </Button>
          </div>
        ) : (
          <span>
            Showing <strong>Global Fleet</strong> ({devices.length} devices)
          </span>
        )}
      </div>

      {/* Table Data */}
      <div className="data-table-container">
        {isLoading && devices.length === 0 ? (
          <div style={{ padding: '36px', display: 'flex', justifyContent: 'center' }}>
            <Spinner label="Loading devices..." />
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Device Name & UUID</th>
                <th>Owner (Tenant)</th>
                <th>Status & Key Validity</th>
                <th>Audio Profile</th>
                <th>Streamer Container</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {devices.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                    No IoT devices match the selected filters.
                  </td>
                </tr>
              ) : (
                devices.map((device) => {
                  const owner = usersById.get(device.owner_id);
                  const isRunning = runningDeviceIds.has(device.id);
                  const isRevoked = (device.status || '').toLowerCase() === 'revoked';
                  const isLogsActive = activeLogDeviceId === device.id;
                  const isChecking = checkingDeviceId === device.id;

                  return (
                    <tr key={device.id}>
                      <td>
                        <div className="device-name-cell">
                          <span className="device-name-title">{device.name}</span>
                          <span className="device-id-mono">{device.id}</span>
                        </div>
                      </td>
                      <td>
                        {owner ? (
                          <div>
                            <div style={{ fontSize: '12.5px', fontWeight: 500, color: 'var(--text-primary)' }}>
                              {owner.first_name} {owner.last_name}
                            </div>
                            <div style={{ fontSize: '11px', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                              @{owner.username}
                            </div>
                          </div>
                        ) : (
                          <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                            {device.owner_id ? device.owner_id.slice(0, 8) : 'Unknown'}
                          </span>
                        )}
                      </td>
                      <td>
                        <DeviceStatusBadge status={device.status} />
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '4px', fontFamily: 'var(--font-mono)' }}>
                          <KeyRound size={10} />
                          <span>Valid: {device.enc_key_valid_for || '24h'}</span>
                        </div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={isChecking}
                          onClick={() => handleShowConfigClick(device)}
                          title="View audio configuration"
                          aria-label={`View audio configuration for ${device.name}`}
                        >
                          <Info size={16} color="var(--brand-cyan)" />
                        </button>
                      </td>
                      <td>
                        <div className={`docker-status-pill ${isRunning ? 'running' : 'stopped'}`}>
                          <span className="docker-pulse-dot" />
                          <span>{isRunning ? 'RUNNING' : 'STOPPED'}</span>
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '6px' }}>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => onSelectLogsDevice(device)}
                            leftIcon={<Terminal size={12} />}
                            title="Inspect live container logs"
                            className={isLogsActive ? 'active' : ''}
                          >
                            Logs
                          </Button>

                          {isRunning ? (
                            <Button
                              variant="danger"
                              size="sm"
                              disabled={isActionLoading}
                              onClick={() => onStopStreamer(device.id)}
                              leftIcon={<Square size={12} fill="currentColor" />}
                              title="Stop streamer container"
                            >
                              Stop
                            </Button>
                          ) : (
                            <Button
                              variant="success"
                              size="sm"
                              isLoading={isChecking}
                              disabled={isRevoked || isActionLoading || isChecking}
                              onClick={() => handleLaunchClick(device)}
                              leftIcon={<Play size={12} fill="currentColor" />}
                              title={isRevoked ? 'Certificate is revoked' : 'Launch audio streamer container'}
                            >
                              Launch
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Modal 1: Initial Setup Modal (NOT_FOUND path) */}
      <CreateDeviceConfigModal
        isOpen={isConfigModalOpen}
        device={activeDevice}
        onClose={() => setIsConfigModalOpen(false)}
        onSubmit={handleCreateConfigSubmit}
        settings={orchestratorSettings}
        isSubmitting={isSubmittingConfig}
      />

      {/* Modal 2: Read-Only Reminder Modal (OK path) */}
      <DeviceConfigReminderModal
        isOpen={isReminderModalOpen}
        device={activeDevice}
        config={existingConfig}
        onClose={() => setIsReminderModalOpen(false)}
      />

      {/* Modal 3: ACK Modal (Post-Setup Success) */}
      <StreamerAckModal
        isOpen={isAckModalOpen}
        device={activeDevice}
        onClose={() => setIsAckModalOpen(false)}
      />
    </div>
  );
};
