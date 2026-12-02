import { useSyncExternalStore } from 'react';

interface Acc {
  sumSq: number;
  count: number;
}

/**
 * RMS per segment, measured in the browser from audio that was actually played
 * (decision: "frontend computes RMS, played audio only, until further notice").
 *
 * Key: (stream_id, segment start_ts). Lives in memory for the browser session only: nothing is
 * persisted or shared between viewers. Segments nobody played have no value.
 */
class RmsStore {
  private data = new Map<string, Map<number, Acc>>();
  private listeners = new Set<() => void>();
  private version = 0;
  private emitTimer: number | null = null;

  add(streamId: string, startTs: number, sumSq: number, count: number) {
    if (count <= 0) return;
    let perStream = this.data.get(streamId);
    if (!perStream) this.data.set(streamId, (perStream = new Map()));
    const acc = perStream.get(startTs);
    if (acc) {
      acc.sumSq += sumSq;
      acc.count += count;
    } else {
      perStream.set(startTs, { sumSq, count });
    }
    this.scheduleEmit();
  }

  /** Linear RMS (full scale = 1), or undefined when the segment has not been played. */
  get(streamId: string, startTs: number): number | undefined {
    const acc = this.data.get(streamId)?.get(startTs);
    return acc ? Math.sqrt(acc.sumSq / acc.count) : undefined;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = () => this.version;

  /** Worklet messages arrive every ~100 ms; redraw consumers at most twice a second. */
  private scheduleEmit() {
    if (this.emitTimer != null) return;
    this.emitTimer = window.setTimeout(() => {
      this.emitTimer = null;
      this.version++;
      this.listeners.forEach((l) => l());
    }, 500);
  }
}

export const rmsStore = new RmsStore();

/** Re-renders the caller when new RMS values arrive. Returns a version number for deps. */
export const useRmsVersion = () => useSyncExternalStore(rmsStore.subscribe, rmsStore.getVersion);
