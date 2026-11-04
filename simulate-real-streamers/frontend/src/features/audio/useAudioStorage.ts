import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { audioApi } from './api';
import { normalizePageSize, DEFAULT_PAGE_SIZE } from '../../services/pagination';
import {
  FileSystemEntry,
  PageMetadata,
  AudioMetadata,
  ViewMode,
  AudioPlaybackState,
} from './types';
import { useModals } from '../../context/ModalContext';
import { parseWavDuration } from './utils';

export function useAudioStorage() {
  const { showError, showMessage } = useModals();

  // Storage data state
  const [entries, setEntries] = useState<FileSystemEntry[]>([]);
  const [metadata, setMetadata] = useState<PageMetadata>({
    current_page: 1,
    page_size: 20,
    total_items: 0,
    total_pages: 1,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [downloadingFiles, setDownloadingFiles] = useState<Set<string>>(new Set());

  // UI Filter / View State
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);

  // Per-file metadata cache (duration and size)
  const [metadataMap, setMetadataMap] = useState<Record<string, AudioMetadata>>({});

  // Audio Playback Engine
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // Read by the audio element listeners, so the element isn't re-created on every track change
  const playingFileNameRef = useRef<string | null>(null);
  // blob: URL of the track currently loaded into the audio element
  const objectUrlRef = useRef<string | null>(null);

  // Whole audio files kept in memory: one GET per file serves metadata, playback and download.
  // Promises are cached so concurrent callers share one in-flight request.
  const audioBlobCacheRef = useRef<Map<string, Promise<Blob>>>(new Map());

  const getAudioBlob = useCallback((fileName: string): Promise<Blob> => {
    const cache = audioBlobCacheRef.current;
    const cached = cache.get(fileName);
    if (cached) return cached;

    const pending = audioApi.fetchAudioBlob(fileName);
    cache.set(fileName, pending);
    // Drop failed downloads so the next caller retries
    pending.catch(() => {
      if (cache.get(fileName) === pending) cache.delete(fileName);
    });
    return pending;
  }, []);
  const [playback, setPlayback] = useState<AudioPlaybackState>({
    playingFileName: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    volume: 1,
    isMuted: false,
    isLoading: false,
  });

  // Lazy initialize singleton Audio element
  useEffect(() => {
    const audio = new Audio();
    audioRef.current = audio;

    const onPlay = () => {
      setPlayback((prev) => ({ ...prev, isPlaying: true, isLoading: false }));
    };

    const onPause = () => {
      setPlayback((prev) => ({ ...prev, isPlaying: false }));
    };

    const onTimeUpdate = () => {
      setPlayback((prev) => ({
        ...prev,
        currentTime: audio.currentTime,
        duration: Number.isFinite(audio.duration) ? audio.duration : prev.duration,
      }));
    };

    const onLoadedMetadata = () => {
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      const fileName = playingFileNameRef.current;
      if (fileName && dur > 0) {
        // Update cache with duration
        setMetadataMap((m) => ({
          ...m,
          [fileName]: {
            ...m[fileName],
            duration: dur,
          },
        }));
      }
      setPlayback((prev) => ({
        ...prev,
        duration: dur,
        isLoading: false,
      }));
    };

    const onEnded = () => {
      setPlayback((prev) => ({
        ...prev,
        isPlaying: false,
        currentTime: 0,
      }));
    };

    const onError = () => {
      setPlayback((prev) => ({
        ...prev,
        isPlaying: false,
        isLoading: false,
      }));
      showError(
        `Failed to stream audio file "${playingFileNameRef.current || ''}".`,
        'Playback Error'
      );
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      audio.pause();
      audio.removeAttribute('src');
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [showError]);

  // Fetch file entries from orchestrator API
  const fetchEntries = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await audioApi.listAudioEntries({
        page,
        page_size: normalizePageSize(pageSize),
      });

      setEntries(data.items || []);
      if (data.metadata) {
        setMetadata(data.metadata);
      }
    } catch (err) {
      showError(err, 'Audio Storage Error');
    } finally {
      setIsLoading(false);
    }
  }, [page, pageSize, showError]);

  useEffect(() => {
    fetchEntries();
  }, [fetchEntries]);

  // Exclude folders as they are strictly out of scope
  const audioFiles = useMemo(() => {
    return entries.filter((entry) => entry.fs_type !== 'Folder');
  }, [entries]);

  // Filter audio files based on search query
  const filteredFiles = useMemo(() => {
    if (!searchQuery.trim()) return audioFiles;
    const q = searchQuery.toLowerCase();
    return audioFiles.filter((f) => f.name.toLowerCase().includes(q));
  }, [audioFiles, searchQuery]);

  // Files whose metadata was already requested, so each file is fetched once
  const requestedMetadataRef = useRef<Set<string>>(new Set());
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Lazy fetch metadata (duration and size) for files currently displayed
  useEffect(() => {
    audioFiles.forEach(async (file) => {
      if (requestedMetadataRef.current.has(file.name)) return;
      requestedMetadataRef.current.add(file.name);

      setMetadataMap((prev) => ({
        ...prev,
        [file.name]: { ...prev[file.name], isLoading: true },
      }));

      try {
        const blob = await getAudioBlob(file.name);
        const duration = parseWavDuration(await blob.arrayBuffer()) ?? null;
        if (isMountedRef.current) {
          setMetadataMap((prev) => ({
            ...prev,
            [file.name]: { duration, size: blob.size, isLoading: false },
          }));
        }
      } catch {
        if (isMountedRef.current) {
          setMetadataMap((prev) => ({
            ...prev,
            [file.name]: { ...prev[file.name], isLoading: false },
          }));
        }
      }
    });
  }, [audioFiles, getAudioBlob]);

  // Playback control functions
  const play = useCallback(async (fileName: string) => {
    const audio = audioRef.current;
    if (!audio) return;

    audio.pause();
    playingFileNameRef.current = fileName;
    setPlayback((prev) => ({
      ...prev,
      playingFileName: fileName,
      isLoading: true,
    }));

    // The orchestrator doesn't support Range requests, so a streamed file isn't seekable;
    // play the in-memory copy instead
    let blob: Blob;
    try {
      blob = await getAudioBlob(fileName);
    } catch (err) {
      if (playingFileNameRef.current === fileName) {
        setPlayback((prev) => ({ ...prev, isPlaying: false, isLoading: false }));
        showError(err, 'Playback Error');
      }
      return;
    }
    // Another track was picked while this one was loading
    if (playingFileNameRef.current !== fileName) return;

    const previousUrl = objectUrlRef.current;
    objectUrlRef.current = URL.createObjectURL(blob);
    audio.src = objectUrlRef.current;
    if (previousUrl) URL.revokeObjectURL(previousUrl);

    audio
      .play()
      .catch((err) => {
        setPlayback((prev) => ({ ...prev, isPlaying: false, isLoading: false }));
        console.warn('Playback play() call failed:', err);
      });
  }, [getAudioBlob, showError]);

  const pause = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
    }
  }, []);

  const togglePlay = useCallback(
    (fileName: string) => {
      if (playback.playingFileName === fileName) {
        if (playback.isPlaying) {
          pause();
        } else {
          const audio = audioRef.current;
          if (audio) {
            audio.play().catch(console.warn);
          }
        }
      } else {
        play(fileName);
      }
    },
    [playback.playingFileName, playback.isPlaying, play, pause]
  );

  const seek = useCallback((time: number) => {
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = time;
      setPlayback((prev) => ({ ...prev, currentTime: time }));
    }
  }, []);

  const setVolume = useCallback((volume: number) => {
    const audio = audioRef.current;
    if (audio) {
      audio.volume = Math.max(0, Math.min(1, volume));
      setPlayback((prev) => ({ ...prev, volume }));
    }
  }, []);

  const toggleMute = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      const nextMuted = !audio.muted;
      audio.muted = nextMuted;
      setPlayback((prev) => ({ ...prev, isMuted: nextMuted }));
    }
  }, []);

  const stop = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
    playingFileNameRef.current = null;
    setPlayback((prev) => ({
      ...prev,
      playingFileName: null,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      isLoading: false,
    }));
  }, []);

  // Upload audio file handler
  const uploadAudio = async (file: File): Promise<boolean> => {
    setIsUploading(true);
    try {
      // Calculate local duration before upload (null for non-WAV files)
      const localDuration = parseWavDuration(await file.arrayBuffer()) ?? null;

      await audioApi.uploadAudioFile(file);

      // The uploaded file is already in memory; no need to GET it back
      audioBlobCacheRef.current.set(file.name, Promise.resolve(file));

      // Pre-seed metadata cache with exact client-side metrics
      requestedMetadataRef.current.add(file.name);
      setMetadataMap((prev) => ({
        ...prev,
        [file.name]: {
          duration: localDuration,
          size: file.size,
          isLoading: false,
        },
      }));

      showMessage(`Audio file "${file.name}" uploaded successfully.`, 'Upload Complete', 'success');
      await fetchEntries();
      return true;
    } catch (err) {
      showError(err, 'Audio Upload Failed');
      return false;
    } finally {
      setIsUploading(false);
    }
  };

  // Download audio file handler
  const downloadAudio = async (fileName: string) => {
    setDownloadingFiles((prev) => new Set(prev).add(fileName));
    try {
      const blob = await getAudioBlob(fileName);
      audioApi.saveAudioBlob(blob, fileName);
      if (blob.size > 0) {
        setMetadataMap((prev) => ({
          ...prev,
          [fileName]: {
            ...prev[fileName],
            size: blob.size,
          },
        }));
      }
    } catch (err) {
      showError(err, 'Audio Download Failed');
    } finally {
      setDownloadingFiles((prev) => {
        const next = new Set(prev);
        next.delete(fileName);
        return next;
      });
    }
  };

  const handleSetPageSize = useCallback((size: number) => {
    setPageSize(normalizePageSize(size));
    setPage(1);
  }, []);

  return {
    files: filteredFiles,
    totalFilesCount: metadata.total_items || audioFiles.length,
    rawFilesCount: audioFiles.length,
    metadata,
    isLoading,
    isUploading,
    downloadingFiles,
    searchQuery,
    setSearchQuery,
    viewMode,
    setViewMode,
    page,
    setPage,
    pageSize,
    setPageSize: handleSetPageSize,
    metadataMap,
    playback,
    isUploadModalOpen,
    setIsUploadModalOpen,
    play,
    pause,
    togglePlay,
    seek,
    setVolume,
    toggleMute,
    stop,
    uploadAudio,
    downloadAudio,
    refresh: fetchEntries,
  };
}

