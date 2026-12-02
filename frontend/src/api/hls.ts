import { HLS_BASE, MAX_DVR_RANGE_S } from '../config';
import { getJson, getText } from './http';
import type { SegmentSummary } from './types';

const streamPath = (streamId: string) => `${HLS_BASE}/streams/${encodeURIComponent(streamId)}`;

function assertRange(from: number, to: number) {
  if (!(from < to)) throw new Error(`invalid range: from (${from}) must be < to (${to})`);
  if (to - from > MAX_DVR_RANGE_S) throw new Error(`range exceeds ${MAX_DVR_RANGE_S} s`);
}

/** Client for hls-server (see hls-server/README.md §4). Times are unix seconds, [from, to). */
export const hlsApi = {
  livePlaylistUrl: (streamId: string) => `${streamPath(streamId)}/live.m3u8`,

  dvrPlaylistUrl(streamId: string, from: number, to: number) {
    assertRange(from, to);
    return `${streamPath(streamId)}/dvr.m3u8?from=${from}&to=${to}`;
  },

  /** Segments overlapping [from, to), ordered by media_seq. `[]` when no audio. */
  segments(streamId: string, from: number, to: number, signal?: AbortSignal) {
    assertRange(from, to);
    return getJson<SegmentSummary[]>(`${streamPath(streamId)}/segments?from=${from}&to=${to}`, signal);
  },

  health: (signal?: AbortSignal) => getText(`${HLS_BASE}/health/check`, signal),
};
