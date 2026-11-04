import { useState, useEffect, useCallback } from 'react';
import { DevicePayload, OrchestratorSettings } from './types';
import { orchestratorApi } from './api';
import { useModals } from '../../context/ModalContext';

export function useOrchestrator() {
  const [runningDeviceIds, setRunningDeviceIds] = useState<Set<string>>(new Set());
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
      const ids = await orchestratorApi.getRunningDevices();
      setRunningDeviceIds(new Set(ids));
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

  const startStreamer = async (payload: DevicePayload): Promise<boolean> => {
    setIsActionLoading(true);
    try {
      await orchestratorApi.startStreamer(payload);
      setRunningDeviceIds((prev) => new Set([...prev, payload.device_id]));

      const configSummary = payload.audio_config
        ? `\nConfig: ${payload.audio_config.sample_rate}Hz, ${payload.audio_config.num_channels}ch, ${payload.audio_config.chunk_seconds}s chunk.`
        : '';

      showMessage(
        `Streamer container started for device ${payload.device_id.slice(0, 8)}...${configSummary}`,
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

  const stopStreamer = async (deviceId: string): Promise<boolean> => {
    setIsActionLoading(true);
    try {
      await orchestratorApi.stopStreamer(deviceId);
      setRunningDeviceIds((prev) => {
        const next = new Set(prev);
        next.delete(deviceId);
        return next;
      });
      showMessage(
        `Streamer service stopped for device ${deviceId.slice(0, 8)}...`,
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
      setRunningDeviceIds(new Set());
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
    runningDeviceIds,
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
