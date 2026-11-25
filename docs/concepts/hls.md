# HLS vs plain HTTP file retrieval

> Concept note for the hls-server / audio-disk-saver design. Not a decision record.
> Related: [ADR-001](../decisions/adr-001-opus-audio-codec.md), [ADR-002](../decisions/adr-002-opus-container.md),
> [ADR-003](../decisions/adr-003-hls-segment-duration.md).


## 1. Short answer

HLS **is** files over HTTP. Every segment is fetched with a normal `GET`. HLS adds two things on top:
- a **playlist** (`.m3u8` text file) that tells the client which segments exist, how long they are and at what
  wall-clock time they start;
- a **standard player** (Safari natively, `hls.js` in other browsers) that reads the playlist and does all the
  client-side work.


## 2. Plain HTTP with a custom endpoint

Example: the client calls `GET /chunk?stream=X&start_timestamp=T` and receives one file.

The client code must handle everything else itself:
- which chunk comes next (with 6-second aligned windows: `T + 6`);
- when the next chunk exists (poll or sleep);
- playing chunk 2 right after chunk 1 without a gap or click;
- seeking, buffering, retries.


## 3. HLS

Same segment files, plus one playlist per stream:

```
#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:294765432
#EXT-X-PROGRAM-DATE-TIME:2026-11-25T10:00:00Z
#EXTINF:6.0,
stream-abc/1764064800.mp4
#EXTINF:6.0,
stream-abc/1764064806.mp4
```

What the tags mean (RFC 8216):
- `EXT-X-TARGETDURATION`: upper bound for segment duration. Segments may be shorter.
- `EXT-X-MEDIA-SEQUENCE`: number of the first segment in the playlist. With aligned windows it can be
  `window_start / 6`.
- `EXT-X-PROGRAM-DATE-TIME`: maps the first sample of the next segment to an absolute date. This is what the DVR
  cursor uses.
- `EXTINF`: duration of the next segment.

The player reads the playlist, fetches segments, re-fetches the playlist for live streams, joins segments without
gaps and seeks by date. No custom client logic is needed for any of this.


## 4. Comparison

| | Plain HTTP + custom endpoint | HLS |
|---|---|---|
| Server work | Serve files | Serve files + generate playlist |
| Client work | Polling, joining segments, seeking: all custom | Player library handles it |
| Container | WebM works (ADR-002 stays) | fMP4 or MPEG-TS only, not WebM |
| Gapless join between segments | Needs Media Source Extensions code anyway (inference, not tested) | Built in |

Plain HTTP is enough to play **one** past segment: `<audio src="...webm">` works. It is not enough for continuous
live playback.

Inference, not tested: swapping two `<audio>` elements every 6 seconds probably produces an audible gap. So the
custom approach likely still needs Media Source Extensions (MSE: the browser API for feeding media bytes from
JavaScript), which is most of what a player library does.

The real choice:
- **Custom HTTP:** keep WebM, write an estimated 150-300 lines of MSE player code (estimate, not measured).
- **HLS:** switch the stored segments to fMP4, use `hls.js` with almost no client code.


## 5. Restrictions for HLS with the Opus codec

### 5.1 Container: only fragmented MP4 (fMP4)

Checked in RFC 8216 section 3: "All Media Segments MUST be in a format described in this section. Transport of
other media file formats is not defined." The allowed formats are:
- MPEG-2 Transport Stream (3.2)
- Fragmented MPEG-4 (3.3)
- Packed Audio (3.4): AAC (ADTS), MP3, AC-3, Enhanced AC-3 only
- WebVTT (3.5), subtitles only

Consequences:
- **WebM is not allowed.** The current streamer output (one WebM file per chunk) cannot be served as HLS segments.
- **Opus cannot be packed audio.** It is not in the packed audio list.
- **Opus in MPEG-TS is not supported by `hls.js`.** Its README lists Opus only under the fMP4 container.
- The draft second edition of HLS (draft-pantos-hls-rfc8216bis-22, not an RFC) adds no new audio segment formats.

So the only path is **Opus inside fMP4**.

### 5.2 What an fMP4 segment must contain (RFC 8216 section 3.3)

