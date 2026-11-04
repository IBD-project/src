/**
 * Format duration in seconds into mm:ss or hh:mm:ss format.
 */
export function formatDuration(seconds?: number | null): string {
  // null means the duration cannot be computed (non-WAV file)
  if (seconds === null) return 'N/A';
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds) || seconds < 0) {
    return '—';
  }

  const totalSeconds = Math.round(seconds);
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }

  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Format bytes into human readable decimal units (1 KB = 1000 B).
 */
export function formatFileSize(bytes?: number): string {
  if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }

  if (bytes === 0) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unitIndex = 0;

  while (size >= 1000 && unitIndex < units.length - 1) {
    size /= 1000;
    unitIndex++;
  }

  const decimals = unitIndex === 0 ? 0 : 1;
  return `${size.toFixed(decimals)} ${units[unitIndex]}`;
}

/**
 * Extract uppercase file extension or return default.
 */
export function getFileExtension(filename: string): string {
  if (!filename) return 'AUDIO';
  const lastDot = filename.lastIndexOf('.');
  if (lastDot === -1 || lastDot === filename.length - 1) return 'AUDIO';
  return filename.substring(lastDot + 1).toUpperCase();
}

/**
 * Compute WAV duration in seconds from the file bytes. Returns undefined when
 * the bytes are not a RIFF/WAVE file or the header is malformed.
 */
export function parseWavDuration(buffer: ArrayBuffer): number | undefined {
  if (buffer.byteLength < 12) return undefined;
  const view = new DataView(buffer);
  const tag = (offset: number) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return undefined;

  let byteRate: number | undefined;
  let offset = 12;
  while (offset + 8 <= buffer.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ' && body + 12 <= buffer.byteLength) {
      byteRate = view.getUint32(body + 8, true);
    } else if (id === 'data') {
      if (!byteRate) return undefined;
      // Streamed WAVs may leave the size as 0 or 0xFFFFFFFF; use the remaining bytes instead
      const available = buffer.byteLength - body;
      const dataSize = size === 0 || size > available ? available : size;
      return dataSize / byteRate;
    }
    offset = body + size + (size % 2); // chunks are word-aligned
  }
  return undefined;
}
