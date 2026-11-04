export type FileSystemType = 'File' | 'Folder';

export interface FileSystemEntry {
  fs_type: FileSystemType;
  name: string;
}

export interface PageMetadata {
  current_page: number;
  page_size: number;
  total_items: number;
  total_pages: number;
}

export interface FileSystemEntriesPage {
  items: FileSystemEntry[];
  metadata: PageMetadata;
}

export interface AudioMetadata {
  // null: duration cannot be computed (non-WAV file)
  duration?: number | null;
  size?: number;
  isLoading?: boolean;
}

export type ViewMode = 'list' | 'grid';

export interface AudioPlaybackState {
  playingFileName: string | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  isLoading: boolean;
}

