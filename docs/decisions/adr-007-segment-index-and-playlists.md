# ADR-007: Index HLS segments in Postgres and generate live and DVR playlists from it

## Status
Proposed

## Date
2026-11-25

## Context
The disk saver writes fMP4 segments to S3. Segments can be shorter
than 6 s, and gaps and new sessions create discontinuities. The hls-server must answer:
- which segments exist for a stream, in which order, with which real duration;
- which init segment applies to each segment;
- where a discontinuity is;
- which segment holds a given date (DVR cursor).

There are three ways to know which segments exist: A (computed only), B (list S3 per request), C (an index
written by the disk saver). The developer chose C.

### RFC 8216 rules that shape the index
Checked on rfc-editor.org (HTML and `.txt`) on the date above:
- Section 3: "The Media Sequence Number of every other segment is equal to the Media Sequence Number of the segment
  that precedes it plus one." Segment numbers must be consecutive, so a timestamp cannot be the sequence number.
- Section 6.2.2: `EXT-X-MEDIA-SEQUENCE` "MUST be incremented by 1 for every Media Segment that is removed"
  and "MUST NOT decrease or wrap".
- Section 6.2.2: a playlist that removes segments and contains `EXT-X-DISCONTINUITY` "MUST contain an
  EXT-X-DISCONTINUITY-SEQUENCE tag". Section 6.2.1: a segment's discontinuity number is that tag's value "plus the
  number of EXT-X-DISCONTINUITY tags in the Playlist preceding the URI line of the segment."
- Section 6.2.1: the server "SHOULD apply an EXT-X-PROGRAM-DATE-TIME tag to every segment that has an
  EXT-X-DISCONTINUITY tag applied to it." The tag "applies only to the next Media Segment", so one per segment is
  allowed.
- Section 6.2.2: "A Live Playlist MUST NOT contain the EXT-X-PLAYLIST-TYPE tag". An `EVENT` playlist can never
  remove segments (section 6.2.1).
- Section 3.3: "Each fMP4 Segment in a Media Playlist MUST have an EXT-X-MAP tag applied to it." Section 4.3.2.5:
  a MAP applies until the next `EXT-X-MAP`.
- Section 4.3.2.3: `EXT-X-DISCONTINUITY` "MUST be present" when the "timestamp sequence" changes.

## Decision

### 1. Table `hls_segment` (Postgres, accessed through sea-orm)

| Column | Type | Meaning |
|---|---|---|
| `stream_id` | uuid | Stream (device UUID). Part of the primary key. |
| `start_ts` | bigint, unix seconds | Timestamp of the segment's first chunk. Part of the primary key. |
| `duration_ms` | integer | Real audio duration of the segment, from its Opus packets. |
| `media_seq` | bigint | Per-stream counter: previous segment + 1. |
| `discontinuity` | boolean | True for the first segment of a session and the first segment after a gap. |
| `discontinuity_seq` | bigint | Number of discontinuities in the stream up to and including this segment. |
| `s3_key` | text | `stream-<UUID>/<start_ts>.m4s` |
| `init_key` | text | `stream-<UUID>/init-<session_start>.mp4` |

- Primary key `(stream_id, start_ts)`. The disk saver upserts on it, so a replayed window does not create a
  second row and keeps its existing `media_seq`.
- `media_seq` and `discontinuity_seq` are assigned by the disk saver. Only one disk saver instance owns a stream at a
  time (keyed Kafka partition). After a restart or a partition reassignment it reads the stream's last row before
  assigning the next values.
- Queries use sea-orm, not raw SQL.

### 2. Live playlist: `GET /streams/{stream_id}/live.m3u8`
- The last `N` rows by `media_seq`. The total duration must be at least 3 × 6 s (RFC 8216 section 6.2.2).
- No `EXT-X-PLAYLIST-TYPE`, no `EXT-X-ENDLIST`. The player keeps reloading.
- Header: `EXT-X-VERSION:7`, `EXT-X-TARGETDURATION:6`, `EXT-X-MEDIA-SEQUENCE` = first row's `media_seq`,
  `EXT-X-DISCONTINUITY-SEQUENCE` = first row's `discontinuity_seq`.
- Per segment, in order:
  - `EXT-X-DISCONTINUITY` if `discontinuity` is true. Skip it on the first listed segment, so that the
    header value matches section 6.2.1.
  - `EXT-X-MAP:URI=<init_key>` on the first segment, and again wherever `init_key` changes.
  - `EXT-X-PROGRAM-DATE-TIME` on every segment, from `start_ts`, with milliseconds and `Z`.
  - `EXTINF:<duration_ms / 1000>`, then the URI.

