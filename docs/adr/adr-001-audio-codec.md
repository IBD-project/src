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

### Storage estimates

Computed as `bitrate / 8 × duration`, per stream.

| Codec | 1 hour | 1 day | 1 week |
|---|---|---|---|
| Opus | 14.4 MB (32 kbps) – 28.8 MB (64 kbps) | 345.6 MB – 691.2 MB | 2.42 GB – 4.84 GB |
| AAC | 28.8 MB (64 kbps) – 57.6 MB (128 kbps) | 691.2 MB – 1.38 GB | 4.84 GB – 9.68 GB |
| MP3 | 57.6 MB (128 kbps) – 86.4 MB (192 kbps) | 1.38 GB – 2.07 GB | 9.68 GB – 14.52 GB |
| FLAC | 135 MB (300 kbps) – 360 MB (800 kbps) | 3.24 GB – 8.64 GB | 22.68 GB – 60.48 GB |
| PCM (WAV) | 317.25 MB (705 kbps) – 634.95 MB (1411 kbps) | 7.61 GB – 15.24 GB | 53.30 GB – 106.67 GB |

### Codec notes

**Linear PCM (WAV)**
- Network: impractical for periodic live pushes over constrained networks.
  Mono 16 kHz 16-bit uses ~256 kbps; stereo 44.1 kHz needs ~1.4 Mbps.
- Storage and playback: inflates S3 storage and player bandwidth by orders of magnitude.
- ML: the reference format inside server memory (no decode cost, bit-exact samples), but unsuitable across network boundaries.

**FLAC**
- Network: roughly 50–60% smaller than PCM, still too heavy for real-time periodic chunk uploads on constrained links.
- Storage and playback: supported by modern browsers, but S3 egress stays high.
- ML: bit-exact; suited to archival or forensic work where lossy artifacts are unacceptable.

**MP3**
- Network: bitrate-to-fidelity ratio is worse than [AAC](https://en.wikipedia.org/wiki/Advanced_Audio_Coding) and Opus.
- Storage and playback: universal client support.
- ML: encoder delay and bit-reservoir padding complicate concatenating chunks and aligning timestamps.

**AAC**
- Network: standard across mobile and web; good fidelity at 48–64 kbps.
- Storage and playback: the de facto format for HLS/DASH and MP4 across iOS Safari, Chrome, and Firefox.
- ML: decodes reliably with `ffmpeg` or `torchaudio`. Drawbacks are higher algorithmic latency and patent licensing, compared with open standards.

**Opus** ([RFC 6716](https://tools.ietf.org/html/rfc6716))
- Network: designed for low-latency streaming (5–20 ms frames). At 24–32 kbps (speech) or 48–64 kbps (general sound events) it keeps a small footprint.
- Storage and playback: supported by all modern browsers through the `<audio>` tag when packaged in `WebM` or `Ogg` containers.
- ML: current audio classification backbones ([AST](https://arxiv.org/abs/2104.01778), [BEATs](https://arxiv.org/abs/2212.09058), [Whisper](https://github.com/openai/whisper), [YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet)) are reported to tolerate lossy compression at bitrates ≥ 32 kbps.

### Background: lossy compression and codec limits

*Lossy* means the encoder permanently discards data it judges negligible or masked to human hearing.
The original waveform cannot be reconstructed byte-for-byte. Data is lost in:
- High-frequency cutoff
- Psychoacoustic masking
- Quantization noise

A codec does not fix a single bitrate or frequency range; the encoder is configured with:
- **Target bitrate** (e.g. 32, 64, 128 kbps)
- **Bitrate mode**: constant (CBR) or variable (VBR)
- **Input sample rate** of the raw PCM fed to the encoder (e.g. 16, 44.1, 48 kHz)

Each codec does impose limits on those choices:
- **Bitrate bounds**: MP3 cannot exceed 320 kbps; Opus covers 6–510 kbps.
- **Internal low-pass filtering**: at low bitrates the encoder cuts higher frequencies automatically to stay within budget.

## Decision
Use **Opus** inside a **WebM** container (see [ADR-002](adr-002-opus-container.md)) for all three stages:

1. **Edge-to-server ingestion:** the client (browser `MediaRecorder` or native agent) encodes to Opus at **32–64 kbps**.
2. **ML pipeline:** on receipt, decode each chunk in memory with `libopus`, `ffmpeg`, or `torchaudio` to 16 kHz or 22.05 kHz float32 PCM, and extract Mel-spectrograms from that buffer.
3. **S3 and browser playback:** store the aggregated chunks or chunk manifests in S3 as `.webm` (or `.opus` / `.ogg`); the browser plays them with the HTML5 `<audio>` element or Media Source Extensions (MSE).

```
+-------------------------------------------------------------+
| Container (.webm, .ogg, .mp4, .mkv)                         |
|                                                             |
|  [Header & Metadata]  -> Duration, Sample Rate, Tags        |
|  [Synchronization]    -> Timestamps, Chunks, Packet Index   |
|                                                             |
|  +-------------------------------------------------------+  |
|  | Codec Stream (e.g., Opus, AAC, Vorbis)                |  |
|  | Raw compressed frames of binary audio data            |  |
|  +-------------------------------------------------------+  |
+-------------------------------------------------------------+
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
