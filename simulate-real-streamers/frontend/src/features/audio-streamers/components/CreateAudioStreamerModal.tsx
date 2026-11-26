import React, { useState } from 'react';
import { Radio } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { CreateAudioStreamerPayload, AudioStreamer } from '../types';

export interface CreateAudioStreamerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (payload: CreateAudioStreamerPayload) => Promise<AudioStreamer | null>;
  isSubmitting: boolean;
}

export const CreateAudioStreamerModal: React.FC<CreateAudioStreamerModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  isSubmitting,
}) => {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Audio streamer name is required.');
      return;
    }

    const result = await onSubmit({
      name: name.trim(),
    });

    if (result) {
      setName('');
      onClose();
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Radio size={18} color="var(--brand-cyan)" />
          <span>Register Audio Streamer</span>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="modal-form">
        <Input
          label="Audio Streamer Name"
          placeholder="e.g. Garage Left Corner"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />

        {error && <div className="form-field-error">{error}</div>}

        <div className="modal-footer" style={{ marginTop: '12px', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" isLoading={isSubmitting}>
            Register Audio Streamer
          </Button>
        </div>
      </form>
    </Modal>
  );
};
