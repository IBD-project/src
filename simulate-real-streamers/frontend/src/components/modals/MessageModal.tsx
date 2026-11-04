import React from 'react';
import { CheckCircle2, Info, AlertTriangle } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';

export interface MessageModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  message: string;
  type?: 'success' | 'info' | 'warning';
  closeOnBackdropClick?: boolean;
  closeOnEsc?: boolean;
}

export const MessageModal: React.FC<MessageModalProps> = ({
  isOpen,
  onClose,
  title = 'Notification',
  message,
  type = 'info',
  closeOnBackdropClick = false,
  closeOnEsc = false,
}) => {
  const getIcon = () => {
    switch (type) {
      case 'success':
        return <CheckCircle2 size={20} color="var(--status-active)" />;
      case 'warning':
        return <AlertTriangle size={20} color="var(--status-pending)" />;
      default:
        return <Info size={20} color="var(--brand-cyan)" />;
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closeOnBackdropClick={closeOnBackdropClick}
      closeOnEsc={closeOnEsc}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {getIcon()}
          <span>{title}</span>
        </div>
      }
    >
      <div className="modal-form" style={{ gap: '14px' }}>
        <p style={{ fontSize: '13.5px', color: 'var(--text-primary)', whiteSpace: 'pre-line', lineHeight: '1.5' }}>
          {message}
        </p>

        <div className="modal-footer" style={{ marginTop: '12px' }}>
          <Button variant="primary" onClick={onClose}>
            Acknowledge
          </Button>
        </div>
      </div>
    </Modal>
  );
};

