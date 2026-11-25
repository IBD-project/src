#!/usr/bin/env python3
"""Set the decode time (tfdt) of an fMP4 media segment: patch_tfdt.py <init.mp4> <segment.m4s> <start_seconds>.

ffmpeg writes tfdt=0 for every segment it muxes on its own. A real disk saver would write the capture time of the
window's first sample. This script does that, so the per-window variants are not penalised for a timestamp bug
that a real implementation would not have. Reads the timescale from the init segment (mdhd).
"""
import struct
import sys


def find(buf, start, end, path):
    """Return (offset_of_box_payload, box_end) for the box type sequence in `path`."""
    o = start
    while o < end:
        size, typ = struct.unpack(">I4s", buf[o:o + 8])
        if size < 8:
            break
        if typ == path[0]:
            if len(path) == 1:
                return o + 8, o + size
            return find(buf, o + 8, o + size, path[1:])
        o += size
    raise SystemExit(f"box {path[0]!r} not found")


def timescale(init: bytes) -> int:
    payload, _ = find(init, 0, len(init), [b"moov", b"trak", b"mdia", b"mdhd"])
    version = init[payload]
    off = payload + (4 + 8 + 4 if version == 0 else 4 + 16 + 4) - 4 + 4
    # version 0: flags(4) + created(4) + modified(4) -> timescale at +12
    # version 1: flags(4) + created(8) + modified(8) -> timescale at +20
    off = payload + (12 if version == 0 else 20)
    return struct.unpack(">I", init[off:off + 4])[0]


def main() -> None:
    init_path, seg_path, start = sys.argv[1], sys.argv[2], float(sys.argv[3])
    init = open(init_path, "rb").read()
    seg = bytearray(open(seg_path, "rb").read())
    value = round(start * timescale(init))
    payload, _ = find(bytes(seg), 0, len(seg), [b"moof", b"traf", b"tfdt"])
    if seg[payload] == 1:
        seg[payload + 4:payload + 12] = struct.pack(">Q", value)
    else:
        seg[payload + 4:payload + 8] = struct.pack(">I", value)
    open(seg_path, "wb").write(seg)


if __name__ == "__main__":
    main()
