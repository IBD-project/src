import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { hlsApi } from '../../api/hls';
import { errorMessage } from '../../api/http';
import { DEFAULT_WINDOW_MIN, MAX_DVR_RANGE_S, SEG_MS, SEG_S } from '../../config';
import { useStreamStatus } from '../../hooks/queries';
import { useAudioAnalysis } from '../../hooks/useAudioAnalysis';
import { useHlsPlayer } from '../../hooks/useHlsPlayer';
import { clamp } from '../../lib/time';
import { rmsStore } from '../../state/rmsStore';
import { useToast } from '../ui/Toast';

export const SLOT_UNAVAILABLE = 'Selected time slot not available';

/** Seeks closer than this to "now" on a live stream switch to the live playlist. */
const LIVE_SNAP_MS = 2 * SEG_MS;

export type DvrMode = 'idle' | 'live' | 'dvr';

/**
 * State machine behind the DVR player.
 *
 * - idle: nothing loaded; the cursor is just a position. Play loads live or DVR at the cursor.
 * - live: hls.js plays live.m3u8. The cursor follows hls.playingDate (about 3 segments behind now).
 * - dvr:  hls.js plays dvr.m3u8?from=<segment containing target>&to=<now, max 24 h>.
 *
 * Every seek first asks /segments whether audio exists at the target second. If none does,
 * it shows SLOT_UNAVAILABLE and leaves the cursor where it was.
 */
