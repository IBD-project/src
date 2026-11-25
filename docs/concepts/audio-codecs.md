# Audio codecs

Background for [ADR-001](../decisions/adr-001-opus-audio-codec.md), which records the decision (Opus). This page
explains the concepts and compares the candidates; it does not make the decision.

Claims marked **(unverified)** come from the original notes and have not been checked against a source.
They are collected in [Open items](#open-items).

## Codec vs. container

- A **codec** compresses and decompresses the audio signal (Opus, AAC, MP3, FLAC).
- A **container** wraps the compressed frames with metadata and synchronization (`.webm`, `.ogg`, `.mp4`,
  `.mkv`). The same codec can live in different containers.
- Opus must be packaged in `WebM` or `Ogg`; the choice is recorded in
  [ADR-002](../decisions/adr-002-opus-container.md).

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

## Lossy vs. lossless

*Lossy* means the encoder permanently discards data it judges negligible or masked to human hearing.
The original waveform cannot be reconstructed byte-for-byte. Data is lost in:

- High-frequency cutoff
- Psychoacoustic masking
- Quantization noise

*Lossless* (FLAC) and *uncompressed* (PCM) formats preserve the samples exactly.

## Encoder settings

A codec does not fix a single bitrate or frequency range; the encoder is configured with:

- **Target bitrate** (e.g. 32, 64, 128 kbps)
- **Bitrate mode**: constant (CBR) or variable (VBR)
- **Input sample rate** of the raw PCM fed to the encoder (e.g. 16, 44.1, 48 kHz)

Each codec does impose limits on those choices:

- **Bitrate bounds**: MP3 cannot exceed 320 kbps; Opus covers 6–510 kbps **(unverified)**.
- **Internal low-pass filtering**: at low bitrates the encoder cuts higher frequencies automatically to stay
  within budget.

## Candidates compared

| Codec | Type | Typical bitrate | Bandwidth | Browser support |
|---|---|---|---|---|
| Opus | Lossy | 16–64 kbps (speech), 64–128 kbps (general) | Very low | Excellent (`WebM` / `Ogg`) |
| AAC (AAC-LC) | Lossy | 64–192 kbps | Low–medium | Universal (`audio/mp4`, `audio/aac`) |
| MP3 | Lossy | 128–320 kbps | Medium | Universal |
| FLAC | Lossless | ~300–800 kbps | High | Good (most modern engines) |
| PCM (WAV) | Uncompressed | 705 kbps (16-bit 44.1 kHz mono) – 1411 kbps (stereo) | Extreme | Good |

## Storage estimates

Computed as `bitrate / 8 × duration`, per stream, in decimal units (1 MB = 10^6 bytes). The bitrate range used
for each codec is the one shown in the cell; it is narrower than the "typical bitrate" column above.

| Codec | 1 hour | 1 day | 1 week |
|---|---|---|---|
| Opus | 14.4 MB (32 kbps) – 28.8 MB (64 kbps) | 345.6 MB – 691.2 MB | 2.42 GB – 4.84 GB |
| AAC | 28.8 MB (64 kbps) – 57.6 MB (128 kbps) | 691.2 MB – 1.38 GB | 4.84 GB – 9.68 GB |
| MP3 | 57.6 MB (128 kbps) – 86.4 MB (192 kbps) | 1.38 GB – 2.07 GB | 9.68 GB – 14.52 GB |
| FLAC | 135 MB (300 kbps) – 360 MB (800 kbps) | 3.24 GB – 8.64 GB | 22.68 GB – 60.48 GB |
| PCM (WAV) | 317.25 MB (705 kbps) – 634.95 MB (1411 kbps) | 7.61 GB – 15.24 GB | 53.30 GB – 106.67 GB |

## Codec notes

Each codec is described along the same axes: network, storage and playback, ML, and behavior on
independently encoded chunks (the pipeline uploads audio periodically in chunks).

### Linear PCM (WAV)

- Network: impractical for periodic live pushes over constrained networks. Mono 16 kHz 16-bit uses ~256 kbps;
  stereo 44.1 kHz needs ~1.4 Mbps.
- Storage and playback: inflates S3 storage and player bandwidth by orders of magnitude.
- ML: the reference format inside server memory (no decode cost, bit-exact samples), but unsuitable across
  network boundaries.
- Chunks: no codec delay or padding, so chunks concatenate cleanly.

### FLAC

- Network: roughly 50–60% smaller than PCM **(unverified, approximate)**, still too heavy for real-time
  periodic chunk uploads on constrained links.
- Storage and playback: supported by modern browsers, but S3 egress stays high.
- ML: bit-exact; suited to archival or forensic work where lossy artifacts are unacceptable.

### MP3

- Network: bitrate-to-fidelity ratio is worse than [AAC](https://en.wikipedia.org/wiki/Advanced_Audio_Coding)
  and Opus.
- Storage and playback: universal client support.
- ML: encoder delay and bit-reservoir padding complicate concatenating chunks and aligning timestamps.

### AAC

- Network: standard across mobile and web; good fidelity at 48–64 kbps **(unverified; the table above lists
  AAC-LC from 64 kbps)**.
- Storage and playback: the de facto format for HLS/DASH and MP4 across iOS Safari, Chrome, and Firefox.
- ML: decodes reliably with `ffmpeg` or `torchaudio`. Drawbacks are higher algorithmic latency and patent
  licensing, compared with open standards **(unverified)**.
- Chunks: independently encoded chunks gain 1024 to 2112 padding samples at the start and end **(unverified)**,
  which causes drift and misalignment on concatenation.
- Pre-echo: larger transform windows smear percussive sounds (clicks, alarms, impacts) backward in time
  **(unverified)**.

### Opus

Specified in [RFC 6716](https://tools.ietf.org/html/rfc6716).

- Network: designed for low-latency streaming. At 24–32 kbps (speech) or 48–64 kbps (general sound events) it
  keeps a small footprint.
- Frame size: the original notes say 5–20 ms in one place and 2.5–5 ms in another **(unverified, conflicting)**.
  Confirm the configured frame size before relying on either figure.
- Storage and playback: supported by all modern browsers through the `<audio>` tag when packaged in `WebM` or
  `Ogg` containers.
- ML: current audio classification backbones ([AST](https://arxiv.org/abs/2104.01778),
  [BEATs](https://arxiv.org/abs/2212.09058), [Whisper](https://github.com/openai/whisper),
  [YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet)) are reported to tolerate
  lossy compression at bitrates ≥ 32 kbps **(unverified; no measurements cited)**.
- Chunks: packetizes continuous frames without padding drift **(unverified)**.

## Chunk behavior at a glance

Why independently encoded chunks matter here: each chunk is encoded on its own, decoded on the server, and
later concatenated for playback.

| Codec | Chunk-boundary issue (per original notes, unverified) |
|---|---|
| Opus | None reported: continuous frames, no padding drift |
| AAC | 1024–2112 padding samples per chunk edge: drift, spectral blips, misalignment |
| MP3 | Encoder delay and bit-reservoir padding break concatenation |
| FLAC | Not discussed in the notes |
| PCM (WAV) | None: raw samples |

## Suitability scores

Grades from 1 (worst) to 5 (best) per scenario. For storage and network bandwidth, 1 = biggest consumption and
5 = lowest consumption. These are judgment calls derived from the tables and notes above, not measurements;
scores that rest on **(unverified)** claims are marked with `*`.

| Codec | ML Ops (audio classification) | Playing audio livestream (HLS) | Storage | Network bandwidth |
|---|---|---|---|---|
| Opus | 4* | 2* | 5 | 5 |
| AAC (AAC-LC) | 3* | 5 | 4 | 4 |
| MP3 | 2* | 3* | 3 | 3 |
| FLAC | 5 | 2* | 2 | 2 |
| PCM (WAV) | 5 | 1 | 1 | 1 |

Rationale:

- **ML Ops**: PCM and FLAC are bit-exact, so there is no lossy-artifact risk. Opus is reported to be tolerated by
  common backbones at ≥ 32 kbps (no measurements). AAC is decoded reliably but pads chunk edges and smears
  transients (pre-echo). MP3 has encoder delay and bit-reservoir padding, which hurt chunk concatenation and
  timestamp alignment.
- **Livestream over HLS**: AAC is the de facto HLS format (see [AAC](#aac)). Opus is listed in this page only
  with `WebM` / `Ogg` containers; whether HLS can carry it (for example in fragmented MP4) and on which Safari
  versions is not checked here, hence the low score. MP3 and FLAC support in HLS is not checked either. PCM
  and FLAC bitrates are too high for live delivery over constrained links.
- **Storage and network bandwidth**: both follow the bitrate, so they rank identically. They come from the
  [storage estimates](#storage-estimates) (Opus 14.4–28.8 MB/hour up to PCM 317–635 MB/hour).

Reading the table: no codec wins every column. Opus leads on size, AAC leads on HLS playback, and the
lossless formats lead on ML fidelity but lose on size. Scores are unweighted; the decision depends on how
much each scenario matters to the pipeline.

## Open items

Not verified in this repository. Validate before treating them as facts:

- HLS compatibility: which codecs HLS can carry (Opus in fragmented MP4, FLAC, MP3) and the Safari / iOS
  versions that play them. This decides the livestream column and the validity of
  [ADR-001](../decisions/adr-001-opus-audio-codec.md).

- ML robustness at ≥ 32 kbps, and "virtually identical" AAC vs. Opus accuracy at ≥ 64 kbps: no measurements are
  cited. Test against the target model and dataset.
- Opus frame sizes (see [Opus](#opus)).
- Opus bitrate range of 6–510 kbps.
- AAC padding of 1024–2112 samples, pre-echo, decode cost, latency and patent claims.
- AAC "good fidelity at 48–64 kbps" vs. the 64–192 kbps range in the table.
- FLAC being 50–60% smaller than PCM.
- Browser support: Safari's Opus support (WebM vs. Ogg) for the browser versions actually targeted.
