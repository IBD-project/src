import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { Device } from '../../devices/types';

export interface StreamerAckModalProps {
  device: Device | null;
  isOpen: boolean;
  onClose: () => void;
}

export const StreamerAckModal: React.FC<StreamerAckModalProps> = ({ device, isOpen, onClose }) => {
  if (!device) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <CheckCircle2 size={18} color="var(--brand-green, #10b981)" />
          <span>Streamer Configured & Started</span>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <p style={{ margin: 0, fontSize: '13.5px', color: 'var(--text-primary)' }}>
          Initial audio configuration for <strong>{device.name}</strong> was saved and the streamer container has launched successfully.
        </p>

        <div className="modal-footer" style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end' }}>
          <Button variant="primary" onClick={onClose}>
            Acknowledge
          </Button>
        </div>
      </div>
    </Modal>
  );
};
