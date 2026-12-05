import Hls, { Events, type ErrorData } from 'hls.js';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { hlsApi } from '../api/hls';

/** What the <audio> element plays: the sliding live playlist, or a bounded DVR (VOD) range. */
export type PlaybackSource =
  | { kind: 'live' }
  | { kind: 'dvr'; from: number; to: number; /** seconds into the playlist's first segment */ startOffsetS: number };

interface Handlers {
  onFatal: (message: string) => void;
  /** DVR playlist reached EXT-X-ENDLIST. */
  onEnded: () => void;
}

/**
 * Owns one hls.js instance bound to an <audio> element. A new source destroys the old instance
 * and creates a fresh one. That is simpler than reusing it across live <-> DVR switches.
 */
export function useHlsPlayer(streamId: string, audioRef: RefObject<HTMLAudioElement | null>, handlers: Handlers) {
  const hlsRef = useRef<Hls | null>(null);
  const fragStartRef = useRef<number | null>(null);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  const [source, setSource] = useState<PlaybackSource | null>(null);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const sync = () => setPlaying(!audio.paused);
    const onWaiting = () => setBuffering(true);
    const onPlaying = () => setBuffering(false);
    const onEnded = () => handlersRef.current.onEnded();
    audio.addEventListener('play', sync);
    audio.addEventListener('pause', sync);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('ended', onEnded);
    return () => {
      audio.removeEventListener('play', sync);
      audio.removeEventListener('pause', sync);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('ended', onEnded);
    };
  }, [audioRef]);

  const destroy = useCallback(() => {
    hlsRef.current?.destroy();
    hlsRef.current = null;
    fragStartRef.current = null;
  }, []);

  useEffect(() => destroy, [destroy]);

  const load = useCallback(
    (src: PlaybackSource, autoplay: boolean) => {
      const audio = audioRef.current;
      if (!audio) return;
      destroy();
      if (!Hls.isSupported()) {
        handlersRef.current.onFatal('This browser has no Media Source Extensions, so HLS cannot play.');
        return;
      }

      const hls = new Hls({
        // VOD: start inside the first segment of the requested range. Live: -1 means live edge.
        startPosition: src.kind === 'dvr' ? src.startOffsetS : -1,
      });
      hlsRef.current = hls;

      hls.on(Events.FRAG_CHANGED, (_e, data) => {
        const pdt = data.frag.programDateTime;
        fragStartRef.current = pdt == null ? null : Math.round(pdt / 1000);
      });
      hls.on(Events.MANIFEST_PARSED, () => {
        if (autoplay) audio.play().catch(() => setPlaying(false));
      });
      hls.on(Events.ERROR, (_e, data: ErrorData) => {
        if (!data.fatal) return;
        const code = data.response?.code;
        handlersRef.current.onFatal(`Playback failed: ${data.details}${code ? ` (HTTP ${code})` : ''}`);
        destroy();
        setSource(null);
      });

      const url =
        src.kind === 'live' ? hlsApi.livePlaylistUrl(streamId) : hlsApi.dvrPlaylistUrl(streamId, src.from, src.to);
      hls.loadSource(url);
      hls.attachMedia(audio);
      setSource(src);
    },
    [audioRef, destroy, streamId],
  );

  /** Wall-clock time of the playhead from EXT-X-PROGRAM-DATE-TIME, or null before data. */
  const getPlayingDateMs = useCallback(() => hlsRef.current?.playingDate?.getTime() ?? null, []);

  return { source, playing, buffering, load, getPlayingDateMs, fragStartRef };
}
