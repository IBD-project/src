# ADR-006: Build HLS segments in the disk saver by remuxing 1-second Opus/WebM chunks to fMP4

## Status
Proposed

## Date
2026-11-25

## Context
Input and output of the audio player / DVR pipeline:
- **Input:** 1-second Opus chunks, each a self-contained WebM file, read from Kafka (keyed by `stream_id`).
- **Output:** HLS with 6-second segments, played by `hls.js`.

Constraints already established:
- HLS media segments must be MPEG-TS, fMP4 or packed audio. WebM is not allowed, and Opus is only usable in fMP4
  (checked against RFC 8216).
- Safari and Apple devices are out of scope by the developer's choice.
- Per-stream state stays in memory; the Kafka log is the recovery store; no Redis.
- The disk saver commits a Kafka offset only after the side effects of every message before it are done.

### What the streamer simulator sends (as of the date above)
- WebSocket binary message: `[device UUID 16 B][start_timestamp i64 LE, unix seconds][WebM bytes]`, encrypted.
- Each chunk is a complete WebM file (header, track, frames). Frame timestamps restart at 0 in every chunk.
- `start_timestamp` is `Utc::now()` at the send tick, in whole seconds. It is wall-clock send time, not derived from
  the audio sample count.
- One `OpusEncoder` instance is reused for all chunks of a connection, so encoder state carries across chunks.
- No sequence number.
- The simulator's compose file sets `CHUNK_DURATION_SECONDS: 10`. The 1-second chunk size is the developer's target,
  not the current simulator default.

### Experiment results used here
From an Opus vs AAC over HLS experiment, ffmpeg 7.1.1:
- WebM Opus remuxed to fMP4 plays without glitches in Brave, seeks included (`opus` variant, tone input).
- AAC from one continuous encoder also plays cleanly. AAC encoded per window glitches (`naive` variant).
- The `opus-win` variant (six 1 s WebM chunks joined and remuxed per window, `tfdt` set to window start, one init
  segment) decodes about 0.19 s short over 10 joins in ffmpeg. The cause was not found. It was not listened to yet.
- A self-contained 1 s chunk decoded on its own loses about 6.5 ms (Opus pre-skip) at its start.

## Decision
The disk saver turns six 1-second WebM chunks into one fMP4 media segment by remuxing (no re-encode) and uploads it
to S3. The hls-server never transcodes or remuxes; it serves stored objects and generates playlists
from a segment index.

### 1. Streamer protocol change
Add a per-connection sequence number and make the timestamp derived from it:

| Field | Type | Meaning |
|---|---|---|
| `device_id` | 16 B UUID | Stream identifier (unchanged). Used as Kafka key `stream_id`. |
| `seq` | u64 LE | 0 for the first chunk of a WebSocket connection (a *session*), +1 per chunk. |
| `start_timestamp` | i64 LE, unix seconds | `session_start + seq`, where `session_start` is a whole second. |
| WebM bytes | | Self-contained WebM, as today. |

- The streamer waits for the next whole second before sending `seq = 0`. Every chunk then covers exactly
  `[start_timestamp, start_timestamp + 1 s)`.
- The timestamp comes from the chunk count, not from the wall clock at each tick. Tick jitter cannot move a chunk
  into the wrong window, and a replay always assigns the same chunks to the same window.
- Accepted error: the absolute wall-clock mapping is off by less than 1 s at session start, plus any drift between
  the streamer's audio clock and real time during a long session (not measured). A reconnect resets both.
- Field order and the exact encoding are a proposal. The gateway design (decrypt or pass through) is not decided.

### 2. Window assignment
- `window_start = floor(start_timestamp / 6) * 6` (unix seconds). Windows are aligned to the wall clock.
- One window produces at most one segment per session.
- A full window holds six chunks, `seq` consecutive, and starts exactly at `window_start`.
- The first window of a session starts at `session_start`, which may be later than `window_start`. That segment is
  shorter than 6 s.

### 3. When a window closes
The disk saver keeps one open window per stream. It closes and uploads the window when:

| Trigger | Result |
|---|---|
| Sixth chunk of the window arrives | Full 6 s segment |
| A chunk arrives whose `window_start` is later than the open window's | Short segment (missing tail) |
| `seq` is not previous + 1, or `seq` is 0 (new session) | Short segment; next segment marked as a discontinuity |
| No chunk for the stream within the idle timeout | Short segment; next segment marked as a discontinuity |

