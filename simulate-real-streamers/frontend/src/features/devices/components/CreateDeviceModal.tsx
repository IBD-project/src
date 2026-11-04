import React, { useState } from 'react';
import { Cpu } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { CreateDevicePayload, Device, KeyRotationOption } from '../types';
import { devicesApi } from '../api';
import { useModals } from '../../../context/ModalContext';
import { User } from '../../users/types';

export interface CreateDeviceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (payload: CreateDevicePayload) => Promise<Device | null>;
  users: User[];
  defaultOwnerId?: string | null;
  isSubmitting: boolean;
}

export const CreateDeviceModal: React.FC<CreateDeviceModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  users,
  defaultOwnerId,
  isSubmitting,
}) => {
  const [name, setName] = useState('');
  const [ownerId, setOwnerId] = useState(defaultOwnerId || (users[0]?.id ?? ''));
  const [keyValidity, setKeyValidity] = useState('');
  const [keyRotationOptions, setKeyRotationOptions] = useState<KeyRotationOption[]>([]);
  const [isLoadingOptions, setIsLoadingOptions] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { showError } = useModals();

  // Sync defaultOwnerId when opened
  React.useEffect(() => {
    if (defaultOwnerId) {
      setOwnerId(defaultOwnerId);
    } else if (users.length > 0 && !ownerId) {
      setOwnerId(users[0].id);
    }
  }, [defaultOwnerId, users, ownerId]);

  // Fetch key rotation options when opened
  React.useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setIsLoadingOptions(true);
    devicesApi
      .listKeyRotationOptions()
      .then((options) => {
        if (cancelled) return;
        setKeyRotationOptions(options);
        setKeyValidity((current) =>
          options.some((o) => o.valid_for === current) ? current : (options[0]?.valid_for ?? '')
        );
      })
      .catch((err) => {
        if (!cancelled) showError(err, 'Key Rotation Options Error');
      })
      .finally(() => {
        if (!cancelled) setIsLoadingOptions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, showError]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Device name is required.');
      return;
    }
    if (!ownerId) {
      setError('Please select an owner.');
      return;
    }
    if (!keyValidity) {
      setError('Please select a key validity.');
      return;
    }

    const result = await onSubmit({
      name: name.trim(),
      owner_id: ownerId,
      enc_key_valid_for: keyValidity,
    });

    if (result) {
      setName('');
      setKeyValidity(keyRotationOptions[0]?.valid_for ?? '');
      onClose();
    }
  };

  const userOptions = users.map((u) => ({
    value: u.id,
    label: `${u.first_name} ${u.last_name} (@${u.username})`,
  }));

  const keyValidityOptions = keyRotationOptions.map((o) => ({
    value: o.valid_for,
    label: o.label,
  }));

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Cpu size={18} color="var(--brand-cyan)" />
          <span>Register IoT Sentry Device</span>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="modal-form">
        <Input
          label="Device Name"
          placeholder="e.g. Garage Left Corner"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />

        <Select
          label="Device Owner (Tenant User)"
          value={ownerId}
          onChange={(e) => setOwnerId(e.target.value)}
          options={userOptions}
          required
        />

        <Select
          label="Key Validity"
          value={keyValidity}
          onChange={(e) => setKeyValidity(e.target.value)}
          options={keyValidityOptions}
          disabled={isLoadingOptions || keyValidityOptions.length === 0}
          hint={isLoadingOptions ? 'Loading options…' : undefined}
          required
        />

        {error && <div className="form-field-error">{error}</div>}

        <div className="modal-footer" style={{ marginTop: '12px', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" isLoading={isSubmitting}>
            Register Device
          </Button>
        </div>
      </form>
    </Modal>
  );
};

