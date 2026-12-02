/** HLS segment length (PRD §5.3, ADR-003). Segments can be shorter; never longer. */
export const SEG_MS = 6000;
export const SEG_S = SEG_MS / 1000;

/** Mirrors hls-server MAX_DVR_RANGE_SECONDS in docker-compose.yml. A wider range gets a 400. */
export const MAX_DVR_RANGE_S = 86_400;

/**
 * A stream counts as live when its newest segment ended less than this long ago.
 * Heuristic: no service reports live status. The disk saver closes a window after 6 s,
 * or after IDLE_TIMEOUT_MS (2.5 s), then uploads it, so a live stream's newest segment
 * stays well within 3 segment lengths of now.
 */
export const LIVE_THRESHOLD_MS = 3 * SEG_MS;

/** How far back the stream list looks to compute status and sparklines. */
export const RECENT_WINDOW_MS = 5 * 60_000;

/** Same-origin prefixes. nginx (Docker) and the Vite dev proxy route them. */
export const HLS_BASE = import.meta.env.VITE_HLS_BASE ?? '/hls';
export const API_BASE = import.meta.env.VITE_API_BASE ?? '/api';

/** DVR histogram zoom levels, in minutes. */
export const WINDOW_OPTIONS_MIN = [10, 30, 60, 180, 720] as const;
export const DEFAULT_WINDOW_MIN = 30;

/** Bars map dBFS in [RMS_FLOOR_DB, 0] to [0, full height]. */
export const RMS_FLOOR_DB = -60;