export function useDvrController(streamId: string, audioRef: RefObject<HTMLAudioElement | null>) {
  const toast = useToast();
  const { status } = useStreamStatus(streamId);
  const isLive = status.kind === 'live';

  const [mode, setMode] = useState<DvrMode>('idle');
  const [cursorMs, setCursorMs] = useState(() => Date.now() - SEG_MS);
  const [windowMs, setWindowMsState] = useState(DEFAULT_WINDOW_MIN * 60_000);
  const [viewEndMs, setViewEndMs] = useState(() => Date.now());
  const [follow, setFollow] = useState(true);
  const [popup, setPopup] = useState<string | null>(null);

  const player = useHlsPlayer(streamId, audioRef, {
    onFatal: (msg) => {
      toast(msg, 'error');
      setMode('idle');
    },
    onEnded: () => toast('Reached the end of the requested range. Press LIVE or place the cursor.', 'info'),
  });

  // RMS from the worklet goes to the segment hls.js says is playing. Paused, seeking or
  // buffering audio is silence, not signal, so skip it.
  const analysis = useAudioAnalysis(audioRef, (sumSq, count) => {
    const a = audioRef.current;
    const fragStart = player.fragStartRef.current; // ref object is stable
    if (!a || a.paused || a.seeking || a.readyState < HTMLMediaElement.HAVE_FUTURE_DATA || fragStart == null) return;
    rmsStore.add(streamId, fragStart, sumSq, count);
  });

  // Stable references (the hook return objects themselves change every render).
  const { load, getPlayingDateMs, playing: isPlaying } = player;
  const { ensure } = analysis;

  // Latest values for callbacks that outlive a render (interval, async seek).
  const live = useRef({ cursorMs, windowMs, follow, mode, isLive });
  live.current = { cursorMs, windowMs, follow, mode, isLive };
  const seekSeq = useRef(0);
  // True until the user places the cursor. While idle on a live stream, the cursor then tracks
  // the live edge, and Play goes live instead of loading a DVR range that is already old.
  const idleAtLive = useRef(true);

  // First time status is known: offline streams open at their last segment, live ones at the edge.
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || status.kind === 'unknown') return;
    placed.current = true;
    if (status.kind === 'offline') {
      setCursorMs(status.lastEndMs - SEG_MS);
      setViewEndMs(Math.min(Date.now(), status.lastEndMs + live.current.windowMs * 0.1));
    }
  }, [status]);

  const showCursor = useCallback((ms: number) => {
    setViewEndMs((end) => {
      const w = live.current.windowMs;
      return ms < end - w || ms > end ? Math.min(Date.now(), ms + w / 2) : end;
    });
  }, []);

  const goLive = useCallback(
    async (autoplay = true) => {
      if (!live.current.isLive) {
        toast('This stream is not live, so there is no live edge.', 'warn');
        return;
      }
      await ensure();
      seekSeq.current++;
      load({ kind: 'live' }, autoplay);
      setMode('live');
      setFollow(true);
      setCursorMs(Date.now() - SEG_MS);
      setViewEndMs(Date.now());
    },
    [ensure, load, toast],
  );

  const seek = useCallback(
    async (targetMs: number, autoplay: boolean) => {
      if (live.current.isLive && targetMs >= Date.now() - LIVE_SNAP_MS) return goLive(autoplay);
      const seq = ++seekSeq.current;
      idleAtLive.current = false;
      await ensure();

      const sec = Math.floor(targetMs / 1000);
      let found;
      try {
        found = await hlsApi.segments(streamId, sec, sec + 1);
      } catch (err) {
        toast(`Could not check the timeline: ${errorMessage(err)}`, 'error');
        return;
      }
      if (seq !== seekSeq.current) return; // a newer seek won
      const seg = found[0];
      if (!seg) {
        setPopup(SLOT_UNAVAILABLE);
        return;
      }

      const from = seg.start_ts;
      const nowS = Math.floor(Date.now() / 1000);
      const to = Math.max(from + SEG_S, Math.min(nowS, from + MAX_DVR_RANGE_S));
      load({ kind: 'dvr', from, to, startOffsetS: Math.max(0, targetMs / 1000 - from) }, autoplay);
      setMode('dvr');
      setCursorMs(targetMs);
      setFollow(true);
      showCursor(targetMs);
    },
    [ensure, goLive, load, showCursor, streamId, toast],
  );

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    await ensure();
    if (live.current.mode === 'idle') {
      if (idleAtLive.current && live.current.isLive) await goLive(true);
      else await seek(live.current.cursorMs, true);
    } else {
      audio.play().catch((err) => toast(`Cannot play: ${errorMessage(err)}`, 'error'));
    }
  }, [audioRef, ensure, goLive, seek, toast]);

  const step = useCallback(
    (deltaMs: number) => seek(live.current.cursorMs + deltaMs, isPlaying),
    [isPlaying, seek],
  );

  const setWindowMs = useCallback((w: number) => {
    setWindowMsState(w);
    const { mode: m, follow: f, cursorMs: c } = live.current;
    setViewEndMs(m === 'live' && f ? Date.now() : Math.min(Date.now(), c + w / 2));
    setFollow(true);
  }, []);

  const pan = useCallback((dir: -1 | 1) => {
    setFollow(false);
    setViewEndMs((end) => Math.min(Date.now(), end + (dir * live.current.windowMs) / 2));
  }, []);

  // Playhead -> cursor, and keep the view following it.
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = Date.now();
      const playing = getPlayingDateMs();
      const { mode: m, follow: f, windowMs: w } = live.current;
      if (playing != null && m !== 'idle') setCursorMs(playing);
      if (m === 'idle' && idleAtLive.current && live.current.isLive) setCursorMs(now - SEG_MS);
      if (!f) return;
      if (m === 'live') setViewEndMs(now);
      else if (playing != null && m === 'dvr')
        setViewEndMs((end) => (playing > end - w * 0.08 ? clamp(playing + w * 0.5, 0, now) : end));
    }, 250);
    return () => window.clearInterval(id);
  }, [getPlayingDateMs]);

  return {
    status,
    isLive,
    mode,
    atLiveEdge: mode === 'live' && isPlaying,
    playing: isPlaying,
    buffering: player.buffering,
    cursorMs,
    windowMs,
    viewStartMs: viewEndMs - windowMs,
    viewEndMs,
    follow,
    popup,
    closePopup: useCallback(() => setPopup(null), []),
    graph: analysis.graph,
    setVolume: analysis.setVolume,
    togglePlay,
    goLive,
    seek,
    step,
    setWindowMs,
    pan,
  };
}
