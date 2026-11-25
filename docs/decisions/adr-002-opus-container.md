# ADR-002: Use WebM as the container for Opus chunks

## Status
Accepted

## Date
2026-11-04

## Context
A media server ingests live Opus audio from edge devices over WebSockets (see [ADR-001](adr-001-opus-audio-codec.md)).
Devices send continuous chunks every `<N>` seconds. The server stores the segments in S3 and serves
them directly to web clients over HTTP, with a possible later migration to HLS/DASH.

The container must support browser playback of chunks as they arrive, simple segmentation of the
live stream, and a path to adaptive streaming.

The notes below assume 1-second chunks; the original context left `<N>` unspecified.

### WebM vs. Ogg

| Aspect | `webm` | `ogg` |
|---|---|---|
| Underlying format | Derived from Matroska (MKV); hierarchical EBML elements | Page-oriented framing with fixed headers |
| Primary purpose | The web, adaptive streaming (DASH, MSE), low-latency A/V sync (with VP9, AV1) | Xiph.Org's native container for standalone codecs (Vorbis, FLAC, Theora, Opus) |
| Framing overhead | Clusters and SimpleBlocks; minimal per-packet overhead | Pages up to 64 KB, each with a 27-byte header plus lacing values and CRC32; slightly higher overhead |
| Opus mapping | Opus frames in SimpleBlock elements; init data in Matroska/EBML track metadata | Defined by RFC 7845; requires the `OpusHead` and `OpusTags` header pages |
| Seeking | Index table (`Cues`), usually at the start or end of the file; precise seeks | Bisection search over pages by `granulepos`; slower on long streams without external indexing |
| Desktop/hardware players | Dedicated audio hardware and desktop audio managers often treat `webm` as a video container and may reject audio-only files or tag editing | Widely recognized as the standard Opus container (`.opus`) |
| Browser integration | First-class support through HTML5 audio/video and MSE | Good native playback; in many environments lacks clean MSE integration |

## Decision
Use **WebM** (`audio/webm; codecs="opus"`, `.webm` or `.weba`) for ingestion, storage, and delivery.

## Alternatives Considered

### Ogg (`.opus`)
- Pros: standard Opus container; wide support in hardware players and audio software; lower seeking
  complexity for standalone files.
- Cons:
  - **MSE:** support for `audio/ogg` is incomplete or missing in several browsers (notably Safari/WebKit).
    Ogg is designed as a linear, downloadable file format, not for buffers appended from JavaScript
    with `sourceBuffer.appendBuffer(...)`.
  - **Segmentation:** Ogg has no clean split between an initialization segment and independent media
    segments. Cutting arbitrary 1-second chunks from an Ogg stream requires rewriting page headers,
    recalculating `granulepos` offsets, and recomputing per-page CRC32; otherwise decoders desynchronize or fail.
  - **HLS/DASH:** Ogg is not supported by the standard HLS or DASH specifications.
- Rejected for this pipeline. Ogg remains the better choice for standalone audio files, local music
  libraries, podcast distribution, and dedicated audio players.

### Fragmented MP4 (fMP4)
- Pros: the format classic HLS prefers (fMP4 with Opus).
- Cons: harder to multiplex manually in real time than WebM.
- Not chosen. Evaluated only in passing in the original notes.

## Consequences
- **Browser playback:** chunks arriving over HTTP can be appended through MSE.
- **Segmentation:** a WebM stream divides naturally into `Cluster` elements, which maps to:
  - an **initialization segment** (EBML headers, `Segment`, `Tracks`, Opus codec metadata), fetched once at the start of playback;
  - **media segments**, each holding a single `Cluster` with ~1 second of Opus blocks.
- **DASH migration:** DASH supports WebM segments (`audio/webm`), so the existing 1-second chunks map
  to standard WebM representations; only an `.mpd` manifest has to be generated.
- **HLS migration:** HLS prefers fMP4, so a later HLS migration needs repackaging or a second output format.
- **Tooling:** some desktop audio software and hardware players may reject audio-only WebM, so
  downloaded or exported files for those users may need to be remuxed to `.opus` (Ogg).

## Open questions
- The chunk duration `<N>` was never specified; the 1-second figure is an assumption in the original notes.
- The claim that MSE support for WebM/Opus is excellent "across all modern browsers" (and that Ogg lacks it in Safari)
  was not verified against specific browser versions.
- The claim that WebM is "significantly easier to multiplex manually in real time than fMP4" is unsupported.
