import { request } from '../../services/httpClient';
import { normalizePage, normalizePageSize } from '../../services/pagination';
import {
  DevicePayload,
  OrchestratorSettings,
  HealthCheckResponse,
  AudioListResponse,
  AudioConfig,
} from './types';

export const orchestratorApi = {
  async getHealthCheck(): Promise<HealthCheckResponse> {
    return request<HealthCheckResponse>('/api/orchestrator', '/health/check', {
      method: 'GET',
      errorContextTitle: 'Orchestrator Health Check Failed',
    });
  },

  async getDeviceAudioConfig(deviceId: string): Promise<AudioConfig> {
    return request<AudioConfig>('/api/orchestrator', `/devices/${encodeURIComponent(deviceId)}/config`, {
      method: 'GET',
      errorContextTitle: 'Failed to fetch device audio config',
    });
  },

  async getRunningDevices(): Promise<string[]> {
    const raw = await request<unknown>('/api/orchestrator', '/devices', {
      method: 'GET',
      errorContextTitle: 'Failed to fetch running streamer services',
    });

    if (Array.isArray(raw)) {
      return raw.map((item) => (typeof item === 'string' ? item : String(item?.id || item?.device_id || '')));
    }
    return [];
  },

  async startStreamer(payload: DevicePayload): Promise<unknown> {
    return request<unknown>('/api/orchestrator', '/devices', {
      method: 'POST',
      body: JSON.stringify(payload),
      errorContextTitle: 'Failed to start streamer container',
    });
  },

  async getAudioList(params?: { page?: number; page_size?: number }): Promise<AudioListResponse> {
    const validatedPageSize = normalizePageSize(params?.page_size);

    return request<AudioListResponse>('/api/orchestrator', '/audio/list', {
      method: 'GET',
      params: {
        page: normalizePage(params?.page),
        page_size: validatedPageSize,
      },
      errorContextTitle: 'Failed to fetch audio file list',
    });
  },

  async stopStreamer(deviceId: string): Promise<unknown> {
    return request<unknown>('/api/orchestrator', `/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
      errorContextTitle: `Failed to stop streamer service (${deviceId})`,
    });
  },

  async stopAllStreamers(): Promise<unknown> {
    return request<unknown>('/api/orchestrator', '/devices', {
      method: 'DELETE',
      errorContextTitle: 'Failed to stop all streamer services',
    });
  },

  async getRunningCount(): Promise<number> {
    const raw = await request<unknown>('/api/orchestrator', '/devices/num', {
      method: 'GET',
      errorContextTitle: 'Failed to fetch running streamers count',
    });

    if (typeof raw === 'number') {
      return raw;
    }
    if (raw && typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      if (typeof obj.count === 'number') return obj.count;
      if (typeof obj.num === 'number') return obj.num;
    }
    return 0;
  },

  async getSettings(): Promise<OrchestratorSettings> {
    return request<OrchestratorSettings>('/api/orchestrator', '/settings', {
      method: 'GET',
      errorContextTitle: 'Failed to fetch orchestrator settings',
    });
  },
};

