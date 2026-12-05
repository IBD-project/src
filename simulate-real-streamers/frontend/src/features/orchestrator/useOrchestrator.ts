import { useState, useEffect, useCallback } from 'react';
import { AudioStreamerPayload, OrchestratorSettings } from './types';
import { orchestratorApi } from './api';
import { useModals } from '../../context/ModalContext';

export function useOrchestrator() {
  const [runningStreamerIds, setRunningStreamerIds] = useState<Set<string>>(new Set());
  const [settings, setSettings] = useState<OrchestratorSettings>({
    allowed_sample_rates: [8000, 12000, 16000, 24000, 48000],
    allowed_channels: [1, 2],
    allowed_chunk_seconds: [1, 2, 5, 10, 30, 60],
  });
  const [isLoading, setIsLoading] = useState(false);
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [isHealthy, setIsHealthy] = useState<boolean | null>(null);
  const { showError, showMessage } = useModals();

  const fetchRunningStreamers = useCallback(async () => {
    setIsLoading(true);
    try {
      const ids = await orchestratorApi.getRunningStreamers();
      setRunningStreamerIds(new Set(ids));
      setIsHealthy(true);
    } catch (err) {
      setIsHealthy(false);
      showError(err, 'Orchestrator Sync Error');
    } finally {
      setIsLoading(false);
    }
  }, [showError]);

  const fetchSettings = useCallback(async () => {
    try {
      const s = await orchestratorApi.getSettings();
      if (s && Object.keys(s).length > 0) {
        setSettings((prev) => ({ ...prev, ...s }));
      }
    } catch {
      // Defaults kept if settings endpoint is not populated
    }
  }, []);

  const startStreamer = async (payload: AudioStreamerPayload): Promise<boolean> => {
    setIsActionLoading(true);
    try {
      await orchestratorApi.startStreamer(payload);
      setRunningStreamerIds((prev) => new Set([...prev, payload.streamer_id]));

      const configSummary = payload.audio_config
        ? `\nConfig: ${payload.audio_config.sample_rate}Hz, ${payload.audio_config.num_channels}ch, ${payload.audio_config.chunk_seconds}s chunk.`
        : '';

      showMessage(
        `Streamer container started for audio streamer ${payload.streamer_id.slice(0, 8)}...${configSummary}`,
        'Streamer Started',
        'success'
      );
      return true;
    } catch (err) {
      showError(err, 'Failed to Start Streamer');
      return false;
    } finally {
      setIsActionLoading(false);
    }
  };

  const stopStreamer = async (streamerId: string): Promise<boolean> => {
    setIsActionLoading(true);
    try {
      await orchestratorApi.stopStreamer(streamerId);
      setRunningStreamerIds((prev) => {
        const next = new Set(prev);
        next.delete(streamerId);
        return next;
      });
      showMessage(
        `Streamer service stopped for audio streamer ${streamerId.slice(0, 8)}...`,
        'Streamer Stopped',
        'info'
      );
      return true;
    } catch (err) {
      showError(err, 'Failed to Stop Streamer');
      return false;
    } finally {
      setIsActionLoading(false);
    }
  };

  const stopAllStreamers = async (): Promise<boolean> => {
    setIsActionLoading(true);
    try {
      await orchestratorApi.stopAllStreamers();
      setRunningStreamerIds(new Set());
      showMessage(
        'All running streamer containers have been stopped.',
        'Emergency Stop Executed',
        'warning'
      );
      return true;
    } catch (err) {
      showError(err, 'Failed to Stop All Streamers');
      return false;
    } finally {
      setIsActionLoading(false);
    }
  };

  useEffect(() => {
    fetchRunningStreamers();
    fetchSettings();
  }, [fetchRunningStreamers, fetchSettings]);

  return {
    runningStreamerIds,
    settings,
    isLoading,
    isActionLoading,
    isHealthy,
    startStreamer,
    stopStreamer,
    stopAllStreamers,
    refreshRunning: fetchRunningStreamers,
  };
}