Example: the stream reconnected at `10:00:16`. It was silent from `10:00:14`.
```
#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:812
#EXT-X-DISCONTINUITY-SEQUENCE:3
#EXT-X-MAP:URI="stream-abc/init-1764064200.mp4"
#EXT-X-PROGRAM-DATE-TIME:2026-11-25T10:00:00.000Z
#EXTINF:6.000,
stream-abc/1764064800.m4s
#EXT-X-PROGRAM-DATE-TIME:2026-11-25T10:00:06.000Z
#EXTINF:6.000,
stream-abc/1764064806.m4s
#EXT-X-PROGRAM-DATE-TIME:2026-11-25T10:00:12.000Z
#EXTINF:2.000,
stream-abc/1764064812.m4s
#EXT-X-DISCONTINUITY
#EXT-X-MAP:URI="stream-abc/init-1764064816.mp4"
#EXT-X-PROGRAM-DATE-TIME:2026-11-25T10:00:16.000Z
#EXTINF:2.000,
stream-abc/1764064816.m4s
```

### 3. DVR playlist: `GET /streams/{stream_id}/dvr.m3u8?from=<unix>&to=<unix>`
- Rows with `start_ts + duration > from` and `start_ts < to`, in `media_seq` order.
- Same per-segment tags as the live playlist, plus `EXT-X-PLAYLIST-TYPE:VOD` and `EXT-X-ENDLIST`. The range is in
  the past, so the playlist never changes.
- Cursor at date `T`: the frontend requests a range that starts at or before `T`. Then `hls.js` seeks to `T` using
  `EXT-X-PROGRAM-DATE-TIME`.

### 4. Segment timeline: `GET /streams/{stream_id}/segments?from=<unix>&to=<unix>`
- JSON list of `{start_ts, duration_ms, discontinuity}` from the same table.
- The DVR UI uses it to draw where audio exists and where gaps are.

### 5. Segment and init bytes
The URIs in the playlists are relative paths under the hls-server. It reads the object from bucket
`real-time-streams` with the same key.

```mermaid
flowchart LR
    DS["audio disk saver"] -->|"upsert row"| PG[("Postgres<br/>hls_segment")]
    DS -->|"put .m4s / init .mp4"| S3[("S3 real-time-streams")]
    PG --> HS["hls-server"]
    S3 --> HS
    HS -->|"live.m3u8, dvr.m3u8,<br/>segments JSON, bytes"| FE["frontend (hls.js)"]
```

## Alternatives Considered

### A. Computed playlist only
- Pros: no index, no database access from the hls-server.
- Cons: breaks on any gap (404s), cannot know short durations or init changes, and cannot produce consecutive
  `media_seq` values once a window has two segments.
- Rejected.

### B. List S3 on each playlist request
- Pros: no database; S3 is the single source of truth.
- Cons: a list call on every live reload (every few seconds per listener); cost grows with retention; durations
  and discontinuities would have to be encoded in key names or read from objects; `media_seq` would have to be
  recomputed from position, which shifts when retention deletes old objects.
- Rejected.

### `EXT-X-PLAYLIST-TYPE:EVENT` for one growing playlist per stream
- Pros: one playlist covers DVR and live.
- Cons: an EVENT playlist can never remove segments (RFC 8216 section 6.2.1). For a stream that runs for days it
  grows without bound.
- Rejected.

## Consequences
- The hls-server reads Postgres. The hls-server and the disk saver are coupled through the `hls_segment` table, and
  its schema is the contract.
- The disk saver writes to Postgres, so it needs DB credentials and a sea-orm entity. One more write per window per
  stream (1000 streams: about 167 upserts per second; arithmetic, not measured).
- Live reloads hit Postgres. An index on `(stream_id, media_seq)` is needed. Caching the live playlist for a short
  time is an option and was not evaluated.
- A metadata outage now stops new playlists from being served, not only metadata. Splitting the audio server from
  the metadata service was expected to let playback survive a metadata outage, and with this ADR it does not.
- Retention must delete the S3 objects and their rows together. RFC 8216 6.2.2 also requires a removed segment to
  stay available for its duration plus the longest playlist that contained it.

## Open questions
Needs the developer's decision:
- **Live window size `N`.** At least 3 segments by the RFC. The live playlist and the DVR playlist could also be one
  sliding playlist with a long window (for example 1 hour). Not decided.
- **DVR to live.** After the user plays a DVR range to its end, does the UI switch to `live.m3u8`, or should the DVR
  playlist continue to the live edge? Option 3 above is a finished VOD playlist.
- **Maximum DVR range** per request (playlist size grows by about 100 bytes per segment; estimate).
- **Bar-chart histogram** in the DVR UI. Its value is not specified: audio presence, loudness or classification events.
  Loudness needs data the disk saver does not produce yet.
- **Migration ownership.** Which service owns the `hls_segment` migration (core-backend, disk saver or a shared
  crate), and whether the sea-orm entity is shared.
- **Byte delivery.** The hls-server proxies S3 (assumed above), or it redirects to presigned S3 URLs.

Not verified:
- How `hls.js` seeks to a date with `EXT-X-PROGRAM-DATE-TIME`. Needs a running player.
- How `hls.js` handles an `EXT-X-MAP` change after a discontinuity with Opus fMP4.
- That `hls.js` reloads the live playlist without errors when a stream stops and its last segments stay the same for
  a long time.

## References
- [RFC 8216](https://www.rfc-editor.org/rfc/rfc8216): sections 3, 3.3, 4.3.2.3, 4.3.2.5, 4.3.2.6, 4.3.3.2, 4.3.3.3,
  4.3.3.5, 6.2.1, 6.2.2
