import React, { useState } from 'react';
import { Search, Play, Square, Info, X, Terminal } from 'lucide-react';
import { AudioStreamer } from '../types';
import { AudioConfig, OrchestratorSettings, AudioStreamerPayload } from '../../orchestrator/types';
import { orchestratorApi } from '../../orchestrator/api';
import { AppError } from '../../../services/errorParser';
import { useModals } from '../../../context/ModalContext';
import { AudioStreamerStatusBadge } from './AudioStreamerStatusBadge';
import { Button } from '../../../components/ui/Button';
import { Spinner } from '../../../components/ui/Spinner';
import { CreateAudioStreamerConfigModal } from '../../orchestrator/components/CreateAudioStreamerConfigModal';
import { AudioStreamerConfigReminderModal } from '../../orchestrator/components/AudioStreamerConfigReminderModal';
import { StreamerAckModal } from '../../orchestrator/components/StreamerAckModal';

export interface AudioStreamerTableProps {
  audioStreamers: AudioStreamer[];
  runningStreamerIds: Set<string>;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: string;
  onStatusFilterChange: (status: string) => void;
  onStartStreamer: (payload: AudioStreamerPayload) => Promise<boolean>;
  onStopStreamer: (streamerId: string) => Promise<boolean>;
  onSelectLogsStreamer: (audioStreamer: AudioStreamer) => void;
  activeLogStreamerId?: string | null;
  isLoading: boolean;
  isActionLoading: boolean;
  orchestratorSettings: OrchestratorSettings;
}

export const AudioStreamerTable: React.FC<AudioStreamerTableProps> = ({
  audioStreamers,
  runningStreamerIds,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  onStartStreamer,
  onStopStreamer,
  onSelectLogsStreamer,
  activeLogStreamerId,
  isLoading,
  isActionLoading,
  orchestratorSettings,
}) => {
  const { showError } = useModals();

  const [activeStreamer, setActiveStreamer] = useState<AudioStreamer | null>(null);
  const [existingConfig, setExistingConfig] = useState<AudioConfig | null>(null);
  const [checkingStreamerId, setCheckingStreamerId] = useState<string | null>(null);

  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [isReminderModalOpen, setIsReminderModalOpen] = useState(false);
  const [isAckModalOpen, setIsAckModalOpen] = useState(false);
  const [isSubmittingConfig, setIsSubmittingConfig] = useState(false);

  const filterTabs = [
    { id: 'all', label: 'All' },
    { id: 'active', label: 'Active' },
    { id: 'pending', label: 'Pending' },
    { id: 'offline', label: 'Offline' },
    { id: 'revoked', label: 'Revoked' },
  ];

  const handleLaunchClick = async (audioStreamer: AudioStreamer) => {
    setCheckingStreamerId(audioStreamer.id);
    setActiveStreamer(audioStreamer);

    try {
      const config = await orchestratorApi.getAudioStreamerAudioConfig(audioStreamer.id);
      // Status OK: config exists -> launch streamer with audio_config unset -> open reminder modal
      const success = await onStartStreamer({ streamer_id: audioStreamer.id });
      if (success) {
        setExistingConfig(config);
        setIsReminderModalOpen(true);
      }
    } catch (err: unknown) {
      if (err instanceof AppError && err.statusCode === 404) {
        // Status NOT_FOUND: one-time setup required -> open CreateAudioStreamerConfigModal
        setIsConfigModalOpen(true);
      } else {
        showError(err, 'Failed to fetch audio streamer configuration');
      }
    } finally {
      setCheckingStreamerId(null);
    }
  };

  const handleShowConfigClick = async (audioStreamer: AudioStreamer) => {
    setCheckingStreamerId(audioStreamer.id);
    setActiveStreamer(audioStreamer);

    try {
      const config = await orchestratorApi.getAudioStreamerAudioConfig(audioStreamer.id);
      setExistingConfig(config);
      setIsReminderModalOpen(true);
    } catch (err: unknown) {
      if (err instanceof AppError && err.statusCode === 404) {
        showError(err, 'This audio streamer has not received an audio configuration yet');
      } else {
        showError(err, 'Failed to fetch audio streamer configuration');
      }
    } finally {
      setCheckingStreamerId(null);
    }
  };

  const handleCreateConfigSubmit = async (config: AudioConfig): Promise<boolean> => {
    if (!activeStreamer) return false;
    setIsSubmittingConfig(true);
    try {
      const success = await onStartStreamer({
        streamer_id: activeStreamer.id,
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
            placeholder="Search audio streamers by name or UUID..."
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

      {/* Fleet Summary Banner */}
      <div className="selected-fleet-banner">
        <span>
          Showing <strong>Audio Streamers Fleet</strong> ({audioStreamers.length} audio{' '}
          {audioStreamers.length === 1 ? 'streamer' : 'streamers'})
        </span>
      </div>

      {/* Table Data */}
      <div className="data-table-container">
        {isLoading && audioStreamers.length === 0 ? (
          <div style={{ padding: '36px', display: 'flex', justifyContent: 'center' }}>
            <Spinner label="Loading audio streamers..." />
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Audio Streamer Name & UUID</th>
                <th>Status</th>
                <th>Audio Profile</th>
                <th>Streamer Container</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {audioStreamers.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                    No audio streamers match the selected filters.
                  </td>
                </tr>
              ) : (
                audioStreamers.map((audioStreamer) => {
                  const isRunning = runningStreamerIds.has(audioStreamer.id);
                  const isRevoked = (audioStreamer.status || '').toLowerCase() === 'revoked';
                  const isLogsActive = activeLogStreamerId === audioStreamer.id;
                  const isChecking = checkingStreamerId === audioStreamer.id;

                  return (
                    <tr key={audioStreamer.id}>
                      <td>
                        <div className="streamer-name-cell">
                          <span className="streamer-name-title">{audioStreamer.name}</span>
                          <span className="streamer-id-mono">{audioStreamer.id}</span>
                        </div>
                      </td>
                      <td>
                        <AudioStreamerStatusBadge status={audioStreamer.status} />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={isChecking}
                          onClick={() => handleShowConfigClick(audioStreamer)}
                          title="View audio configuration"
                          aria-label={`View audio configuration for ${audioStreamer.name}`}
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
                            onClick={() => onSelectLogsStreamer(audioStreamer)}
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
                              onClick={() => onStopStreamer(audioStreamer.id)}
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
                              onClick={() => handleLaunchClick(audioStreamer)}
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
      <CreateAudioStreamerConfigModal
        isOpen={isConfigModalOpen}
        audioStreamer={activeStreamer}
        onClose={() => setIsConfigModalOpen(false)}
        onSubmit={handleCreateConfigSubmit}
        settings={orchestratorSettings}
        isSubmitting={isSubmittingConfig}
      />

      {/* Modal 2: Read-Only Reminder Modal (OK path) */}
      <AudioStreamerConfigReminderModal
        isOpen={isReminderModalOpen}
        audioStreamer={activeStreamer}
        config={existingConfig}
        onClose={() => setIsReminderModalOpen(false)}
      />

      {/* Modal 3: ACK Modal (Post-Setup Success) */}
      <StreamerAckModal
        isOpen={isAckModalOpen}
        audioStreamer={activeStreamer}
        onClose={() => setIsAckModalOpen(false)}
      />
    </div>
  );
};
