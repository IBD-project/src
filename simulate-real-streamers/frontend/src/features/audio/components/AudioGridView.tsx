import React from 'react';
import { Play, Pause, Download, FileAudio, Clock, HardDrive, Loader2 } from 'lucide-react';
import { FileSystemEntry, AudioMetadata, AudioPlaybackState } from '../types';
import { formatDuration, formatFileSize, getFileExtension } from '../utils';

export interface AudioGridViewProps {
  files: FileSystemEntry[];
  metadataMap: Record<string, AudioMetadata>;
  playback: AudioPlaybackState;
  downloadingFiles: Set<string>;
  onTogglePlay: (fileName: string) => void;
  onDownload: (fileName: string) => void;
}

export const AudioGridView: React.FC<AudioGridViewProps> = ({
  files,
  metadataMap,
  playback,
  downloadingFiles,
  onTogglePlay,
  onDownload,
}) => {
  return (
    <div className="audio-grid-container">
      {files.map((file) => {
        const meta = metadataMap[file.name] || {};
        const isCurrentTrack = playback.playingFileName === file.name;
        const isPlayingThis = isCurrentTrack && playback.isPlaying;
        const isDownloading = downloadingFiles.has(file.name);
        const ext = getFileExtension(file.name);

        const displayDuration =
          isCurrentTrack && playback.duration > 0
            ? playback.duration
            : meta.duration;

        return (
          <div
            key={file.name}
            className={`audio-file-card ${isCurrentTrack ? 'active-playing-card' : ''}`}
          >
            {/* Card Header & Preview Graphic */}
            <div className="card-top-preview">
              <div className="file-badge-wrapper">
                <span className="file-extension-badge">{ext}</span>
              </div>

              <div className="preview-sound-icon-box">
                <FileAudio size={36} color="var(--brand-cyan)" />

                {/* Animated Equalizer Wave when playing */}
                {isPlayingThis && (
                  <div className="mini-equalizer-bars">
                    <span className="eq-bar eq-bar-1" />
                    <span className="eq-bar eq-bar-2" />
                    <span className="eq-bar eq-bar-3" />
                    <span className="eq-bar eq-bar-4" />
                  </div>
                )}
              </div>
            </div>

            {/* Card Body: Filename */}
            <div className="card-info-section">
              <div
                className="card-file-name"
                title={file.name}
                onClick={() => onTogglePlay(file.name)}
              >
                {file.name}
              </div>

              {/* Metadata tags: Duration and Size */}
              <div className="card-meta-chips">
                <div className="meta-chip" title="Audio Duration">
                  <Clock size={11} color="var(--text-muted)" />
                  <span>{formatDuration(displayDuration)}</span>
                </div>
                <div className="meta-chip" title="File Size">
                  <HardDrive size={11} color="var(--text-muted)" />
                  <span>{formatFileSize(meta.size)}</span>
                </div>
              </div>
            </div>

            {/* Card Actions: Play & Download Buttons */}
            <div className="card-actions-row">
              <button
                type="button"
                className={`card-play-btn ${isPlayingThis ? 'is-playing' : ''}`}
                onClick={() => onTogglePlay(file.name)}
                aria-label={isPlayingThis ? `Pause ${file.name}` : `Play ${file.name}`}
              >
                {isPlayingThis ? (
                  <>
                    <Pause size={13} fill="currentColor" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play size={13} fill="currentColor" />
                    <span>Play</span>
                  </>
                )}
              </button>

              <button
                type="button"
                className="card-download-btn"
                onClick={() => onDownload(file.name)}
                disabled={isDownloading}
                aria-label={`Download ${file.name}`}
                title="Download audio file"
              >
                {isDownloading ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Download size={13} />
                )}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

