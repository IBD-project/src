import React, { useState, useRef, useEffect } from 'react';
import { Upload, Music, X, AlertCircle, Volume2 } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { formatFileSize, formatDuration } from '../utils';
import { audioApi } from '../api';

export interface UploadAudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUpload: (file: File) => Promise<boolean>;
  isUploading: boolean;
}

export const UploadAudioModal: React.FC<UploadAudioModalProps> = ({
  isOpen,
  onClose,
  onUpload,
  isUploading,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewDuration, setPreviewDuration] = useState<number | undefined>(undefined);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Reset state when modal opens/closes
  useEffect(() => {
    if (!isOpen) {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
      setSelectedFile(null);
      setPreviewDuration(undefined);
      setPreviewUrl(null);
      setValidationError(null);
      setDragActive(false);
    }
  }, [isOpen]);

  const handleSelectFile = async (file: File) => {
    setValidationError(null);

    // Validate mime / extension
    const isAudio =
      file.type.startsWith('audio/') ||
      /\.(wav|mp3|ogg|opus|flac|aac|m4a|weba)$/i.test(file.name);

    if (!isAudio) {
      setValidationError('Please select a valid audio file (.wav, .mp3, .ogg, .opus, .flac).');
      return;
    }

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    const url = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(url);

    // Probe duration
    const dur = await audioApi.getLocalFileDuration(file);
    setPreviewDuration(dur);
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleSelectFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      handleSelectFile(e.target.files[0]);
    }
  };

  const handleUploadSubmit = async () => {
    if (!selectedFile) {
      setValidationError('Please select an audio file to upload.');
      return;
    }

    const success = await onUpload(selectedFile);
    if (success) {
      onClose();
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={isUploading ? () => {} : onClose}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Upload size={18} color="var(--brand-cyan)" />
          <span>Upload Audio File</span>
        </div>
      }
      maxWidth="540px"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <p style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
          Upload an audio file to the orchestrator storage repository for streaming and simulation playback.
        </p>

        {validationError && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 12px',
              backgroundColor: 'var(--status-revoked-bg)',
              border: '1px solid var(--status-revoked)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--status-revoked)',
              fontSize: '12px',
            }}
          >
            <AlertCircle size={16} />
            <span>{validationError}</span>
          </div>
        )}

        {/* Hidden Native File Input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.wav,.mp3,.ogg,.opus,.flac,.m4a,.aac"
          style={{ display: 'none' }}
          onChange={handleFileInputChange}
          disabled={isUploading}
        />

        {/* Drag and Drop Zone */}
        {!selectedFile ? (
          <div
            className={`audio-upload-dropzone ${dragActive ? 'drag-active' : ''}`}
            onDragEnter={handleDrag}
            onDragLeave={handleDrag}
            onDragOver={handleDrag}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            aria-label="Upload audio file dropzone. Click or drag and drop audio file here."
          >
            <div className="dropzone-icon-box">
              <Upload size={28} color="var(--brand-cyan)" />
            </div>
            <div style={{ textAlign: 'center' }}>
              <p style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-primary)' }}>
                Drag and drop your audio file here
              </p>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
                or <span style={{ color: 'var(--brand-cyan)', textDecoration: 'underline' }}>browse from your computer</span>
              </p>
              <p style={{ fontSize: '11px', color: 'var(--text-disabled)', marginTop: '8px' }}>
                Supports WAV, MP3, OPUS, OGG, FLAC
              </p>
            </div>
          </div>
        ) : (
          <div className="selected-audio-preview-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                <div className="audio-format-badge">
                  <Music size={18} color="var(--brand-cyan)" />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: '13px',
                      color: 'var(--text-primary)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                    title={selectedFile.name}
                  >
                    {selectedFile.name}
                  </div>
                  <div style={{ display: 'flex', gap: '12px', fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    <span>Size: {formatFileSize(selectedFile.size)}</span>
                    {previewDuration !== undefined && (
                      <span>Duration: {formatDuration(previewDuration)}</span>
                    )}
                  </div>
                </div>
              </div>

              {!isUploading && (
                <button
                  type="button"
                  className="icon-action-btn"
                  onClick={() => {
                    setSelectedFile(null);
                    setPreviewUrl(null);
                    setPreviewDuration(undefined);
                  }}
                  title="Remove selected file"
                  aria-label="Remove selected file"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            {/* In-modal Audio Preview Player */}
            {previewUrl && (
              <div style={{ marginTop: '12px', borderTop: '1px solid var(--border-subtle)', paddingTop: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px', fontSize: '11px', color: 'var(--text-secondary)' }}>
                  <Volume2 size={13} color="var(--brand-cyan)" />
                  <span>Audio Preview</span>
                </div>
                <audio
                  controls
                  src={previewUrl}
                  style={{ width: '100%', height: '36px', outline: 'none' }}
                />
              </div>
            )}
          </div>
        )}

        {/* Modal Actions */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '8px' }}>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            disabled={isUploading}
            type="button"
          >
            Cancel
          </Button>

          <Button
            variant="primary"
            size="sm"
            onClick={handleUploadSubmit}
            isLoading={isUploading}
            disabled={!selectedFile || isUploading}
            leftIcon={<Upload size={14} />}
            type="button"
          >
            Upload Audio File
          </Button>
        </div>
      </div>
    </Modal>
  );
};
