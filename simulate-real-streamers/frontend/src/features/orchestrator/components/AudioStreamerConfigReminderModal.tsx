import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Volume2, Check, Play, Pause, Download } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { useModals } from '../../../context/ModalContext';
import { audioApi } from '../../audio/api';
import { formatDuration } from '../../audio/utils';
import { AudioStreamer } from '../../audio-streamers/types';
import { AudioConfig } from '../types';

export interface AudioStreamerConfigReminderModalProps {
  audioStreamer: AudioStreamer | null;
  config: AudioConfig | null;
  isOpen: boolean;
  onClose: () => void;
}

export const AudioStreamerConfigReminderModal: React.FC<AudioStreamerConfigReminderModalProps> = ({
  audioStreamer,
  config,
  isOpen,
  onClose,
}) => {
  const { showError } = useModals();
  const audioKey = config?.s3_audio_key;

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  // Whole file kept in memory: the orchestrator doesn't support Range requests,
  // so playback and download share one GET
  const blobRef = useRef<Blob | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const releaseAudio = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    blobRef.current = null;
    setIsPlaying(false);
    setIsLoadingAudio(false);
    setCurrentTime(0);
    setDuration(0);
  }, []);

  // Stop playback and drop the cached file when the modal closes or shows another audio file
  useEffect(() => {
    return releaseAudio;
  }, [isOpen, audioKey, releaseAudio]);

  const getBlob = useCallback(async (fileName: string): Promise<Blob> => {
    if (!blobRef.current) {
      blobRef.current = await audioApi.fetchAudioBlob(fileName);
    }
    return blobRef.current;
  }, []);

  const handleTogglePlay = async () => {
    if (!audioKey) return;

    const existing = audioRef.current;
    if (existing) {
      if (existing.paused) {
        existing.play().catch(console.warn);
      } else {
        existing.pause();
      }
      return;
    }

    setIsLoadingAudio(true);
    try {
      const blob = await getBlob(audioKey);
      const audio = new Audio();
      objectUrlRef.current = URL.createObjectURL(blob);
      audio.src = objectUrlRef.current;
      audio.addEventListener('play', () => setIsPlaying(true));
      audio.addEventListener('pause', () => setIsPlaying(false));
      audio.addEventListener('timeupdate', () => setCurrentTime(audio.currentTime));
      audio.addEventListener('loadedmetadata', () => {
        setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
      });
      audio.addEventListener('ended', () => {
        setIsPlaying(false);
        setCurrentTime(0);
      });
      audio.addEventListener('error', () => {
        setIsPlaying(false);
        showError(`Failed to play audio file "${audioKey}".`, 'Playback Error');
      });
      audioRef.current = audio;
      await audio.play();
    } catch (err) {
      showError(err, 'Playback Error');
    } finally {
      setIsLoadingAudio(false);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    if (audioRef.current) {
      audioRef.current.currentTime = time;
    }
    setCurrentTime(time);
  };

  const handleDownload = async () => {
    if (!audioKey) return;
    setIsDownloading(true);
    try {
      audioApi.saveAudioBlob(await getBlob(audioKey), audioKey);
    } catch (err) {
      showError(err, 'Audio Download Failed');
    } finally {
      setIsDownloading(false);
    }
  };

  if (!audioStreamer || !config) return null;

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Volume2 size={18} color="var(--brand-cyan)" />
          <span>Audio Streamer Configuration</span>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div style={{ padding: '10px 14px', background: 'var(--bg-card)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Target Audio Streamer</div>
          <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)' }}>{audioStreamer.name}</div>
          <div style={{ fontSize: '11px', fontFamily: 'var(--font-mono)', color: 'var(--brand-cyan)' }}>{audioStreamer.id}</div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <div style={{ padding: '10px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)' }}>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Sample Rate</div>
            <div style={{ fontSize: '13px', fontWeight: 600 }}>{config.sample_rate} Hz</div>
          </div>
          <div style={{ padding: '10px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)' }}>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Channels</div>
            <div style={{ fontSize: '13px', fontWeight: 600 }}>
              {config.num_channels} ({config.num_channels === 1 ? 'Mono' : 'Stereo'})
            </div>
          </div>
          <div style={{ padding: '10px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)' }}>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Chunk Duration</div>
            <div style={{ fontSize: '13px', fontWeight: 600 }}>{config.chunk_seconds}s</div>
          </div>
          <div style={{ padding: '10px', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-sm)' }}>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>S3 Key</div>
            <div style={{ fontSize: '12px', fontWeight: 500, wordBreak: 'break-all' }}>{config.s3_audio_key}</div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 14px', background: 'var(--bg-card)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}>
          <button
            type="button"
            className="player-control-btn play-circle-btn"
            onClick={handleTogglePlay}
            disabled={isLoadingAudio}
            title={isPlaying ? 'Pause' : 'Play'}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? (
              <Pause size={16} fill="currentColor" />
            ) : (
              <Play size={16} fill="currentColor" />
            )}
          </button>
          <span className="timeline-timestamp">{formatDuration(currentTime)}</span>
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 100}
            step={0.1}
            value={currentTime}
            onChange={handleSeek}
            disabled={!audioRef.current}
            className="player-scrub-slider"
            style={{
              flex: 1,
              background: `linear-gradient(to right, var(--brand-cyan) 0%, var(--brand-cyan) ${progressPercent}%, var(--border-muted) ${progressPercent}%, var(--border-muted) 100%)`,
            }}
            aria-label="Seek audio position"
          />
          <span className="timeline-timestamp">{formatDuration(duration)}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleDownload}
            isLoading={isDownloading}
            leftIcon={<Download size={13} />}
            aria-label={`Download ${config.s3_audio_key}`}
          >
            Download
          </Button>
        </div>

        <div className="modal-footer" style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end' }}>
          <Button variant="primary" onClick={onClose} leftIcon={<Check size={14} />}>
            Got it
          </Button>
        </div>
      </div>
    </Modal>
  );
};
