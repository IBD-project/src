# Experiment: Opus fMP4 vs AAC fMP4 over HLS

Question: can the pipeline keep Opus end to end (WebM on ingress, fMP4 in S3 and HLS), or does it need AAC for
HLS and DVR playback? Background: [ADR-001](../../docs/decisions/adr-001-opus-audio-codec.md),
[ADR-002](../../docs/decisions/adr-002-opus-container.md),
[hls.md](../../docs/concepts/hls.md) section 5.

## Variants

| Variant | What it simulates |
|---|---|
| `opus` | Streamer sends Opus in WebM. The disk saver remuxes it to fMP4. No re-encode. |
| `aac` | Same input, transcoded to AAC 64 kbps with one continuous encoder, cut into 6 s segments. |
| `naive` | Same input, but every 6 s window is encoded on its own (new init segment and `EXT-X-DISCONTINUITY` per window). Every segment has `tfdt=0`, so timing relies on the discontinuity tags. |
| `opus-win` | The diagram's disk saver: 1 s self-contained WebM chunks, six joined and remuxed per window, `tfdt` set to the window start, one init segment, no discontinuity. |
| `aac-win` | Same chunks, but each window is decoded and AAC-encoded on its own. `tfdt` fixed, one init segment. |

Input: 60 s, 440 Hz sine, 48 kHz mono, Opus 32 kbps in WebM. A pure tone makes a click or gap at a join audible.

## Run

Needs `ffmpeg`, `curl`, `tar`, `python3`.

```bash
./fetch-hlsjs.sh   # downloads hls.js 1.7.4 into ./vendor
./generate.sh      # builds ./out/{opus,aac,naive}
./check.py         # offline numbers, no browser
./serve.py         # then open http://localhost:8000 in Chrome or Brave
```

In the page: read the "Browser support" block, play each variant, and use the seek buttons. Listen for clicks at
6, 12, 18 ... s and right after each seek.

## Results so far

Listening (developer, Brave, seeks included, tone input): `opus` and `aac` play without glitches, `naive` glitches.
`opus-win` and `aac-win` not heard yet.

Caveat on `naive`: its segments all have `tfdt=0` and rely on `EXT-X-DISCONTINUITY`, so the glitch may come from
the timestamp reset and not only from AAC padding. `aac-win` removes that confound.

Offline (`./check.py`, ffmpeg 7.1.1, run 2026-11-25). Expected audio is 60.000 s:

| Variant | Segments | `EXTINF` sum | Decoded | Discontinuities |
|---|---|---|---|---|
| opus | 11 | 60.021 s | 60.014 s | 0 |
| aac | 11 | 60.032 s | 60.032 s | 0 |
| naive | 18 | 60.326 s | 60.331 s | 9 |
| opus-win | 10 | 60.000 s | 59.813 s | 0 |
| aac-win | 10 | 60.148 s | 59.776 s | 0 |

What this shows:
- Remuxing WebM Opus to fMP4 with ffmpeg works. No re-encode.
- Each self-contained 1 s WebM chunk has 50 packets (1.000 s) but decodes to 0.9935 s: the decoder drops about
  6.5 ms of Opus pre-skip at the start of every chunk. Sixty chunks decoded one by one give 59.610 s. So whoever
  decodes chunks independently (for example the ML pipeline) loses about 6.5 ms per chunk. This is a measurement
  with ffmpeg, not an explanation of every number in the table.
- `opus-win` and `aac-win` decode about 0.19-0.22 s short over 10 joins in ffmpeg. I did not find the cause. It may
  be pre-skip per window, or how ffmpeg reads the playlist. Only listening tells whether it is audible.
- Encoding each window separately splits the AAC window into a 6.016 s and a 0.021 s segment in `naive`.

What this does not show (not tested yet):
- `opus-win` and `aac-win` by ear.
- Whether the Opus decoder, started cold at each chunk or window, produces an audible artifact.
- DVR seek behaviour with `opus-win` (80 ms pre-roll, edit list).
- Safari or any Apple device. Out of scope by the developer's choice.

Fill in after the browser run:

| Check | opus | aac | naive | opus-win | aac-win |
|---|---|---|---|---|---|
| `isTypeSupported` result | | | | | |
| Plays from start | | | | | |
| Click at segment joins | | | | | |
| Glitch after seek | | | | | |
