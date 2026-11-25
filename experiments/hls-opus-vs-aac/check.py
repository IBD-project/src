#!/usr/bin/env python3
"""Offline numbers for the three variants (no browser). Needs ffmpeg and ffprobe.

For every variant: segment count, sum of segment durations from the playlist, and how much audio ffmpeg
actually decodes from the playlist. A 60 s source should give 60.000 s.
"""
import re
import subprocess
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parent / "out"
RATE = 48000
EXPECTED_S = 60.0


def playlist_stats(path: Path):
    text = path.read_text()
    durations = [float(x) for x in re.findall(r"#EXTINF:([\d.]+)", text)]
    return len(durations), sum(durations), text.count("#EXT-X-DISCONTINUITY")


def decode_bytes(path: Path) -> int:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-f", "s16le", "-ac", "1", "-ar", str(RATE), "-"],
        check=True, capture_output=True,
    ).stdout
    return len(raw)


def decoded_seconds(path: Path) -> float:
    """Decode the whole playlist. ffmpeg's HLS reader stops at a changed init segment, so a playlist
    with several EXT-X-MAP entries is decoded one group (init + its segments) at a time instead."""
    text = path.read_text()
    groups = re.split(r"#EXT-X-DISCONTINUITY\n", text)
    if len(groups) == 1:
        return decode_bytes(path) / 2 / RATE
    total = 0
    tmp = path.parent / "_group.mp4"
    for g in groups:
        init = re.search(r'#EXT-X-MAP:URI="([^"]+)"', g).group(1)
        segs = re.findall(r"^(seg_\S+)$", g, re.M)
        tmp.write_bytes(b"".join((path.parent / f).read_bytes() for f in [init, *segs]))
        total += decode_bytes(tmp)
    tmp.unlink()
    return total / 2 / RATE


def main() -> int:
    if not (OUT / "stream.webm").exists():
        print("Run ./generate.sh first", file=sys.stderr)
        return 1
    print(f"expected audio: {EXPECTED_S:.3f} s")
    print(f"{'variant':8} {'segments':>8} {'EXTINF sum':>11} {'decoded':>9} {'discont.':>9}")
    for name in ("opus", "aac", "naive", "opus-win", "aac-win"):
        n, total, disc = playlist_stats(OUT / name / "index.m3u8")
        dec = decoded_seconds(OUT / name / "index.m3u8")
        print(f"{name:8} {n:8d} {total:11.3f} {dec:9.3f} {disc:9d}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
