# ADR-001: Use Opus as the audio codec

## Status
Accepted

## Date
2026-11-04

## Context
Audio is captured on the client, pushed periodically to a server in chunks, fed into an ML pipeline,
and stored in S3 for browser-based playback.

The codec must satisfy all of the following:
- Minimal network bandwidth for periodic chunk uploads
- Native playback in browsers
- Enough fidelity for audio classification models (ML feature extraction)
- Clean behavior on independently encoded chunks (no padding or timestamp drift when chunks are concatenated)

### Candidates compared

| Codec | Type | Typical bitrate | Bandwidth | Browser support |
|---|---|---|---|---|
| Opus | Lossy | 16–64 kbps (speech), 64–128 kbps (general) | Very low | Excellent (`WebM` / `Ogg`) |
| AAC (AAC-LC) | Lossy | 64–192 kbps | Low–medium | Universal (`audio/mp4`, `audio/aac`) |
| MP3 | Lossy | 128–320 kbps | Medium | Universal |
| FLAC | Lossless | ~300–800 kbps | High | Good (most modern engines) |
| PCM (WAV) | Uncompressed | 705–1411 kbps (16-bit 44.1 kHz mono/stereo) | Extreme | Good |

## Decision
Use **Opus** inside a **WebM** container (see [ADR-002](adr-002-opus-container.md)) for all three stages:

1. **Edge-to-server ingestion:** the client (browser `MediaRecorder` or native agent) encodes to Opus at **32–64 kbps**.
2. **ML pipeline:** on receipt, decode each chunk in memory with `libopus`, `ffmpeg`, or `torchaudio` to 16 kHz or 22.05 kHz float32 PCM, and extract Mel-spectrograms from that buffer.
3. **S3 and browser playback:** store the aggregated chunks or chunk manifests in S3 as `.webm` (or `.opus` / `.ogg`); the browser plays them with the HTML5 `<audio>` element or Media Source Extensions (MSE).

```mermaid
flowchart TD
    subgraph Container["Container (.webm, .ogg, .mp4, .mkv)"]
        direction TB
        
        subgraph TopSection[" "]
            direction LR
            H["Header & Metadata"] --> H_Desc["Duration, Sample Rate, Tags"]
            S["Synchronization"] --> S_Desc["Timestamps, Chunks, Packet Index"]
        end

        subgraph Codec["Codec Stream (e.g., Opus, AAC, Vorbis)"]
            Data["Raw compressed frames of binary audio data"]
        end

        TopSection ~~~ Codec
    end

    style TopSection fill:none,stroke:none
```

## Alternatives Considered

### AAC
- Pros: universal playback, de facto HLS/DASH format.
- Cons: in a periodic chunked pipeline it causes operational problems (below). On a complete, self-contained file at equivalent bitrates (≥ 64 kbps), classification accuracy is reported to be virtually identical to Opus, so the difference is operational, not model accuracy.
  - **Chunk padding:** AAC adds 1024 to 2112 padding samples at the start and end of independently encoded chunks. Decoding isolated chunks yields extra samples, causing phase drift, spectral blips, and misalignment on concatenation. Opus packetizes continuous frames without padding drift.
  - **Pre-echo:** percussive sounds (clicks, alarms, impacts) smear energy backward in time because of AAC's larger transform windows. Opus can use frames as short as 2.5–5 ms, which preserves the sharp temporal edges that acoustic event detection relies on.
  - **Decode cost:** `libopus` is reported to decode chunks to float32 PCM faster and with less memory than AAC demuxers and decoders, which matters when processing millions of chunks in memory.
  - **Container fragmentation and browser compatibility:** listed as a third issue in the source notes but never explained (see Open questions).
- Rejected: padding drift, pre-echo, and decode overhead. Use AAC only if legacy Apple hardware running software from before 2021 must be supported.

### MP3
- Pros: universal client support.
- Cons: worse bitrate-to-fidelity than AAC and Opus; encoder delay and bit-reservoir padding break chunk concatenation.
- Rejected: strictly dominated by AAC and Opus here.

### FLAC
- Pros: lossless, bit-exact; good browser support.
- Cons: ~300–800 kbps is too heavy for real-time chunk uploads, and S3 egress stays high.
- Rejected: bandwidth. Remains an option for archival or forensic use.

### PCM (WAV)
- Pros: zero decode overhead, bit-exact.
- Cons: 705–1411 kbps; inflates upload, storage, and playback bandwidth by orders of magnitude.
- Rejected: bandwidth. Still the in-memory format after decoding.

## Consequences
- Upload bandwidth and S3 storage are the lowest of the candidates (about 14.4–28.8 MB per hour per stream at 32–64 kbps).
- The server must decode Opus to PCM before feature extraction.
- Opus is lossy; any use case needing bit-exact audio (archival, forensics) needs a separate FLAC or PCM path.
- At 48–64 kbps Opus is reported to preserve the full 20 kHz (fullband) spectrum, which serves both browser playback and high-frequency ML features.
- Opus requires a `WebM` or `Ogg` container; the choice is recorded in [ADR-002](adr-002-opus-container.md).
- Legacy Apple devices running software from before 2021 are not supported by this choice.

## Open questions
These claims come from the original notes and were not verified here:
- ML robustness at ≥ 32 kbps and "virtually identical" accuracy for AAC vs. Opus at ≥ 64 kbps cite no measurements. Validate against the target model and dataset.
- The notes give Opus frame sizes as 5–20 ms in one place and down to 2.5–5 ms in another. Opus frame sizes span 2.5–60 ms; confirm the configured frame size.
- The "container fragmentation and browser compatibility myth" point for AAC has no supporting text.
- The "before 2021" cutoff for legacy Apple hardware has no source, and Safari's Opus support (WebM vs. Ogg) should be checked against the browser versions actually targeted.
- The 50–60% FLAC-vs-PCM reduction is approximate.
