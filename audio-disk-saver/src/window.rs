use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

use uuid::Uuid;

use crate::packet::PacketHeader;

pub const WINDOW_SECONDS: i64 = 6;

/// A single 1-second chunk buffered inside an open 6-second window.
#[derive(Debug, Clone)]
pub struct BufferedChunk {
    pub webm_bytes: Vec<u8>,
    pub kafka_partition: i32,
    pub kafka_offset: i64,
}

/// A closed 6-second (or short) window ready to be remuxed, uploaded, and indexed.
#[derive(Debug, Clone)]
pub struct ClosedWindow {
    pub stream_id: Uuid,
    pub session_id: Uuid,
    pub session_start: i64,
    pub segment_start: i64,
    pub chunks: Vec<BufferedChunk>,
    pub discontinuity: bool,
    pub is_first_in_session: bool,
}

#[derive(Debug, Clone)]
struct OpenWindow {
    window_start: i64,
    segment_start: i64,
    session_id: Uuid,
    session_start: i64,
    last_seq: u64,
    chunks: Vec<BufferedChunk>,
    last_activity: Instant,
    discontinuity: bool,
    is_first_in_session: bool,
}

#[derive(Debug, Default)]
struct StreamState {
    last_session_id: Option<Uuid>,
    open_window: Option<OpenWindow>,
    need_discontinuity_next: bool,
}

/// Outcome of feeding a Kafka packet into the window manager.
#[derive(Debug, Default)]
pub struct IngestOutcome {
    pub closed: Vec<ClosedWindow>,
    pub dropped_late: bool,
}

/// Manages per-stream open 6-second windows in memory and tracks Kafka offsets safely.
pub struct WindowManager {
    streams: HashMap<Uuid, StreamState>,
    idle_timeout: Duration,
}

impl WindowManager {
    pub fn new(idle_timeout: Duration) -> Self {
        Self {
            streams: HashMap::new(),
            idle_timeout,
        }
    }

    /// Computes the aligned 6-second window start timestamp.
    pub fn window_start(start_timestamp: i64) -> i64 {
        start_timestamp.div_euclid(WINDOW_SECONDS) * WINDOW_SECONDS
    }

    /// Processes an incoming packet, returning any windows that closed as a result.
    pub fn ingest(
        &mut self,
        header: PacketHeader,
        webm_bytes: Vec<u8>,
        kafka_partition: i32,
        kafka_offset: i64,
        now: Instant,
    ) -> IngestOutcome {
        let mut outcome = IngestOutcome::default();
        let state = self.streams.entry(header.streamer_id).or_default();
        let pkt_window_start = Self::window_start(header.start_timestamp);

        if let Some(open) = state.open_window.take() {
            let same_session = open.session_id == header.session_id;
            let is_late = header.start_timestamp < open.segment_start
                || (same_session && header.session_seq <= open.last_seq);

            if is_late {
                state.open_window = Some(open);
                outcome.dropped_late = true;
                return outcome;
            }

            let seq_gap_or_new_session =
                !same_session || header.session_seq == 0 || header.session_seq != open.last_seq + 1;
            let later_window = pkt_window_start > open.window_start;

            if seq_gap_or_new_session || later_window {
                outcome.closed.push(into_closed(header.streamer_id, open));
                if seq_gap_or_new_session {
                    state.need_discontinuity_next = true;
                }
            } else {
                // Same window and consecutive sequence number: append to open window.
                let mut open = open;
                open.last_seq = header.session_seq;
                open.last_activity = now;
                open.chunks.push(BufferedChunk {
                    webm_bytes,
                    kafka_partition,
                    kafka_offset,
                });

                let window_end_reached =
                    open.chunks.len() >= WINDOW_SECONDS as usize
                        || header.start_timestamp >= open.window_start + WINDOW_SECONDS - 1;

                if window_end_reached {
                    outcome.closed.push(into_closed(header.streamer_id, open));
                } else {
                    state.open_window = Some(open);
                }
                return outcome;
            }
        }

        // Start a new open window with this packet.
        let is_new_session = state.last_session_id != Some(header.session_id);
        if is_new_session && state.last_session_id.is_some() {
            state.need_discontinuity_next = true;
        }
        state.last_session_id = Some(header.session_id);

        let discontinuity = state.need_discontinuity_next;
        state.need_discontinuity_next = false;

        let new_open = OpenWindow {
            window_start: pkt_window_start,
            segment_start: header.start_timestamp,
            session_id: header.session_id,
            session_start: header.session_start,
            last_seq: header.session_seq,
            chunks: vec![BufferedChunk {
                webm_bytes,
                kafka_partition,
                kafka_offset,
            }],
            last_activity: now,
            discontinuity,
            is_first_in_session: is_new_session,
        };

        // If a single packet lands on the final second of a window, close it immediately.
        if header.start_timestamp >= pkt_window_start + WINDOW_SECONDS - 1 {
            outcome.closed.push(into_closed(header.streamer_id, new_open));
        } else {
            state.open_window = Some(new_open);
        }

        outcome
    }

