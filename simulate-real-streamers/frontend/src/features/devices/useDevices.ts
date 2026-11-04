import { useState, useEffect, useCallback, useMemo } from 'react';
import { Device, CreateDevicePayload } from './types';
import { devicesApi } from './api';
import { useModals } from '../../context/ModalContext';

export function useDevices(selectedOwnerId: string | null) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const { showError, showMessage } = useModals();

  const fetchDevices = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await devicesApi.listDevices();
      setDevices(data);
    } catch (err) {
      showError(err, 'Devices Directory Error');
    } finally {
      setIsLoading(false);
    }
  }, [showError]);

  const createDevice = async (payload: CreateDevicePayload): Promise<Device | null> => {
    setIsSubmitting(true);
    try {
      const newDev = await devicesApi.createDevice(payload);
      showMessage(
        `Device "${newDev.name}" was successfully registered.`,
        'Device Registered',
        'success'
      );
      await fetchDevices();
      return newDev;
    } catch (err) {
      showError(err, 'Device Registration Failed');
      return null;
    } finally {
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    fetchDevices();
  }, [fetchDevices]);

  const filteredDevices = useMemo(() => {
    return devices.filter((device) => {
      // Filter by owner if selected
      if (selectedOwnerId && device.owner_id !== selectedOwnerId) {
        return false;
      }
      // Filter by status tab
      if (statusFilter !== 'all' && (device.status || 'pending').toLowerCase() !== statusFilter.toLowerCase()) {
        return false;
      }
      // Filter by search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = device.name.toLowerCase().includes(q);
        const matchId = device.id.toLowerCase().includes(q);
        if (!matchName && !matchId) return false;
      }
      return true;
    });
  }, [devices, selectedOwnerId, statusFilter, searchQuery]);

  return {
    devices,
    filteredDevices,
    isLoading,
    isSubmitting,
    searchQuery,
    setSearchQuery,
    statusFilter,
    setStatusFilter,
    fetchDevices,
    createDevice,
  };
}

