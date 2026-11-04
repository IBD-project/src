import React from 'react';
import { AlertOctagon, Server } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';

export interface ErrorModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  message: string;
  statusCode?: number;
  service?: string;
  closeOnBackdropClick?: boolean;
  closeOnEsc?: boolean;
}

export const ErrorModal: React.FC<ErrorModalProps> = ({
  isOpen,
  onClose,
  title = 'Operation Error',
  message,
  statusCode,
  service,
  closeOnBackdropClick = false,
  closeOnEsc = false,
}) => {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      theme="error"
      closeOnBackdropClick={closeOnBackdropClick}
      closeOnEsc={closeOnEsc}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--status-revoked)' }}>
          <AlertOctagon size={20} />
          <span>{title}</span>
          {statusCode !== undefined && statusCode > 0 && (
            <span className="badge badge-revoked" style={{ fontSize: '11px', padding: '2px 6px' }}>
              HTTP {statusCode}
            </span>
          )}
        </div>
      }
    >
      <div className="modal-form" style={{ gap: '14px' }}>
        {service && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', color: 'var(--text-secondary)' }}>
            <Server size={14} />
            <span>Affected service:</span>
            <strong style={{ color: 'var(--text-primary)' }}>{service}</strong>
          </div>
        )}

        <p style={{ fontSize: '13.5px', color: 'var(--text-primary)', whiteSpace: 'pre-line', lineHeight: '1.5' }}>
          {message}
        </p>

        <div className="modal-footer" style={{ marginTop: '10px' }}>
          <Button variant="secondary" onClick={onClose}>
            Dismiss
          </Button>
        </div>
      </div>
    </Modal>
  );
};