- Each media segment is a Movie Fragment Box (`moof`) followed by a Media Data Box (`mdat`).
- Every Track Fragment Box must contain a `tfdt` box (decode time of the fragment).
- Segments must use movie-fragment-relative addressing and must not use external data references.
- A separate **Media Initialization Section** (init segment) holds the `ftyp` box (brand `iso6` or higher), a
  `moov` box with one `trak` per track and an `mvex` box. It must not contain audio samples.
- "Each fMP4 Segment in a Media Playlist MUST have an EXT-X-MAP tag applied to it." `EXT-X-MAP` points to the init
  segment and requires playlist version 6 or higher.

Impact on this project: the disk saver (or the hls-server) must store one init segment per stream, and each
6-second segment as `moof` + `mdat`.

### 5.3 How Opus is stored inside MP4

Source: "Encapsulation of Opus in ISO Base Media File Format", opus-codec.org, version 0.6.8, marked "incomplete",
last updated 2016-04-28.
- Sample entry name: `Opus`.
- Decoder config: exactly one `dOps` box inside the sample entry.
- Sample rate field: `48000<<16`. Media timescale is "typically" 48000 (not a MUST).
- Priming samples are handled by the Edit List Box (`elst`), which "shall be present". The `PreSkip` field in
  `dOps` is informative only.
- "Opus bitstream requires at least 80 millisecond pre-roll after each random access to get correct output."
  Every Opus sample is a sync sample.

Not checked: how the edit list and pre-roll rules interact with fMP4 segments that are played independently
(for example, after a DVR seek). This needs a test with a real player.

### 5.4 Player support

- `hls.js` README: Opus in fMP4 is supported "subject to runtime support". `hls.js` only works in browsers with MSE
  supporting `video/mp4` inputs.
- **Apple devices:** the Apple HLS Authoring Specification does not list Opus among its audio codecs. It lists
  AAC variants, APAC, Apple Lossless, FLAC, AC-3, E-AC-3 and MP3. Its `CODECS` table has no Opus entry.
- **Safari:** MDN states only that "Safari supports Opus in the audio element only when packaged in a CAF file". It
  gives no Safari version for Opus in MP4. Safari support for Opus in fMP4 over HLS (native or through `hls.js`)
  is **unknown** and must be tested.

### 5.5 Playlist rules that affect gaps

- A segment may be shorter than `EXT-X-TARGETDURATION`. A partial window after a reconnect is allowed.
- `EXT-X-DISCONTINUITY` "MUST be present" when the timestamp sequence changes. A gap in the stream needs this tag
  before the first segment after the gap. "Unmarked media discontinuities can trigger playback errors."
- `EXT-X-GAP` (segment has no media) exists only in the draft second edition, not in RFC 8216.

### 5.6 Summary of restrictions

- Opus over HLS only works in fMP4, with an init segment and `EXT-X-MAP` on every segment.
- WebM (current streamer output) must be remuxed to fMP4. This is a container change, not a re-encode.
- Apple's HLS specification does not cover Opus. Safari playback is not guaranteed.
- Chrome, Firefox and Edge through `hls.js` are expected to work, but this depends on each browser's MSE support
  and was not tested.
- If Safari support is required, Opus over HLS is a risk. The alternative would be AAC, which ADR-001 rejected.


## 6. Sources

Checked on 2026-11-25:
- [RFC 8216](https://www.rfc-editor.org/rfc/rfc8216): sections 3, 3.3, 4.3.2.1, 4.3.2.3, 4.3.2.5, 4.3.2.6
- [draft-pantos-hls-rfc8216bis](https://datatracker.ietf.org/doc/html/draft-pantos-hls-rfc8216bis), version 22
  (partly read)
- [hls.js README](https://github.com/video-dev/hls.js) and
  [API.md](https://github.com/video-dev/hls.js/blob/master/docs/API.md) (partly read)
- [Opus in ISOBMFF](https://opus-codec.org/docs/opus_in_isobmff.html)
- [Apple HLS Authoring Specification](https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices)
  (last ~13% only summarized)
- [MDN audio codecs guide](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Audio_codecs)

Not tested: any playback in a real browser. No proof of concept exists yet.
