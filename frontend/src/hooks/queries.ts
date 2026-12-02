import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { coreApi } from '../api/core';
import { hlsApi } from '../api/hls';
import type { StreamInfo } from '../api/types';
import { RECENT_WINDOW_MS, SEG_MS } from '../config';
import { streamStatus, type StreamStatus } from '../lib/timeline';
import { useNow } from './useNow';

/** PROPOSED core-backend endpoint; errors (404) until core-backend implements it. */
export function useStreams() {
  return useQuery({
    queryKey: ['streams'],
    queryFn: ({ signal }) => coreApi.listStreams(signal),
    refetchInterval: 30_000,
    retry: 1,
  });
}

/** Rounds [fromMs, toMs) outward to whole 6 s slots, so the query key changes once per slot. */
function slotRange(fromMs: number, toMs: number) {
  const from = Math.floor(fromMs / SEG_MS) * (SEG_MS / 1000);
  const to = Math.max(from + SEG_MS / 1000, Math.ceil(toMs / SEG_MS) * (SEG_MS / 1000));
  return { from, to };
}

const segmentsQuery = (streamId: string, fromMs: number, toMs: number, refetch: boolean) => {
  const { from, to } = slotRange(fromMs, toMs);
  return {
    queryKey: ['segments', streamId, from, to] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) => hlsApi.segments(streamId, from, to, signal),
    refetchInterval: refetch ? SEG_MS : (false as const),
    placeholderData: keepPreviousData,
  };
};

/** Segment timeline for the DVR histogram. Refetches every 6 s when the window touches now. */
export function useSegments(streamId: string, fromMs: number, toMs: number, follow: boolean) {
  return useQuery(segmentsQuery(streamId, fromMs, toMs, follow));
}

/**
 * Live/offline status for many streams, derived from their last 5 minutes of segments.
 * Callers that pass the same ids share the cached queries.
 */
export function useStreamStatuses(streams: readonly StreamInfo[] | undefined) {
  const now = useNow(SEG_MS);
  const results = useQueries({
    queries: (streams ?? []).map((s) => segmentsQuery(s.id, now - RECENT_WINDOW_MS, now, true)),
  });
  const statuses = new Map<string, { status: StreamStatus; recent: typeof results[number]['data'] }>();
  (streams ?? []).forEach((s, i) => {
    const data = results[i]?.data;
    statuses.set(s.id, { status: streamStatus(data, Date.now()), recent: data });
  });
  return statuses;
}

/** Status for one stream (DVR player), same cache as the list. */
export function useStreamStatus(streamId: string) {
  const now = useNow(SEG_MS);
  const q = useQuery(segmentsQuery(streamId, now - RECENT_WINDOW_MS, now, true));
  return { status: streamStatus(q.data, Date.now()), recent: q.data, error: q.error };
}

export function useServiceHealth() {
  const opts = { refetchInterval: 30_000, retry: 0 };
  const hls = useQuery({ queryKey: ['health', 'hls'], queryFn: ({ signal }) => hlsApi.health(signal), ...opts });
  const core = useQuery({ queryKey: ['health', 'core'], queryFn: ({ signal }) => coreApi.health(signal), ...opts });
  return { hls, core };
}
