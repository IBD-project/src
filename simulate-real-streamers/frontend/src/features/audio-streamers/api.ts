import { request } from '../../services/httpClient';
import { CreateAudioStreamerPayload, AudioStreamer } from './types';

export const audioStreamersApi = {
  /**
   * List all registered audio streamers: GET /api/audio-streamers
   */
  async listAudioStreamers(): Promise<AudioStreamer[]> {
    const raw = await request<unknown>('/api/analyzer', '/api/audio-streamers', {
      method: 'GET',
      errorContextTitle: 'Failed to fetch audio streamers',
    });

    if (Array.isArray(raw)) {
      return raw.map(normalizeAudioStreamer);
    }
    if (raw && typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      if (Array.isArray(obj.items)) {
        return obj.items.map(normalizeAudioStreamer);
      }
      if (Array.isArray(obj.audio_streamers)) {
        return obj.audio_streamers.map(normalizeAudioStreamer);
      }
      if (Array.isArray(obj.streamers)) {
        return obj.streamers.map(normalizeAudioStreamer);
      }
      // Single object returned
      if (obj.name || obj.id || obj.streamer_id || obj.audio_streamer_id) {
        return [normalizeAudioStreamer(obj)];
      }
    }
    return [];
  },

  /**
   * Register a new audio streamer: POST /api/audio-streamers
   */
  async createAudioStreamer(payload: CreateAudioStreamerPayload): Promise<AudioStreamer> {
    const body: Record<string, unknown> = {
      name: payload.name,
    };

    const raw = await request<unknown>('/api/analyzer', '/api/audio-streamers', {
      method: 'POST',
      body: JSON.stringify(body),
      errorContextTitle: 'Failed to register audio streamer',
    });

    // POST /api/audio-streamers may omit submitted fields in its response,
    // so fall back to the payload values for anything omitted.
    return normalizeAudioStreamer({
      ...body,
      ...((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>),
    });
  },
};

function normalizeAudioStreamer(item: unknown): AudioStreamer {
  const s = (item || {}) as Record<string, unknown>;
  const id = String(
    s.id ||
      s.streamer_id ||
      s.audio_streamer_id ||
      s.uuid ||
      `streamer-${Math.random().toString(36).substring(2, 9)}`
  );
  const name = String(s.name || 'Unnamed Audio Streamer');
  const status = String(s.status || 'pending');
  const created_at = s.created_at ? String(s.created_at) : undefined;

  return {
    id,
    name,
    status,
    created_at,
  };
}
