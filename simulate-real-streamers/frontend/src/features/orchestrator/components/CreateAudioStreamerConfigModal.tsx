import React, { useState, useEffect } from 'react';
import { Sliders, Play } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { Select } from '../../../components/ui/Select';
import { Input } from '../../../components/ui/Input';
import { AudioConfig, OrchestratorSettings, AudioItem } from '../types';
import { AudioStreamer } from '../../audio-streamers/types';
import { orchestratorApi } from '../api';

export interface CreateAudioStreamerConfigModalProps {
  audioStreamer: AudioStreamer | null;
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (config: AudioConfig) => Promise<boolean>;
  settings: OrchestratorSettings;
  isSubmitting: boolean;
}

export const CreateAudioStreamerConfigModal: React.FC<CreateAudioStreamerConfigModalProps> = ({
  audioStreamer,
  isOpen,
  onClose,
  onSubmit,
  settings,
  isSubmitting,
}) => {
  const [sampleRate, setSampleRate] = useState<number>(48000);
  const [numChannels, setNumChannels] = useState<number>(2);
  const [chunkDuration, setChunkDuration] = useState<number>(1);
  const [s3AudioKey, setS3AudioKey] = useState<string>('');
  const [audioFiles, setAudioFiles] = useState<AudioItem[]>([]);
  const [isLoadingAudio, setIsLoadingAudio] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    setIsLoadingAudio(true);
    setLoadError(null);

    orchestratorApi
      .getAudioList()
      .then((res) => {
        if (!isMounted) return;
        const files = (res.items || []).filter((item) => item.fs_type === 'File');
        setAudioFiles(files);
        if (files.length > 0 && !s3AudioKey) {
          setS3AudioKey(files[0].name);
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load audio files');
      })
      .finally(() => {
        if (isMounted) setIsLoadingAudio(false);
      });

    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  if (!audioStreamer) return null;

  const sampleRateOptions = (settings.allowed_sample_rates || [8000, 12000, 16000, 24000, 48000]).map((sr) => ({
    value: sr,
    label: `${sr} Hz ${sr === 48000 ? '(High Fidelity)' : sr === 24000 ? '(Default)' : ''}`,
  }));

  const channelOptions = (settings.allowed_channels || [1, 2]).map((ch) => ({
    value: ch,
    label: `${ch} Channel${ch === 1 ? ' (Mono)' : ' (Stereo)'}`,
  }));

  const audioFileOptions = audioFiles.map((file) => ({
    value: file.name,
    label: file.name,
  }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSubmit({
      sample_rate: Number(sampleRate),
      num_channels: Number(numChannels),
      chunk_seconds: Number(chunkDuration),
      s3_audio_key: s3AudioKey,
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Sliders size={18} color="var(--brand-cyan)" />
          <span>Audio Streamer Configuration (Initial Setup)</span>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="modal-form">
        <div style={{ padding: '10px 14px', background: 'var(--bg-card)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-subtle)' }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Target Audio Streamer</div>
          <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)' }}>{audioStreamer.name}</div>
          <div style={{ fontSize: '11px', fontFamily: 'var(--font-mono)', color: 'var(--brand-cyan)' }}>{audioStreamer.id}</div>
        </div>

        <Select
          label="Audio File (S3 Key)"
          value={s3AudioKey}
          onChange={(e) => setS3AudioKey(e.target.value)}
          options={audioFileOptions}
          disabled={isLoadingAudio || audioFiles.length === 0}
          hint={
            loadError
              ? loadError
              : isLoadingAudio
              ? 'Loading available audio files...'
              : audioFiles.length === 0
              ? 'No audio files available'
              : 'Select the S3 audio file for audio streamer playback'
          }
          required
        />

        <div className="form-row">
          <Select
            label="Sample Rate"
            value={sampleRate}
            onChange={(e) => setSampleRate(Number(e.target.value))}
            options={sampleRateOptions}
            required
          />

          <Select
            label="Channels"
            value={numChannels}
            onChange={(e) => setNumChannels(Number(e.target.value))}
            options={channelOptions}
            required
          />
        </div>

        <Input
          type="number"
          label="Chunk Duration (Seconds)"
          min={1}
          max={60}
          value={chunkDuration}
          onChange={(e) => setChunkDuration(Number(e.target.value))}
          hint="Duration of audio chunks buffered before transmission"
          required
        />

        <div className="modal-footer" style={{ marginTop: '14px', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="success"
            isLoading={isSubmitting}
            disabled={isLoadingAudio || !s3AudioKey}
            leftIcon={<Play size={14} />}
          >
            Save Config & Launch
          </Button>
        </div>
      </form>
    </Modal>
  );
};
