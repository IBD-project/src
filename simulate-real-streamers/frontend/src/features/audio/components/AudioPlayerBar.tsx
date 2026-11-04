import React from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Square,
  Volume2,
  VolumeX,
  Download,
  X,
  Music,
} from 'lucide-react';
import { AudioPlaybackState } from '../types';
import { formatDuration } from '../utils';

export interface AudioPlayerBarProps {
  playback: AudioPlaybackState;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onStop: () => void;
  onDownloadCurrent?: (fileName: string) => void;
}

export const AudioPlayerBar: React.FC<AudioPlayerBarProps> = ({
  playback,
  onTogglePlay,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onStop,
  onDownloadCurrent,
}) => {
  if (!playback.playingFileName) {
    return null;
  }

  const {
    playingFileName,
    isPlaying,
    currentTime,
    duration,
    volume,
    isMuted,
  } = playback;

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    onSeek(parseFloat(e.target.value));
  };

  const handleRewind = () => {
    onSeek(Math.max(0, currentTime - 5));
  };

  const handleForward = () => {
    onSeek(Math.min(duration || currentTime + 5, currentTime + 5));
  };

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <div className="audio-player-dock-bar">
      {/* Left: Track Information */}
      <div className="player-track-info">
        <div className="player-track-icon">
          <Music size={16} color="var(--brand-cyan)" />
        </div>
        <div className="player-track-text">
          <span className="player-now-playing-label">Now Playing</span>
          <span className="player-track-title" title={playingFileName}>
            {playingFileName}
          </span>
        </div>
      </div>

      {/* Center: Playback Controls & Scrubber */}
      <div className="player-center-controls">
        <div className="player-buttons-cluster">
          <button
            type="button"
            className="player-control-btn secondary-btn"
            onClick={handleRewind}
            title="Rewind 5 seconds"
            aria-label="Rewind 5 seconds"
          >
            <RotateCcw size={14} />
          </button>

          <button
            type="button"
            className="player-control-btn play-circle-btn"
            onClick={onTogglePlay}
            title={isPlaying ? 'Pause' : 'Play'}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? (
              <Pause size={16} fill="currentColor" />
            ) : (
              <Play size={16} fill="currentColor" />
            )}
          </button>

          <button
            type="button"
            className="player-control-btn secondary-btn"
            onClick={handleForward}
            title="Forward 5 seconds"
            aria-label="Forward 5 seconds"
          >
            <RotateCw size={14} />
          </button>

          <button
            type="button"
            className="player-control-btn secondary-btn"
            onClick={onStop}
            title="Stop playback"
            aria-label="Stop playback"
          >
            <Square size={13} fill="currentColor" />
          </button>
        </div>

        {/* Scrubber Timeline */}
        <div className="player-timeline-wrapper">
          <span className="timeline-timestamp">{formatDuration(currentTime)}</span>
          <div className="timeline-range-container">
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 100}
              step={0.1}
              value={currentTime}
              onChange={handleSliderChange}
              className="player-scrub-slider"
              style={{
                background: `linear-gradient(to right, var(--brand-cyan) 0%, var(--brand-cyan) ${progressPercent}%, var(--border-muted) ${progressPercent}%, var(--border-muted) 100%)`,
              }}
              aria-label="Seek audio position"
            />
          </div>
          <span className="timeline-timestamp">{formatDuration(duration)}</span>
        </div>
      </div>

      {/* Right: Volume & Utility Actions */}
      <div className="player-right-actions">
        {/* Volume slider */}
        <div className="player-volume-control">
          <button
            type="button"
            className="volume-mute-btn"
            onClick={onToggleMute}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
            title={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted || volume === 0 ? (
              <VolumeX size={15} color="var(--status-revoked)" />
            ) : (
              <Volume2 size={15} color="var(--text-secondary)" />
            )}
          </button>

          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={isMuted ? 0 : volume}
            onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
            className="volume-slider"
            aria-label="Audio Volume"
          />
        </div>

        {/* Download Track Shortcut */}
        {onDownloadCurrent && (
          <button
            type="button"
            className="player-control-btn secondary-btn"
            onClick={() => onDownloadCurrent(playingFileName)}
            title={`Download ${playingFileName}`}
            aria-label={`Download ${playingFileName}`}
          >
            <Download size={14} />
          </button>
        )}

        {/* Dismiss Player */}
        <button
          type="button"
          className="player-close-btn"
          onClick={onStop}
          title="Close player"
          aria-label="Close player"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
};

