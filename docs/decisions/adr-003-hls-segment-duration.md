# ADR-003: Serve live audio over HLS with 6-second segments

## Status
Proposed

## Date
2026-11-24

## Context
The application must serve real-time audio streams to users "without noticeable delay". HLS with 6-second
segments is the suggested protocol. The UI is a DVR: the user can place the cursor at a specific date.

Constraints stated by the developer for this decision:
- No audio compression on the server-to-user path (compression is out of scope).
- No adaptive bitrate (ABR). Each stream is served in a single rendition.

HLS delivers a stream as a playlist (`.m3u8`) plus a series of media segments fetched over plain HTTP.
The segment duration (`EXT-X-TARGETDURATION`) is the main tuning knob. It trades off live latency, request
rate, seek granularity and retry cost.

### What the segment duration controls

| Effect | Shorter segment (e.g. 2 s) | Longer segment (e.g. 60 s) |
|---|---|---|
| Live latency | Lower | Higher |
| HTTP requests per listener | More (30 per minute at 2 s) | Fewer (1 per minute at 60 s) |
| Seek granularity (DVR cursor) | Finer | Coarser: the player downloads the whole segment containing the target |
| Cost of one failed download | Small | The whole segment is fetched again |
| Objects in storage / playlist entries | More | Fewer |

Requests per listener per minute: 60 s / segment duration (10 at 6 s).

### Numbers for this system
Computed as `bitrate / 8 × duration`, for the Opus ingestion bitrates (32-64 kbps) and for PCM at 16 kHz, 16-bit,
mono (256 kbps).

| Format | 6 s segment | 60 s segment |
|---|---|---|
| Opus, 32 kbps | 24 KB | 240 KB |
| Opus, 64 kbps | 48 KB | 480 KB |
| PCM 16 kHz mono 16-bit | 192 KB | 1.92 MB |

Segments of this size download in a small fraction of a second on any ordinary connection, so the segment size is
not constrained by download time. It is constrained by latency and seek granularity.

### Live-edge rule in the HLS specification
[RFC 8216](https://www.rfc-editor.org/rfc/rfc8216) (checked at rfc-editor.org on the date above) says:
- Section 6.3.3: for a live playlist (no `EXT-X-ENDLIST`), the client SHOULD NOT start playback at a segment that
  starts less than three target durations from the end of the playlist, because that can cause stalls.
- Section 6.2.2: the server MUST NOT shrink a live playlist below three times the target duration.

Consequence: a standards-following player starts roughly three segments behind the live edge. With 6-second
segments that is about 18 s of latency before any other delay (chunk buffering, network, packaging). This is the
main cost of the decision (see Consequences).

## Decision
Package each live stream as HLS with a **target segment duration of 6 seconds**, one rendition per stream, no ABR
variant playlists.

## Alternatives Considered

### 1-minute segments
- Pros: one request per listener per minute; matches the 1-minute files the disk saver was specified to write
  to MinIO when this ADR was drafted (since changed to 6 s).
- Cons:
  - Live latency of about three target durations (3 minutes) under the RFC 8216 rule above. This contradicts
    "without noticeable delay".
  - Coarse DVR seeking: placing the cursor means downloading up to a full minute of audio before playback
    reaches the target.
  - A dropped connection costs the whole segment again.
- Rejected: latency and seek granularity. The saving in request count is small in absolute terms at 10 requests
  per minute per listener for 6 s segments.

### 1–2 second segments
- Pros: lower live latency (about 3–6 s by the three-segment rule); finer seeking.
- Cons: 30–60 requests per minute per listener, a playlist that changes 3–6 times more often, and more small
  objects to store and cache.
- Not chosen as the default. This is the first option to revisit if 6 s turns out too slow (see Open questions).

### Low-Latency HLS (partial segments)
- Pros: much lower latency while keeping 6 s parent segments.
- Cons: needs playlist blocking reload and partial-segment support in the packager and in the player; more
  moving parts than the project currently has.
- Not chosen for this version.

### Adaptive bitrate with multiple renditions
- Out of scope per the developer's constraints. This removes the usual reason for short segments: video players
  need short segments to switch bitrate quickly, and a single-rendition audio stream does not switch.

## Consequences
- Per listener: 10 segment requests per minute plus playlist refreshes.
- DVR cursor resolution is 6 s: the cursor snaps to a segment boundary, or the player discards up to 6 s
  of audio at the start of the segment.
- A failed segment download is a retry of 24–192 KB (table above), small enough to retry quietly.
- A segment boundary is an HLS-standard place to join or discontinue content.
- Live latency is at least about 18 s for a standards-following player, so the requirement "without noticeable
  delay" cannot be met literally with this choice. The requirement needs to state the acceptable latency.
- The streamer-to-server protocol sends N-second chunks. The packager must group them into 6-second
  segments, so N should divide 6 evenly (1, 2, 3 or 6 s). 1 s is the working assumption.

## Open questions
- **Acceptable latency.** "Without noticeable delay" is not a number. If the target is below about 18 s, the
  segment duration must shrink or LL-HLS must be used. Needs the developer's decision.
- **Compression conflict.** Audio compression is out of scope, but ingestion uses Opus, a compressed codec. If
  segments are uncompressed PCM, the codec/container row of the numbers table changes (192 KB per 6 s segment) and the
  container question must be revisited, since HLS media segments are normally MPEG-TS or fMP4 (not checked
  against the spec here).
- **Container conflict.** Chunks are stored as WebM, but HLS prefers fMP4, so WebM would need repackaging. This
  ADR does not resolve it: segment duration is independent of container, but the packaging step is not designed yet.
- **DVR storage.** The disk saver was specified to write 1-minute objects to MinIO, while HLS serves 6-second
  segments. How the DVR window is built from MinIO (re-cut, byte ranges, or a separate segment store) is not
  decided. The disk saver requirement has since changed to 6-second chunks.
- **Source of the numbers.** The "6 s is the right size" reasoning draws on an AI-generated Netflix-intern
  discussion for VOD. Its claims about CDN cost, Apple recommendations and seek penalties were not verified, and
  it recommends about 2 s (or LL-HLS) for live audio, which is this system's case. Only the arithmetic above and
  the RFC 8216 rules were checked here. A latency measurement with the real packager and player is needed
  before this ADR moves to Accepted.
