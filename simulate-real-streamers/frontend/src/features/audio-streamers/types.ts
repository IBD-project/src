export type AudioStreamerStatus = 'active' | 'pending' | 'offline' | 'revoked';

export interface AudioStreamer {
  id: string;
  name: string;
  status?: AudioStreamerStatus | string;
  created_at?: string;
}

export interface CreateAudioStreamerPayload {
  name: string;
}
