import React, { useEffect } from 'react';
import {
  FileAudio,
  Upload,
  RefreshCw,
  Search,
  LayoutGrid,
  List,
  ChevronLeft,
  ChevronRight,
  AudioWaveform,
} from 'lucide-react';
import { useAudioStorage } from '../useAudioStorage';
import { AudioListView } from './AudioListView';
import { AudioGridView } from './AudioGridView';
import { AudioPlayerBar } from './AudioPlayerBar';
import { UploadAudioModal } from './UploadAudioModal';
import { Button } from '../../../components/ui/Button';
import { Spinner } from '../../../components/ui/Spinner';

export interface AudioStorageViewProps {
  onCountChange?: (count: number) => void;
}

export const AudioStorageView: React.FC<AudioStorageViewProps> = ({ onCountChange }) => {
  const {
    files,
    totalFilesCount,
    rawFilesCount,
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
    setPageSize,
    metadataMap,
    playback,
    isUploadModalOpen,
    setIsUploadModalOpen,
    togglePlay,
    seek,
    setVolume,
    toggleMute,
    stop,
    uploadAudio,
    downloadAudio,
    refresh,
  } = useAudioStorage();

  useEffect(() => {
    if (onCountChange) {
      onCountChange(totalFilesCount);
    }
  }, [totalFilesCount, onCountChange]);

  const hasNextPage = page < metadata.total_pages;
  const hasPrevPage = page > 1;

  return (
    <div className="audio-storage-container">
      {/* Top Header & Breadcrumb */}
      <div className="audio-storage-header">
        <div className="storage-breadcrumb-box">
          <div className="storage-icon-badge">
            <FileAudio size={20} color="var(--brand-cyan)" />
          </div>
          <div>
            <div className="storage-title-row">
              <h2 className="storage-title">Audio File System</h2>
              <span className="storage-counter-badge">{totalFilesCount} Files</span>
            </div>
            <p className="storage-subtitle">
              S3 & Local Storage Audio Repository for Opus & PCM Streamer Simulation
            </p>
          </div>
        </div>

        <div className="storage-top-actions">
          {/* Accessible Upload Audio Button */}
          <Button
            variant="primary"
            size="sm"
            onClick={() => setIsUploadModalOpen(true)}
            leftIcon={<Upload size={14} />}
            aria-label="Upload audio file to storage"
          >
            Upload Audio
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={refresh}
            isLoading={isLoading}
            leftIcon={<RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />}
            aria-label="Refresh audio storage files"
            title="Refresh list"
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Toolbar: Search, View Mode Switcher, Pagination Quick Select */}
      <div className="audio-storage-toolbar">
        {/* Search input */}
        <div className="audio-search-input-wrapper">
          <Search size={14} className="search-icon" />
          <input
            type="text"
            className="audio-search-input"
            placeholder="Search audio files by filename..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search audio files"
          />
          {searchQuery && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => setSearchQuery('')}
              title="Clear search"
            >
              ×
            </button>
          )}
        </div>

        {/* View Mode Toggle: Grid vs List */}
        <div className="audio-view-mode-toggle" role="group" aria-label="View mode toggle">
          <button
            type="button"
            className={`view-toggle-btn ${viewMode === 'list' ? 'active' : ''}`}
            onClick={() => setViewMode('list')}
            title="List view"
            aria-label="Switch to list view"
            aria-pressed={viewMode === 'list'}
          >
            <List size={15} />
            <span>List</span>
          </button>
          <button
            type="button"
            className={`view-toggle-btn ${viewMode === 'grid' ? 'active' : ''}`}
            onClick={() => setViewMode('grid')}
            title="Grid view"
            aria-label="Switch to grid view"
            aria-pressed={viewMode === 'grid'}
          >
            <LayoutGrid size={15} />
            <span>Grid</span>
          </button>
        </div>
      </div>

      {/* Main File System Content Area */}
      <div className="audio-storage-content">
        {isLoading && rawFilesCount === 0 ? (
          <div className="audio-loading-state">
            <Spinner size={32} />
            <p style={{ marginTop: '12px', fontSize: '13px', color: 'var(--text-secondary)' }}>
              Loading audio storage repository...
            </p>
          </div>
        ) : files.length === 0 ? (
          <div className="audio-empty-state">
            <div className="empty-icon-circle">
              <AudioWaveform size={36} color="var(--brand-cyan)" />
            </div>
            <h3 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)', marginTop: '12px' }}>
              {searchQuery ? 'No matching audio files found' : 'No audio files in storage'}
            </h3>
            <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginTop: '4px', maxWidth: '380px', textAlign: 'center' }}>
              {searchQuery
                ? `No audio file matches query "${searchQuery}". Clear the search query to see all audio files.`
                : 'Upload audio files to make them available for simulated audio streaming devices.'}
            </p>

            {searchQuery ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSearchQuery('')}
                style={{ marginTop: '16px' }}
              >
                Clear Search Filter
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                onClick={() => setIsUploadModalOpen(true)}
                leftIcon={<Upload size={14} />}
                style={{ marginTop: '16px' }}
                aria-label="Upload audio file"
              >
                Upload Audio File
              </Button>
            )}
          </div>
        ) : viewMode === 'list' ? (
          <AudioListView
            files={files}
            metadataMap={metadataMap}
            playback={playback}
            downloadingFiles={downloadingFiles}
            onTogglePlay={togglePlay}
            onDownload={downloadAudio}
          />
        ) : (
          <AudioGridView
            files={files}
            metadataMap={metadataMap}
            playback={playback}
            downloadingFiles={downloadingFiles}
            onTogglePlay={togglePlay}
            onDownload={downloadAudio}
          />
        )}
      </div>

      {/* Pagination Footer */}
      {files.length > 0 && (
        <div className="audio-storage-pagination">
          <div className="pagination-info">
            <span>
              Page {metadata.current_page} of {Math.max(1, metadata.total_pages)}
            </span>
            <span style={{ color: 'var(--border-muted)', margin: '0 6px' }}>•</span>
            <span>Total: {metadata.total_items} items</span>
          </div>

          <div className="pagination-controls">
            {/* Page Size Selector */}
            <div className="page-size-picker">
              <label htmlFor="audio-page-size-select" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                Per page:
              </label>
              <select
                id="audio-page-size-select"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="page-size-select"
                aria-label="Select items per page"
              >
                <option value={20}>20</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>

            {/* Prev / Next Page Buttons */}
            <button
              type="button"
              className="page-nav-btn"
              disabled={!hasPrevPage || isLoading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous Page"
              title="Previous Page"
            >
              <ChevronLeft size={15} />
            </button>

            <button
              type="button"
              className="page-nav-btn"
              disabled={!hasNextPage || isLoading}
              onClick={() => setPage((p) => p + 1)}
              aria-label="Next Page"
              title="Next Page"
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Persistent Audio Player Bar */}
      <AudioPlayerBar
        playback={{
          ...playback,
          // Fall back to the duration parsed from the WAV header until the player reports one
          duration:
            playback.duration > 0
              ? playback.duration
              : (playback.playingFileName && metadataMap[playback.playingFileName]?.duration) || 0,
        }}
        onTogglePlay={() => {
          if (playback.playingFileName) {
            togglePlay(playback.playingFileName);
          }
        }}
        onSeek={seek}
        onVolumeChange={setVolume}
        onToggleMute={toggleMute}
        onStop={stop}
        onDownloadCurrent={downloadAudio}
      />

      {/* Upload Audio Modal */}
      <UploadAudioModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onUpload={uploadAudio}
        isUploading={isUploading}
      />
    </div>
  );
};
