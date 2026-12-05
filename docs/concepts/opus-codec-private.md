# Opus `CodecPrivate` (`OpusHead`)

Explains what the Opus `CodecPrivate` / `OpusHead` header is, what it contains, and why any component that
decodes or repackages Opus audio needs it.

Claims marked **(unverified)** were not checked against a source. They are collected in
[Open items](#open-items).

## Terms

- **Codec**: compresses and decompresses audio. Here it is Opus. See [Audio codecs](audio-codecs.md).
- **Container**: the file format that wraps compressed audio with metadata and timing, e.g. `.webm` or `.mp4`.
- **Packet**: one compressed piece of audio, covering a few milliseconds of sound.
- **Track**: one stream inside a container, e.g. the audio track. Each track carries its own settings.
- **`CodecPrivate`**: a track setting in WebM/Matroska. It is a small byte slot that holds whatever the codec
  needs before decoding the first packet.
- **`OpusHead`**: the 19-byte header that Opus stores in that slot. It describes how to decode and play the
  packets. It is defined in RFC 7845 **(unverified)**.
- **Encoder**: the part that turns raw sound into compressed packets.
- **Decoder**: the part of a player that turns compressed packets back into sound.
- **Muxer / demuxer**: a muxer packs packets and settings into a container; a demuxer unpacks them again.
- **Remuxing**: moving the same packets from one container to another without decoding them, e.g. from WebM
  to MP4.
- **MP4 box**: the building block of an MP4 file. Each box has a size, a four-letter name (its type) and a
  payload. A payload can hold data or more boxes, so an MP4 file is a tree of boxes.
- **`dOps`**: the MP4 box that holds Opus decoder settings. It is the MP4 counterpart of `OpusHead` in WebM.
  See [What `dOps` is](#what-dops-is).

## Where `OpusHead` sits in a WebM file

```mermaid
flowchart TD
    subgraph Container["WebM container"]
        direction TB

        subgraph Track["Audio track settings"]
            direction LR
            C["CodecID"] --> C_Desc["A_OPUS"]
            P["CodecPrivate"] --> P_Desc["OpusHead (19 bytes)"]
            S["Sample rate, channels"]
        end

        subgraph Codec["Codec stream (Opus)"]
            Data["Opus packets with timestamps"]
        end

        Track ~~~ Codec
    end

    style Track fill:none
```

The track settings describe the stream once. The packets carry only the audio itself.

The Matroska codec mapping requires `CodecPrivate` to hold `OpusHead` for `A_OPUS` tracks **(unverified)**.

## `OpusHead` layout

| Offset | Size | Field | Meaning |
|---|---|---|---|
| 0 | 8 bytes | magic | ASCII text `OpusHead` |
| 8 | u8 | version | `1` |
| 9 | u8 | channels | `1` = mono, `2` = stereo |
| 10 | u16 LE | pre_skip | samples (at 48 kHz) the decoder drops at stream start |
| 12 | u32 LE | input_sample_rate | sample rate of the original audio; informational only |
| 16 | i16 LE | output_gain | volume adjustment, Q7.8 dB; usually `0` |
| 18 | u8 | mapping_family | speaker layout; `0` = plain mono or stereo, no extra table |
| 19 | variable | mapping table | present only when `mapping_family != 0` |

LE means little-endian: the lowest byte comes first. The minimum valid header is 19 bytes and starts with the
`OpusHead` magic.

### Pre-skip

The Opus encoder needs a short warm-up. The first samples it produces are not part of the real signal.
`pre_skip` tells the decoder how many samples to discard, so playback starts clean.

The warm-up happens once per encoder. If one encoder runs continuously across many chunks, only the start of
the first chunk contains warm-up samples. Every chunk can then carry the same `OpusHead`.

## Why packets alone are not enough

Every Opus packet starts with a one-byte TOC (table of contents, RFC 6716). It gives the frame duration, the
mode, the audio bandwidth and a stereo flag. It does not give:

- the pre-skip,
- the output gain,
- the channel mapping family.

A decoder therefore cannot be set up from the packets alone. It needs `OpusHead` first.

## Path through a WebM-to-HLS pipeline

A typical flow: an encoder produces Opus packets, a muxer wraps them in WebM, and a remuxer later moves them
into fragmented MP4 for HLS (see [HLS](hls.md)).

```mermaid
flowchart LR
    subgraph Producer["Producer"]
        E["Opus encoder"] --> M["WebM muxer<br/>writes OpusHead into CodecPrivate"]
    end

    subgraph Remuxer["Remuxer"]
        D["WebM demuxer<br/>reads CodecPrivate"] --> I["Init segment builder<br/>OpusHead to dOps box"]
        D --> G["Media segment builder<br/>packets to .m4s"]
    end

    subgraph Storage["Storage"]
        Init["init.mp4"]
        Seg["*.m4s"]
    end

    Player["HLS player"]

    M -- "WebM chunks" --> D
    I --> Init
    G --> Seg
    Init -- "read first: decoder setup" --> Player
    Seg -- "audio data" --> Player
```

Steps:

1. The producer encodes audio to Opus and wraps it in WebM, with `OpusHead` in the track's `CodecPrivate`.
2. The remuxer unpacks the WebM and takes out the packets and the `OpusHead`.
3. It repackages the audio as fragmented MP4:
    - one **init segment** (`init.mp4`) holding the decoder settings;
    - many **media segments** (`*.m4s`) holding the packets.
4. An HLS player loads the init segment first, sets up its decoder, then plays the media segments.

If the producer leaves `CodecPrivate` empty, step 2 has no `OpusHead`, and the pipeline breaks there. The
producer itself does not notice: it only encodes and sends, and never decodes.

### What `dOps` is

`dOps` stands for "Opus Specific Box" **(unverified)**. It is defined in the "Opus in ISO BMFF" specification
**(unverified)**. ISO BMFF is the family of formats MP4 belongs to.

WebM and MP4 store the same decoder settings in different places:

| Container | Where the Opus decoder settings live | Name |
|---|---|---|
| WebM | the audio track's `CodecPrivate` slot | `OpusHead` |
| MP4 | a box inside the init segment | `dOps` |

So when audio moves from WebM to MP4, `OpusHead` has to be rewritten as `dOps`. The packets stay the same.

`dOps` is nested deep in the init segment. A player walks this box tree to find it **(unverified)**:

```mermaid
flowchart TD
    subgraph InitSegment["init.mp4 (init segment)"]
        direction TB
        ftyp["ftyp: file type"]

        subgraph moov["moov: movie metadata"]
            subgraph trak["trak: one track"]
                subgraph mdia["mdia: media info"]
                    subgraph minf["minf: media details"]
                        subgraph stbl["stbl: sample table"]
                            subgraph stsd["stsd: sample descriptions"]
                                subgraph Opus["Opus: audio sample entry<br/>channel count, sample rate"]
                                    dOps["dOps: Opus decoder settings"]
                                end
                            end
                        end
                    end
                end
            end
        end

        ftyp ~~~ moov
    end
```

- `Opus` (the sample entry) tells the player: this track is Opus audio.
- `dOps` inside it tells the player how to set up the Opus decoder.

### From `OpusHead` to `dOps`

The remuxer copies the `OpusHead` fields into `dOps`:

```mermaid
flowchart LR
    subgraph OH["OpusHead (WebM CodecPrivate, little-endian)"]
        direction TB
        a1["magic 'OpusHead'"]
        a2["version = 1"]
        a3["channels"]
        a4["pre_skip"]
        a5["input_sample_rate"]
        a6["output_gain"]
        a7["mapping_family"]
    end

    subgraph DO["dOps box (MP4 init segment, big-endian)"]
        direction TB
        b2["version = 0"]
        b3["channels"]
        b4["pre_skip"]
        b5["input_sample_rate"]
        b6["output_gain"]
        b7["mapping_family"]
    end

    a1 -. "dropped" .-> DO
    a2 -. "replaced" .-> b2
    a3 --> b3
    a4 --> b4
    a5 --> b5
    a6 --> b6
    a7 --> b7
```

- The magic text is not copied.
- The `dOps` version is `0`, not the `OpusHead` version.
- The byte order changes from little-endian to big-endian.
- When `mapping_family != 0`, the mapping table after offset 19 is appended as well.

Without `OpusHead` there is no `dOps` box. Without the `dOps` box there is no valid init segment, and without
the init segment the HLS stream cannot be played.

## Building an `OpusHead`

Some muxing libraries do not generate `OpusHead` themselves **(unverified)**. The producer then has to build
the 19 bytes and hand them to the muxer as the track's codec-private data. Example in Rust:

```rust
let mut opus_head = Vec::with_capacity(19);
opus_head.extend_from_slice(b"OpusHead");
opus_head.push(1);                                       // version
opus_head.push(channels);                                // u8: 1 or 2
opus_head.extend_from_slice(&pre_skip.to_le_bytes());    // u16, in 48 kHz samples
opus_head.extend_from_slice(&input_sample_rate.to_le_bytes()); // u32
opus_head.extend_from_slice(&0i16.to_le_bytes());        // output gain
opus_head.push(0);                                       // mapping family: mono/stereo
```

`pre_skip` should come from the encoder's lookahead, converted to 48 kHz samples. A commonly quoted default
is 312 samples (6.5 ms) **(unverified)**; do not use it unless it matches the encoder.

## Open items

Not verified here. Validate before treating them as facts:

- `OpusHead` being defined in RFC 7845, and `dOps` in the "Opus in ISO BMFF" specification.
- `dOps` standing for "Opus Specific Box", and the exact box path from `moov` down to `dOps`.
- The Matroska requirement that `A_OPUS` tracks must carry `OpusHead` in `CodecPrivate`.
- Which muxing libraries generate `OpusHead` automatically and which need it passed in.
- The 312-sample pre-skip default, and how to read the real lookahead from a given encoder.
- Which HLS players accept Opus in fragmented MP4 (also listed in [Audio codecs](audio-codecs.md#open-items)).
