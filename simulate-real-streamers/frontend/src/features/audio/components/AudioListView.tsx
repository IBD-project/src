import React from 'react';
import { Play, Pause, Download, FileAudio, Loader2 } from 'lucide-react';
import { FileSystemEntry, AudioMetadata, AudioPlaybackState } from '../types';
import { formatDuration, formatFileSize, getFileExtension } from '../utils';

export interface AudioListViewProps {
  files: FileSystemEntry[];
  metadataMap: Record<string, AudioMetadata>;
  playback: AudioPlaybackState;
  downloadingFiles: Set<string>;
  onTogglePlay: (fileName: string) => void;
  onDownload: (fileName: string) => void;
}

export const AudioListView: React.FC<AudioListViewProps> = ({
  files,
  metadataMap,
  playback,
  downloadingFiles,
  onTogglePlay,
  onDownload,
}) => {
  return (
    <div className="audio-list-wrapper">
      <table className="audio-filesystem-table">
        <thead>
          <tr>
            <th style={{ width: '45%' }}>Name</th>
            <th style={{ width: '18%' }}>Duration</th>
            <th style={{ width: '18%' }}>Size</th>
            <th style={{ width: '19%', textAlign: 'right' }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {files.map((file) => {
            const meta = metadataMap[file.name] || {};
            const isCurrentTrack = playback.playingFileName === file.name;
            const isPlayingThis = isCurrentTrack && playback.isPlaying;
            const isDownloading = downloadingFiles.has(file.name);
            const ext = getFileExtension(file.name);

            // Active track duration priority
            const displayDuration =
              isCurrentTrack && playback.duration > 0
                ? playback.duration
                : meta.duration;

            return (
              <tr
                key={file.name}
                className={`audio-table-row ${isCurrentTrack ? 'active-playing-row' : ''}`}
              >
                <td>
                  <div className="file-entry-col">
                    <div className={`file-icon-box ${isPlayingThis ? 'playing-pulse' : ''}`}>
                      <FileAudio size={18} color="var(--brand-cyan)" />
                    </div>
                    <div className="file-name-meta">
                      <span className="file-primary-name" title={file.name}>
                        {file.name}
                      </span>
                      <span className="file-extension-tag">{ext}</span>
                    </div>
                  </div>
                </td>
                <td>
                  <span className="audio-meta-text">
                    {formatDuration(displayDuration)}
                  </span>
                </td>
                <td>
                  <span className="audio-meta-text">
                    {formatFileSize(meta.size)}
                  </span>
                </td>
                <td>
                  <div className="file-actions-col">
                    <button
                      type="button"
                      className={`audio-action-btn play-action-btn ${isPlayingThis ? 'is-playing' : ''}`}
                      onClick={() => onTogglePlay(file.name)}
                      aria-label={isPlayingThis ? `Pause ${file.name}` : `Play ${file.name}`}
                      title={isPlayingThis ? 'Pause' : 'Play'}
                    >
                      {isPlayingThis ? (
                        <Pause size={14} fill="currentColor" />
                      ) : (
                        <Play size={14} fill="currentColor" />
                      )}
                    </button>

                    <button
                      type="button"
                      className="audio-action-btn download-action-btn"
                      onClick={() => onDownload(file.name)}
                      disabled={isDownloading}
                      aria-label={`Download ${file.name}`}
                      title="Download file"
                    >
                      {isDownloading ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Download size={14} />
                      )}
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

