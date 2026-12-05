#!/usr/bin/env python3
"""Seed a running docker-compose stack with a sample audio file and one simulated streamer.

Idempotent: the streamer id is fixed, so re-runs target the same streamer. Standard library only.

Env vars: ORCH_URL, AUDIO_FILE, STREAMER_ID.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

ORCH_URL = os.environ.get("ORCH_URL", "http://localhost:3002").rstrip("/")
AUDIO_FILE = Path(os.environ.get("AUDIO_FILE", "church-bells.wav"))
STREAMER_ID = os.environ.get("STREAMER_ID", "00000000-0000-4000-8000-0000000b3115")


def die(msg: str) -> None:
    print(msg, file=sys.stderr)
    sys.exit(1)


def request(method: str, path: str, body: bytes | None = None,
            content_type: str | None = None) -> tuple[int, str]:
    req = urllib.request.Request(f"{ORCH_URL}{path}", data=body, method=method)
    if content_type:
        req.add_header("Content-Type", content_type)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, resp.read().decode(errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="replace")


def wait_for_orchestrator(attempts: int = 30, delay: float = 2.0) -> None:
    print(f"waiting for orchestrator at {ORCH_URL} ...")
    for _ in range(attempts):
        try:
            if request("GET", "/health/check")[0] < 400:
                return
        except (urllib.error.URLError, OSError):
            pass
        time.sleep(delay)
    die("orchestrator unreachable")


def upload_audio() -> str:
    key = AUDIO_FILE.name
    boundary = uuid.uuid4().hex
    body = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{key}"\r\n'
        "Content-Type: application/octet-stream\r\n\r\n"
    ).encode() + AUDIO_FILE.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    code, text = request("POST", "/audio", body, f"multipart/form-data; boundary={boundary}")
    if code == 201:
        print(f"audio '{key}' uploaded")
    elif code == 409:
        print(f"audio '{key}' is in use by a running streamer: keeping the existing file")
    else:
        die(f"audio upload failed (HTTP {code}): {text}")
    return key


def launch_streamer(audio_key: str) -> None:
    payload = {
        "streamer_id": STREAMER_ID,
        "audio_config": {
            "s3_audio_key": audio_key,
            "chunk_seconds": 1,
            "num_channels": 1,
            "sample_rate": 48000,
        },
    }
    code, text = request("POST", "/audio-streamers", json.dumps(payload).encode(),
                         "application/json")
    if code != 201:
        die(f"streamer creation failed (HTTP {code}): {text}")
    print(f"streamer {STREAMER_ID} launched")


def main() -> None:
    if not AUDIO_FILE.is_file():
        die(f"missing audio file: {AUDIO_FILE}")
    wait_for_orchestrator()
    launch_streamer(upload_audio())


if __name__ == "__main__":
    main()
