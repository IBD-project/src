import { request } from '../../services/httpClient';
import { parseResponseError } from '../../services/errorParser';
import { normalizePage, normalizePageSize } from '../../services/pagination';
import { FileSystemEntriesPage } from './types';

export const audioApi = {
  /**
   * List audio entries from the orchestrator audio storage.
   */
  async listAudioEntries(params?: {
    page?: number;
    page_size?: number | string;
  }): Promise<FileSystemEntriesPage> {
    const validatedPageSize = normalizePageSize(params?.page_size);

    return request<FileSystemEntriesPage>('/api/orchestrator', '/audio/list', {
      method: 'GET',
      params: {
        page: normalizePage(params?.page),
        page_size: String(validatedPageSize),
      },
      errorContextTitle: 'Failed to load audio storage entries',
    });
  },

  /**
   * Return direct audio stream URL for a given file name.
   */
  getAudioUrl(fileName: string): string {
    return `/api/orchestrator/audio?file_name=${encodeURIComponent(fileName)}`;
  },

  /**
   * GET the whole audio file as a Blob.
   */
  async fetchAudioBlob(fileName: string): Promise<Blob> {
    const response = await fetch(this.getAudioUrl(fileName));
    if (!response.ok) {
      throw await parseResponseError(response, `Failed to load "${fileName}"`);
    }
    return response.blob();
  },

  /**
   * Upload an audio file to orchestrator audio storage.
   * Sends multipart/form-data with field "file".
   */
  async uploadAudioFile(file: File): Promise<void> {
    const formData = new FormData();
    formData.append('file', file);

    const response = await fetch('/api/orchestrator/audio', {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      throw await parseResponseError(response, `Failed to upload "${file.name}"`);
    }
  },

  /**
   * Trigger the browser save dialog for an in-memory audio file.
   */
  saveAudioBlob(blob: Blob, fileName: string): void {
    const blobUrl = URL.createObjectURL(blob);

    try {
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = fileName;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    }
  },

  /**
   * Load duration from a local File object before or during upload.
   */
  getLocalFileDuration(file: File): Promise<number | undefined> {
    return new Promise((resolve) => {
      const audio = new Audio();
      const objectUrl = URL.createObjectURL(file);
      audio.preload = 'metadata';
      let resolved = false;

      const cleanup = () => {
        if (resolved) return;
        resolved = true;
        audio.removeEventListener('loadedmetadata', onLoaded);
        audio.removeEventListener('error', onError);
        URL.revokeObjectURL(objectUrl);
        audio.removeAttribute('src');
      };

      const onLoaded = () => {
        const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : undefined;
        cleanup();
        resolve(duration);
      };

      const onError = () => {
        cleanup();
        resolve(undefined);
      };

      audio.addEventListener('loadedmetadata', onLoaded);
      audio.addEventListener('error', onError);

      setTimeout(() => {
        cleanup();
        resolve(undefined);
      }, 4000);

      audio.src = objectUrl;
    });
  },
};

