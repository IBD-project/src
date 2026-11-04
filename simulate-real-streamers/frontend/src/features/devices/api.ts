import { request } from '../../services/httpClient';
import { CreateDevicePayload, Device, KeyRotationOption } from './types';

export const devicesApi = {
  /**
   * List all registered devices: GET /api/devices
   */
  async listDevices(ownerId?: string): Promise<Device[]> {
    const raw = await request<unknown>('/api/relay', '/api/devices', {
      method: 'GET',
      params: ownerId ? { owner_id: ownerId } : undefined,
      errorContextTitle: 'Failed to fetch devices',
    });

    if (Array.isArray(raw)) {
      return raw.map(normalizeDevice);
    }
    if (raw && typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      if (Array.isArray(obj.items)) {
        return obj.items.map(normalizeDevice);
      }
      if (Array.isArray(obj.devices)) {
        return obj.devices.map(normalizeDevice);
      }
      // Single object returned
      if (obj.name || obj.id || obj.device_id) {
        return [normalizeDevice(obj)];
      }
    }
    return [];
  },

  /**
   * Register a new device: POST /api/devices
   */
  async createDevice(payload: CreateDevicePayload): Promise<Device> {
    const body: Record<string, unknown> = {
      name: payload.name,
      owner_id: payload.owner_id,
      enc_key_valid_for: payload.enc_key_valid_for,
    };

    const raw = await request<unknown>('/api/relay', '/api/devices', {
      method: 'POST',
      body: JSON.stringify(body),
      errorContextTitle: 'Failed to register device',
    });

    // POST /api/devices does not echo `name` (or the other submitted fields) back,
    // so fall back to the payload values for anything the response omits.
    return normalizeDevice({
      ...body,
      ...((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>),
    });
  },

  /**
   * List allowed key validity periods: GET /api/devices/key-rotation-options
   */
  async listKeyRotationOptions(): Promise<KeyRotationOption[]> {
    return request<KeyRotationOption[]>('/api/relay', '/api/devices/key-rotation-options', {
      method: 'GET',
      errorContextTitle: 'Failed to fetch key rotation options',
    });
  },
};

function normalizeDevice(item: unknown): Device {
  const d = (item || {}) as Record<string, unknown>;
  const id = String(d.id || d.device_id || d.uuid || `dev-${Math.random().toString(36).substring(2, 9)}`);
  const name = String(d.name || 'Unnamed Device');
  const owner_id = String(d.owner_id || d.ownerId || d.user_id || '');
  const enc_key_valid_for = String(d.enc_key_valid_for || d.key_valid_for || '24h');
  const status = String(d.status || 'pending');
  const created_at = d.created_at ? String(d.created_at) : undefined;

  return {
    id,
    name,
    owner_id,
    enc_key_valid_for,
    status,
    created_at,
  };
}

