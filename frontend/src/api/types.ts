/** One row of hls-server GET /streams/{id}/segments (hls-server/src/routes/streams.rs). */
export interface SegmentSummary {
  /** Unix seconds of the segment's first chunk. */
  start_ts: number;
  /** Real audio duration, at most 6000. */
  duration_ms: number;
  /** True on the first segment of a session or after a gap. */
  discontinuity: boolean;
}

/** core-backend `StreamerResponse` (GET /streamers, GET /streamers/{id}). */
export interface StreamInfo {
  /** UUID. */
  id: string;
  name: string;
  /** RFC 3339 timestamp. */
  created_at: string;
}

/** core-backend `PageMetadata`. `current_page` starts at 1. */
export interface PageMetadata {
  current_page: number;
  page_size: number;
  total_items: number;
  total_pages: number;
}

/** core-backend `PaginatedResponse_<T>`. */
export interface Paginated<T> {
  items: T[];
  metadata: PageMetadata;
}
