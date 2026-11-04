import React, { useState } from 'react';
import { HelpCircle, AlertTriangle } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';

export interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isDanger?: boolean;
  onConfirm: () => Promise<void> | void;
  closeOnBackdropClick?: boolean;
  closeOnEsc?: boolean;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  onClose,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  isDanger = false,
  onConfirm,
  closeOnBackdropClick = false,
  closeOnEsc = false,
}) => {
  const [loading, setLoading] = useState(false);

  const handleConfirm = async () => {
    try {
      setLoading(true);
      await onConfirm();
      onClose();
    } catch {
      // Errors handled by parent or context
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      theme={isDanger ? 'error' : 'default'}
      closeOnBackdropClick={closeOnBackdropClick}
      closeOnEsc={closeOnEsc}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {isDanger ? (
            <AlertTriangle size={20} color="var(--status-revoked)" />
          ) : (
            <HelpCircle size={20} color="var(--brand-cyan)" />
          )}
          <span>{title}</span>
        </div>
      }
    >
      <div className="modal-form" style={{ gap: '14px' }}>
        <p style={{ fontSize: '13.5px', color: 'var(--text-primary)', whiteSpace: 'pre-line', lineHeight: '1.5' }}>
          {message}
        </p>

        <div className="modal-footer" style={{ marginTop: '12px', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <Button variant="secondary" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={isDanger ? 'danger' : 'primary'}
            onClick={handleConfirm}
            isLoading={loading}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

