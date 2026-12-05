#!/usr/bin/env bash
# Build three HLS variants from one 60 s test tone. Needs ffmpeg.
#
#   out/opus/   Opus (webm in) -> remuxed to fMP4, no re-encode        (proposed design)
#   out/aac/    Opus (webm in) -> AAC 64k, ONE continuous encoder      (disk saver done right)
#   out/naive/  Opus (webm in) -> AAC 64k, each 6 s window encoded on  (disk saver done naively)
#               its own, new init segment + EXT-X-DISCONTINUITY per window.
#               NOTE: every segment has tfdt=0, so the discontinuity tags carry all timing.
#   out/opus-win/  1 s WebM chunks (what Kafka carries) -> 6 chunks joined -> remuxed per window, tfdt patched,
#                  one init segment, no discontinuity.                  (disk saver as in the diagram)
#   out/aac-win/   same chunks, each 6 s window decoded and AAC-encoded on its own, tfdt patched, one init.
#
# The 440 Hz sine makes any click or gap at a segment join easy to hear.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/out"
WIN=6
WINDOWS=10   # 10 x 6 s = 60 s
FF="ffmpeg -v error -y"

rm -rf "$OUT"
mkdir -p "$OUT/opus" "$OUT/aac" "$OUT/naive" "$OUT/opus-win" "$OUT/aac-win" "$OUT/chunks"

# Streamer: 48 kHz mono tone, Opus 32 kbps in WebM (what Kafka would carry).
$FF -f lavfi -i "sine=frequency=440:duration=60:sample_rate=48000" -ac 1 "$OUT/src.wav"
$FF -i "$OUT/src.wav" -c:a libopus -b:a 32k -f webm "$OUT/stream.webm"

HLS="-f hls -hls_time $WIN -hls_playlist_type vod -hls_segment_type fmp4"

# Variant 1: remux only.
$FF -i "$OUT/stream.webm" -c:a copy $HLS \
  -hls_fmp4_init_filename init.mp4 -hls_segment_filename "$OUT/opus/seg_%03d.m4s" "$OUT/opus/index.m3u8"

# Variant 2: one continuous AAC encoder.
$FF -i "$OUT/stream.webm" -c:a aac -b:a 64k $HLS \
  -hls_fmp4_init_filename init.mp4 -hls_segment_filename "$OUT/aac/seg_%03d.m4s" "$OUT/aac/index.m3u8"

# Variant 3: every window encoded separately, timestamps shifted to the window start.
{
  echo "#EXTM3U"
  echo "#EXT-X-VERSION:7"
  echo "#EXT-X-TARGETDURATION:$((WIN + 1))"
  echo "#EXT-X-MEDIA-SEQUENCE:0"
  echo "#EXT-X-PLAYLIST-TYPE:VOD"
} > "$OUT/naive/index.m3u8"
for i in $(seq 0 $((WINDOWS - 1))); do
  $FF -ss $((WIN * i)) -t $WIN -i "$OUT/stream.webm" -output_ts_offset $((WIN * i)) \
    -c:a aac -b:a 64k $HLS \
    -hls_fmp4_init_filename "init_$i.mp4" -hls_segment_filename "$OUT/naive/seg_${i}_%03d.m4s" \
    "$OUT/naive/win_$i.m3u8"
  {
    [ "$i" -gt 0 ] && echo "#EXT-X-DISCONTINUITY"
    grep -E '^(#EXT-X-MAP|#EXTINF|seg_)' "$OUT/naive/win_$i.m3u8"
  } >> "$OUT/naive/index.m3u8"
  rm "$OUT/naive/win_$i.m3u8"
done
echo "#EXT-X-ENDLIST" >> "$OUT/naive/index.m3u8"

# Variants 4 and 5: model the diagram. The streamer sends self-contained 1 s WebM chunks; the disk saver joins
# six of them and writes one fMP4 segment per window. tfdt is set to the window start.
$FF -i "$OUT/stream.webm" -c copy -f segment -segment_time 1 -reset_timestamps 1 "$OUT/chunks/c_%03d.webm"

build_win() {  # $1 = variant dir name, $2.. = ffmpeg audio options
  local name="$1"; shift
  local dir="$OUT/$name"
  {
    echo "#EXTM3U"; echo "#EXT-X-VERSION:7"; echo "#EXT-X-TARGETDURATION:$((WIN + 1))"
    echo "#EXT-X-MEDIA-SEQUENCE:0"; echo "#EXT-X-PLAYLIST-TYPE:VOD"; echo '#EXT-X-MAP:URI="init.mp4"'
  } > "$dir/index.m3u8"
  for i in $(seq 0 $((WINDOWS - 1))); do
    : > "$dir/list.txt"
    for c in $(seq $((WIN * i)) $((WIN * i + WIN - 1))); do
      printf "file '%s/chunks/c_%03d.webm'\n" "$OUT" "$c" >> "$dir/list.txt"
    done
    # -hls_time 100 (last option wins) keeps the whole window in ONE segment; the muxer would otherwise
    # split off the last 20 ms packet because the joined chunks are slightly longer than 6 s.
    $FF -f concat -safe 0 -i "$dir/list.txt" "$@" $HLS -hls_time 100 \
      -hls_fmp4_init_filename "init_$i.mp4" -hls_segment_filename "$dir/seg_${i}_%03d.m4s" "$dir/win.m3u8"
    "$HERE/patch_tfdt.py" "$dir/init_$i.mp4" "$dir/seg_${i}_000.m4s" $((WIN * i))
    grep -E '^#EXTINF' "$dir/win.m3u8" >> "$dir/index.m3u8"
    echo "seg_${i}_000.m4s" >> "$dir/index.m3u8"
    [ "$i" -eq 0 ] && cp "$dir/init_0.mp4" "$dir/init.mp4"
    rm -f "$dir/init_$i.mp4" "$dir/win.m3u8"
  done
  rm -f "$dir/list.txt"
  echo "#EXT-X-ENDLIST" >> "$dir/index.m3u8"
}
build_win opus-win -c:a copy
build_win aac-win -c:a aac -b:a 64k

echo "Done. Playlists:"
ls "$OUT"/*/index.m3u8
