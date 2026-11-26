import { useState, useEffect, useCallback, useMemo } from 'react';
import { AudioStreamer, CreateAudioStreamerPayload } from './types';
import { audioStreamersApi } from './api';
import { useModals } from '../../context/ModalContext';

export function useAudioStreamers() {
  const [audioStreamers, setAudioStreamers] = useState<AudioStreamer[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const { showError, showMessage } = useModals();

  const fetchAudioStreamers = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await audioStreamersApi.listAudioStreamers();
      setAudioStreamers(data);
    } catch (err) {
      showError(err, 'Audio Streamers Directory Error');
    } finally {
      setIsLoading(false);
    }
  }, [showError]);

  const createAudioStreamer = async (
    payload: CreateAudioStreamerPayload
  ): Promise<AudioStreamer | null> => {
    setIsSubmitting(true);
    try {
      const newStreamer = await audioStreamersApi.createAudioStreamer(payload);
      showMessage(
        `Audio streamer "${newStreamer.name}" was successfully registered.`,
        'Audio Streamer Registered',
        'success'
      );
      await fetchAudioStreamers();
      return newStreamer;
    } catch (err) {
      showError(err, 'Audio Streamer Registration Failed');
      return null;
    } finally {
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    fetchAudioStreamers();
  }, [fetchAudioStreamers]);

  const filteredAudioStreamers = useMemo(() => {
    return audioStreamers.filter((streamer) => {
      if (
        statusFilter !== 'all' &&
        (streamer.status || 'pending').toLowerCase() !== statusFilter.toLowerCase()
      ) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = streamer.name.toLowerCase().includes(q);
        const matchId = streamer.id.toLowerCase().includes(q);
        if (!matchName && !matchId) return false;
      }
      return true;
    });
  }, [audioStreamers, statusFilter, searchQuery]);

  return {
    audioStreamers,
    filteredAudioStreamers,
    isLoading,
    isSubmitting,
    searchQuery,
    setSearchQuery,
    statusFilter,
    setStatusFilter,
    fetchAudioStreamers,
    createAudioStreamer,
  };
}