    /// Closes and returns all open windows that have exceeded `idle_timeout`.
    pub fn flush_idle(&mut self, now: Instant) -> Vec<ClosedWindow> {
        let mut closed = Vec::new();
        for (&stream_id, state) in &mut self.streams {
            if let Some(open) = state.open_window.take() {
                if now.saturating_duration_since(open.last_activity) >= self.idle_timeout {
                    closed.push(into_closed(stream_id, open));
                    state.need_discontinuity_next = true;
                } else {
                    state.open_window = Some(open);
                }
            }
        }
        closed
    }

    /// Closes and returns all currently open windows (used on graceful shutdown).
    pub fn flush_all(&mut self) -> Vec<ClosedWindow> {
        let mut closed = Vec::new();
        for (&stream_id, state) in &mut self.streams {
            if let Some(open) = state.open_window.take() {
                closed.push(into_closed(stream_id, open));
                state.need_discontinuity_next = true;
            }
        }
        closed
    }

    /// Returns the lowest Kafka offset still held in an open window per partition.
    pub fn min_open_offsets(&self) -> HashMap<i32, i64> {
        let mut mins: HashMap<i32, i64> = HashMap::new();
        for state in self.streams.values() {
            if let Some(open) = &state.open_window {
                for chunk in &open.chunks {
                    mins.entry(chunk.kafka_partition)
                        .and_modify(|m| *m = (*m).min(chunk.kafka_offset))
                        .or_insert(chunk.kafka_offset);
                }
            }
        }
        mins
    }
}

fn into_closed(stream_id: Uuid, open: OpenWindow) -> ClosedWindow {
    ClosedWindow {
        stream_id,
        session_id: open.session_id,
        session_start: open.session_start,
        segment_start: open.segment_start,
        chunks: open.chunks,
        discontinuity: open.discontinuity,
        is_first_in_session: open.is_first_in_session,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pkt(stream_id: Uuid, session_id: Uuid, seq: u64, ts: i64) -> PacketHeader {
        PacketHeader {
            streamer_id: stream_id,
            session_id,
            session_start: 1_764_064_800,
            session_seq: seq,
            start_timestamp: ts,
        }
    }

    #[test]
    fn closes_full_six_second_window() {
        let mut mgr = WindowManager::new(Duration::from_secs(2));
        let s = Uuid::from_bytes([0x11; 16]);
        let sess = Uuid::from_bytes([0x22; 16]);
        let now = Instant::now();

        for i in 0..5 {
            let out = mgr.ingest(pkt(s, sess, i, 1_764_064_800 + i as i64), vec![1], 0, i as i64, now);
            assert!(out.closed.is_empty());
        }
        let out = mgr.ingest(pkt(s, sess, 5, 1_764_064_805), vec![1], 0, 5, now);
        assert_eq!(out.closed.len(), 1);
        assert_eq!(out.closed[0].chunks.len(), 6);
        assert!(out.closed[0].is_first_in_session);
        assert!(!out.closed[0].discontinuity);
    }

    #[test]
    fn marks_discontinuity_on_seq_gap_and_idle_timeout() {
        let mut mgr = WindowManager::new(Duration::from_secs(2));
        let s = Uuid::from_bytes([0x33; 16]);
        let sess = Uuid::from_bytes([0x44; 16]);
        let t0 = Instant::now();

        mgr.ingest(pkt(s, sess, 0, 1_764_064_800), vec![1], 0, 0, t0);
        // Seq gap: jumps from 0 to 2
        let out = mgr.ingest(pkt(s, sess, 2, 1_764_064_802), vec![1], 0, 1, t0);
        assert_eq!(out.closed.len(), 1);
        assert!(!out.closed[0].discontinuity);

        // Idle timeout closes the window containing seq 2
        let idle_closed = mgr.flush_idle(t0 + Duration::from_secs(3));
        assert_eq!(idle_closed.len(), 1);
        assert!(idle_closed[0].discontinuity);

        // Next chunk after idle timeout also gets discontinuity=true
        let out2 = mgr.ingest(pkt(s, sess, 3, 1_764_064_805), vec![1], 0, 2, t0 + Duration::from_secs(3));
        assert_eq!(out2.closed.len(), 1);
        assert!(out2.closed[0].discontinuity);
    }
}
