# HLS playlist and DVR timeline

> Concept note. Not a decision record. Related: [hls.md](hls.md),
> [ADR-003](../decisions/adr-003-hls-segment-duration.md),
> [ADR-004](../decisions/adr-004-serve-audio-architecture.md),
> [ADR-005](../decisions/adr-005-message-queue-for-stateful-consumers.md).

Claims marked **(unverified)** come from general knowledge and were not checked against a source.

## 1. Short answer

If a stream never has an interruption, the audio is indeed a list of 6-second fMP4 files in S3. Two things still
have to exist on top of that list:

- **A playlist**: a small text file (`.m3u8`) that tells the player which segments to fetch and in what order.
  The player cannot guess file names. The hls-server produces this file.
- **A timeline**: a rule that turns a date ("the user put the cursor at 10:00:13") into a segment. In the
  no-interruption case this is arithmetic, not a database.

Both get harder as soon as a stream stops, restarts or gets deleted. Section 4 lists those cases.

```mermaid
flowchart LR
    S3["S3: init.mp4 + 6 s segments"] --> HLS["hls-server"]
    HLS -->|"playlist.m3u8 (generated)"| Player["hls.js in the browser"]
    Player -->|"GET segment"| HLS
    HLS -->|"segment bytes"| Player
    Cursor["DVR cursor: a date"] -->|"which segment?"| Timeline["timeline rule"]
    Timeline --> HLS
```

## 2. What "building a playlist" means

A playlist is a response the hls-server writes, from facts it knows about the stream. It does not have to be
stored. Example for a stream whose newest finished segment starts at `10:00:18`:

```
#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:100002
#EXT-X-MAP:URI="init.mp4"
#EXT-X-PROGRAM-DATE-TIME:2026-11-25T10:00:06Z
#EXTINF:6.0,
stream-abc/1764064806.m4s
#EXTINF:6.0,
stream-abc/1764064812.m4s
#EXTINF:6.0,
stream-abc/1764064818.m4s
```

For a **live** stream the file changes every 6 seconds:
- New segments are appended at the end and `EXT-X-MEDIA-SEQUENCE` grows when old ones leave the window.
- There is no `EXT-X-ENDLIST` tag, so the player keeps re-fetching the playlist.
- RFC 8216 says a live playlist must not shrink below three target durations (checked in ADR-003).

For a **DVR request** the user picks a date in the past. The hls-server returns a playlist that starts at that
date. The segments are already finished, so the playlist can end with `EXT-X-ENDLIST`, or it can keep going toward
the live edge. Which of the two is a design choice that is not made yet.

`EXT-X-PROGRAM-DATE-TIME` maps the first segment to a wall-clock date. [hls.md](hls.md) section 3 says this is what
the DVR cursor uses.

## 3. What "DVR timeline" means

The timeline answers: given `stream_id` and a date, which object in S3 holds that second of audio?

If every segment covers a fixed, aligned 6-second window and the S3 key contains the window start, the answer is a
calculation:

```
window_start = floor(date / 6 s) * 6 s
key          = stream_id / window_start
offset in segment = date - window_start
```

Example: `10:00:13` falls in the window that starts at `10:00:12`, 1 second into that segment.

This only works if two things hold:
- window boundaries come from the streamer's capture timestamp, not from arrival time (ADR-005 already requires
  this);
- the object for that window exists.

## 4. Why it is not always "just a list of files"

| Case | What goes wrong with pure arithmetic |
|---|---|
| Streamer disconnects for 40 s | The keys for 6-7 windows do not exist. A computed playlist points at missing objects and the player gets 404s. The playlist must skip them and mark the jump with `EXT-X-DISCONTINUITY` (hls.md 5.5). |
| Stream starts or ends | The player must know where the first and last segment are. Before the start there is nothing to play. |
| Which segment is the newest? | The playlist must list only segments whose upload has finished. The disk saver writes a segment only after its 6 s window closes (ADR-005). |
| Retention deletes old data | The DVR range is limited. Dates before the oldest object have no audio. |
| Short windows | A window after a reconnect may be shorter than 6 s. Then `floor(date / 6)` does not map to a key one to one, and the playlist needs the real duration. |
| Several streams | Each stream has its own init segment and its own key prefix. The playlist must reference the right one. |

So the arithmetic rule is a good default, but something must also answer "which objects actually exist?".

## 5. Ways to know which segments exist

| Option | How it works | Trade-off |
|---|---|---|
| A. Computed only | The hls-server assumes all windows exist between a start and an end it is given. | No index, no S3 listing. Breaks on any gap. |
| B. List S3 on each playlist request | List keys under `stream_id/` and build the playlist from the result. | No database. Listing cost and latency grow with the number of objects (list pages are limited in size, **unverified** for the S3 or MinIO in use). Each playlist refresh repeats it. |
| C. Index written by the disk saver | The disk saver records each uploaded window (stream, start, duration, key) in an index, for example a Postgres table, when the upload succeeds. | One more component and one more write per window. Gives exact gaps, durations and the newest segment cheaply. This is the ADR-004 question about whether the audio server reads Postgres. |

Which option fits depends on whether gaps are common. For industrial IoT devices on cellular links (the
developer's stated case), disconnects are likely, so option A alone is risky. This is an inference, not a
measurement.

## 6. Open questions

Need the developer's decision:
- Which option in section 5, or a mix (computed rule plus an index only for gaps).
- Does a DVR request return a finished playlist (`EXT-X-ENDLIST`) or one that continues to the live edge?
- Who writes the init segment for a stream, and where is it stored (the disk saver on the first window, or the
  hls-server on demand)?
- The PRD says the disk saver writes 1-minute objects (ADR-003 open question), while the HLS segments are 6 s.
  The timeline rule above assumes one S3 object per 6 s window.

Not tested:
- How `hls.js` places the player at a given date from `EXT-X-PROGRAM-DATE-TIME`. A test needs a running player.
