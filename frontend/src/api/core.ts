import { API_BASE } from '../config';
import { getJson, getText } from './http';
import type { Paginated, StreamInfo } from './types';

/** Largest `page_size` core-backend accepts (allowed: 20, 25, 50, 100). */
const MAX_PAGE_SIZE = 100;

/** Client for core-backend. nginx strips the /api prefix. */
export const coreApi = {
  /**
   * First page of `GET /streamers`, oldest first. Pages start at 1.
   * Streamers past the first MAX_PAGE_SIZE are not returned.
   */
  listStreams: async (signal?: AbortSignal): Promise<StreamInfo[]> =>
    (await getJson<Paginated<StreamInfo>>(`${API_BASE}/streamers?page=1&page_size=${MAX_PAGE_SIZE}`, signal)).items,

  health: (signal?: AbortSignal) => getText(`${API_BASE}/health/check`, signal),
};
