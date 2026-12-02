#!/usr/bin/env bash
set -euo pipefail

ORCH_URL="${ORCH_URL:-http://localhost:8000}"
AUDIO_FILE="${AUDIO_FILE:-church-bells.wav}"
# Fixed UUID: re-running targets the same streamer instead of creating a new one each time.
STREAMER_ID="${STREAMER_ID:-00000000-0000-4000-8000-0000000b3115}"

AUDIO_KEY="$(basename "$AUDIO_FILE")"
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT

[[ -f "$AUDIO_FILE" ]] || { echo "missing audio file: $AUDIO_FILE" >&2; exit 1; }

echo "waiting for orchestrator at $ORCH_URL ..."
for _ in $(seq 1 30); do
  curl -sf "$ORCH_URL/health/check" >/dev/null && break
  sleep 2
done
curl -sf "$ORCH_URL/health/check" >/dev/null || { echo "orchestrator unreachable" >&2; exit 1; }

# 1. ingest the audio file (201 = created/replaced)
code=$(curl -s -o "$OUT" -w '%{http_code}' \
  -X POST "$ORCH_URL/audio" -F "file=@${AUDIO_FILE}")
case "$code" in
  201) echo "audio '$AUDIO_KEY' uploaded" ;;
  409) echo "audio '$AUDIO_KEY' is in use by a running streamer: keeping the existing file" ;;
  *)   echo "audio upload failed (HTTP $code): $(cat "$OUT")" >&2; exit 1 ;;
esac

# 2. create the audio config and launch the streamer
code=$(curl -s -o "$OUT" -w '%{http_code}' \
  -X POST "$ORCH_URL/audio-streamers" \
  -H 'Content-Type: application/json' \
  -d "{
    \"streamer_id\": \"${STREAMER_ID}\",
    \"audio_config\": {
      \"s3_audio_key\": \"${AUDIO_KEY}\",
      \"chunk_seconds\": 1,
      \"num_channels\": 1,
      \"sample_rate\": 48000
    }
  }")
[[ "$code" == "201" ]] || {
  echo "streamer creation failed (HTTP $code): $(cat "$OUT")" >&2; exit 1; }
echo "streamer $STREAMER_ID launched"
