export interface AudioConfig {
  sample_rate: number;
  num_channels: number;
  chunk_seconds: number;
  s3_audio_key: string;
}

export interface AudioStreamerPayload {
  streamer_id: string;
  audio_config?: AudioConfig;
}

export interface AudioItem {
  fs_type: 'File' | 'Folder' | string;
  name: string;
}

export interface AudioListMetadata {
  current_page: number;
  page_size: number;
  total_items: number;
  total_pages: number;
}

export interface AudioListResponse {
  items: AudioItem[];
  metadata: AudioListMetadata;
}

export interface OrchestratorSettings {
  allowed_sample_rates?: number[];
  allowed_channels?: number[];
  allowed_chunk_seconds?: number[];
  [key: string]: unknown;
}

export interface HealthCheckResponse {
  status?: string;
  [key: string]: unknown;
}