Gap policy (developer's choice): never drop audio. A partial window is written as a short segment.

A chunk for a window that is already closed (late arrival) is dropped and counted in a metric. Within one WebSocket
connection Kafka keeps order, so this happens only when two gateway connections write the same stream.

### 4. Remux
- Strip the WebM container from each of the six chunks and keep the raw Opus packets, in `seq` order.
- Write them as one fMP4 fragment (`moof` + `mdat`), with media timescale 48000.
- `tfdt` (base media decode time) = `segment_start_unix * 48000`. It is derived from the data, so a re-upload
  produces the same bytes.
- Do not apply Opus pre-skip per chunk. The encoder state is continuous across the chunks of a session, so the
  packets form one Opus stream. Pre-skip applies once, at session start (inference from the shared encoder; not
  tested).

### 5. Init segment
- One init segment (`ftyp` + `moov` with `Opus` sample entry and `dOps`) per session, written when the first window
  of the session closes, before that window's media segment.
- A new session may use different encoder settings (channels, sample rate), so the init segment is per session, not
  per stream.

### 6. S3 layout (bucket `real-time-streams`)
```
stream-<UUID>/init-<session_start>.mp4
stream-<UUID>/<segment_start>.m4s
```
- `segment_start` is the timestamp of the first chunk in the segment. For a full window it equals `window_start`.
- Keys are derived from the data. A replay after a crash overwrites the same objects.

### 7. Order of side effects per window
1. Upload the init segment if this is the first window of the session.
2. Upload the media segment.
3. Upsert the segment row in the Postgres segment index.
4. Let the offset commit rule advance the Kafka offset past the window.

A crash between any two steps replays the window. Every step is idempotent.

```mermaid
flowchart LR
    K[("Kafka topic<br/>key = stream_id")] --> W["open window<br/>per stream, in memory"]
    W -->|"close: full, gap, new session, idle"| R["remux Opus packets<br/>WebM to fMP4"]
    R --> I["init-&lt;session_start&gt;.mp4<br/>(first window of session)"]
    R --> M["&lt;segment_start&gt;.m4s"]
    I --> S3[("S3 real-time-streams")]
    M --> S3
    M --> PG[("Postgres hls_segment")]
    PG --> C["commit offset"]
```

## Alternatives Considered

### Keep WebM in S3, hls-server remuxes on request
- Pros: S3 keeps the ingest format; the disk saver stays simpler.
- Cons: CPU work on every segment request, for every listener; the hls-server needs media tooling and stops being a
  plain file server; remux output must be byte-stable or caching breaks.
- Rejected: the remux would run once per listener instead of once per segment.

### Transcode to AAC in the disk saver
- Pros: AAC is the de facto HLS codec; Apple support.
- Cons: per-window encoding glitches (`naive` variant). Clean output needs one continuous AAC encoder per stream,
  which is more in-memory state than is planned to be rebuilt from the log. Contradicts
  the choice of Opus as the codec.
- Rejected: Safari is out of scope, and Opus remux played cleanly in the experiment.

### Window boundaries from arrival time or from the first chunk of a session
- Arrival time: rejected, because a replay could form different windows.
- Unaligned (window starts at the first chunk): every DVR lookup would need the index; aligned windows let a full
  window's key be computed.

### Drop partial windows
- Pros: every segment is exactly 6 s.
- Cons: loses up to 5 s of audio per gap.
- Rejected by the developer.

## Consequences
- The streamer simulator must change: add `seq`, align `session_start` to a whole second and derive
  `start_timestamp` from `seq`. The 1 s chunk size must be set (`CHUNK_DURATION_SECONDS: 1`).
- Window size 6 s must stay a multiple of the chunk size (1 s).
- The disk saver needs WebM demux and fMP4 mux in Rust. No library or tool has been chosen (see Open questions).
- Segments can be shorter than 6 s. `EXT-X-TARGETDURATION` stays 6 (an upper bound), and the playlist must use the
  real duration from the index.
- Every session start, gap and idle timeout produces an HLS discontinuity.
- Live latency is at least one window (6 s) plus the HLS three-segment live-edge rule (about 18 s).

## Open questions
Needs the developer's decision:
- **Idle timeout.** How long the disk saver waits for the next chunk before closing a window. A value near 2 chunk
  durations (2 s) is a starting point only. It is not measured and it adds directly to live latency after a drop.
- **Remux implementation.** ffmpeg as a subprocess (what the experiment used; adds a binary to the container image)
  or Rust crates for WebM demux and MP4 mux (none checked yet; versions must be looked up before adding).
- **Gateway role.** Whether the gateway decrypts the payload and parses the header, or forwards it as is.
- **Two connections for one stream.** If a streamer reconnects while the old connection still sends, both sessions
  start at `seq = 0`. Detecting this needs a session id in the protocol or a rule in the gateway. Not decided.
- **Retention** of S3 objects and index rows (DVR range). Not decided.

Not verified:
- The cause of the 0.19 s shortfall in the `opus-win` variant. It must be found or ruled inaudible before this ADR
  is Accepted.
- That `tfdt = unix_seconds * 48000` (values near 8.5e13) plays correctly in `hls.js`. The experiment used `tfdt`
  starting at 0.
- Opus "at least 80 millisecond pre-roll after each random access" (Opus in ISOBMFF) after a DVR
  seek into a segment. Untested.
- Whether the `webm` crate writes an Opus pre-skip value into each chunk's `CodecPrivate`.
