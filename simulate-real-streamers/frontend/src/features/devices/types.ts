export type DeviceStatus = 'active' | 'pending' | 'offline' | 'revoked';

export interface Device {
  id: string;
  name: string;
  owner_id: string;
  enc_key_valid_for: string;
  status?: DeviceStatus | string;
  created_at?: string;
}

export interface CreateDevicePayload {
  name: string;
  owner_id: string;
  enc_key_valid_for: string;
}

export interface KeyRotationOption {
  valid_for: string;
  label: string;
}

