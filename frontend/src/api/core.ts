import { API_BASE } from '../config';
import { getJson, getText } from './http';
import type { StreamInfo } from './types';

/** Client for core-backend. nginx strips the /api prefix. */
export const coreApi = {
  /**
   * PROPOSED contract, not implemented in core-backend yet (it answers 404 today).
   * Expected: `GET /streams` -> `200 StreamInfo[]`, from the `stream` table.
   */
  listStreams: (signal?: AbortSignal) => getJson<StreamInfo[]>(`${API_BASE}/streams`, signal),

  health: (signal?: AbortSignal) => getText(`${API_BASE}/health/check`, signal),
};
