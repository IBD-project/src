/** One row of hls-server GET /streams/{id}/segments (hls-server/src/routes/streams.rs). */
export interface SegmentSummary {
  /** Unix seconds of the segment's first chunk. */
  start_ts: number;
  /** Real audio duration, at most 6000. */
  duration_ms: number;
  /** True on the first segment of a session or after a gap. */
  discontinuity: boolean;
}

/**
 * PROPOSED: core-backend does not serve this yet.
 * Mirrors the `stream` table in core-backend/migrations/001_init.sql.
 */
export interface StreamInfo {
  id: string;
  name: string | null;
  /** RFC 3339 timestamp. */
  created_at: string;
}
