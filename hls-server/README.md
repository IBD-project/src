# hls-server

Stateless HTTP/HLS streaming microservice that serves live and DVR audio playlists, segment
timelines, and fMP4 media bytes to browser clients (`hls.js`).

> **Blueprint Status:** Proposed for review before implementation begins. See Section 8 for open
> decisions to confirm or adjust.

## 1. Role in the System

`hls-server` is the read-path delivery service for real-time and historical audio streams (`PRD.md`
§5.3, `ARCHITECTURE.md` §01, ADR-004, ADR-007).

What `hls-server` **does**:
- Queries the `hls_segment` index in PostgreSQL (written by `audio-disk-saver`) via SeaORM.
- Generates RFC 8216 compliant HLS media playlists (`live.m3u8` and `dvr.m3u8`) on the fly.
- Exposes a JSON segment timeline (`segments`) so the DVR UI can draw audio presence and gaps.
- Proxies fMP4 init segments (`init-<session_start>.mp4`) and media segments (`<start_ts>.m4s`)
  from RustFS/S3 (`real-time-streams` bucket) to the browser.

What `hls-server` **explicitly does not do**:
- Does **not** consume Kafka or touch WebM chunks.
- Does **not** transcode or remux audio (`audio-disk-saver` already writes fMP4/Opus per ADR-006).
- Does **not** perform authentication, user accounts, or device ownership checks (`PRD.md` §2, §8).
- Does **not** support Safari / Apple native HLS (`ARCHITECTURE.md` §05; Opus in fMP4 targets
  MSE-capable browsers via `hls.js`).

```mermaid
flowchart LR
    FE["Frontend (hls.js / React)<br/>via Nginx"] -->|"GET live.m3u8 / dvr.m3u8 / segments"| HLS["hls-server<br/>(Axum, stateless)"]
    FE -->|"GET init-*.mp4 / *.m4s"| HLS
    HLS -->|"SeaORM read-only query"| PG[("Postgres<br/>hls_segment")]
    HLS -->|"GetObject stream"| S3[("RustFS (S3)<br/>real-time-streams")]
    ADS["audio-disk-saver"] -->|"upsert index"| PG
    ADS -->|"put fMP4 objects"| S3
```

## 2. Why This Design

- **Why a separate microservice from `core-backend` (ADR-004):** Playback is read-heavy and
  bandwidth-bound (~10 segment fetches + playlist refreshes per minute per listener), whereas
  `core-backend` handles relational metadata, uploads, and CPU-bound batch analysis. Splitting them
  lets `hls-server` scale horizontally on listener spikes without competing for batch CPU.
- **Why read `hls_segment` in Postgres instead of computing keys or listing S3 (ADR-007):**
  - Pure timestamp arithmetic breaks whenever a streamer disconnects (404s on gaps) or starts
    mid-window (segments shorter than 6 s with real `duration_ms`).
  - Listing S3 (`ListObjectsV2`) on every live playlist reload adds latency and cost that grow with
    retention, and still cannot supply exact `duration_ms`, `discontinuity`, or stable `media_seq`.
  - Reading `(stream_id, media_seq)` from Postgres gives exact ordering, durations, init-segment
    transitions, and discontinuity counters in a single indexed query.
- **Why proxy S3 bytes instead of returning presigned S3 redirects (ADR-007 §5 & Open Questions):**
  - In `docker-compose.yml`, `rustfs` is isolated on the internal `s3-net` network (`rustfs:9000` is
    not exposed to the host or browser).
  - Proxying through `hls-server` keeps S3 credentials and internal hostnames private, avoids CORS
    configuration across origins, and lets `hls-server` set HTTP `Cache-Control` headers cleanly.
- **Why sliding `live.m3u8` + bounded `VOD` `dvr.m3u8` instead of `EXT-X-PLAYLIST-TYPE:EVENT`:**
  - RFC 8216 §6.2.1 forbids removing segments from an `EVENT` playlist, so a multi-day stream would
    grow the playlist without bound.
  - Separating `live.m3u8` (sliding tail window, no `EXT-X-ENDLIST`) from `dvr.m3u8` (bounded
    `[from, to]` window with `EXT-X-PLAYLIST-TYPE:VOD` and `EXT-X-ENDLIST`) keeps live reloads
    tiny while giving the DVR UI deterministic seekable ranges.
- **Why relative media URIs inside `.m3u8`:**
  - Emitting paths relative to `/streams/{stream_id}/` (rather than root-relative `/...` or
    absolute URLs) ensures playlists work seamlessly even when Nginx reverse-proxies `hls-server`
    under a subpath prefix (such as `/hls/`).

## 3. How It Works

### 3.1 Shared Index Contract (`hls_segment`)

`hls-server` reads the `hls_segment` table defined in `core-backend/migrations/001_init.sql` and
populated by `audio-disk-saver`:

| Column | Type | Meaning |
|---|---|---|
| `stream_id` | `UUID` | Stream (device) identifier. Part of PK `(stream_id, start_ts)`. |
| `start_ts` | `BIGINT` | Unix seconds of the segment's first chunk. Part of PK. |
| `duration_ms` | `INTEGER` | Real Opus audio duration in milliseconds (at most 6000 ms). |
| `media_seq` | `BIGINT` | Per-stream monotonic sequence number (+1 per segment). |
| `discontinuity` | `BOOLEAN` | `true` on the first segment of a session or after a gap. |
| `discontinuity_seq` | `BIGINT` | Cumulative discontinuity count up to and including this row. |
| `s3_key` | `TEXT` | Object key in `real-time-streams`: `stream-<UUID>/<start_ts>.m4s`. |
| `init_key` | `TEXT` | Init object key: `stream-<UUID>/init-<session_start>.mp4`. |

Queries filter by `stream_id` and order by `media_seq` using the existing
`idx_hls_segment_media_seq (stream_id, media_seq)` index. All queries use SeaORM (no raw SQL).

### 3.2 Playlist Generation Rules (RFC 8216)

Both `live.m3u8` and `dvr.m3u8` share the same core tag generator:

1. **Header tags:**
   - `#EXTM3U`
   - `#EXT-X-VERSION:7` (fMP4 + `EXT-X-MAP` requires v6+; ADR-007 specifies v7).
   - `#EXT-X-TARGETDURATION:6` (upper bound in whole seconds; segments may be shorter).
   - `#EXT-X-MEDIA-SEQUENCE:<first.media_seq>`
   - `#EXT-X-DISCONTINUITY-SEQUENCE:<first.discontinuity_seq>`
   - For `dvr.m3u8` only: `#EXT-X-PLAYLIST-TYPE:VOD`
2. **Per-segment tags (in ascending `media_seq` order):**
   - `#EXT-X-DISCONTINUITY` when `seg.discontinuity == true`, **except on the very first segment**
     in the playlist (RFC 8216 §6.2.1: a segment's discontinuity number equals
     `EXT-X-DISCONTINUITY-SEQUENCE` plus preceding `EXT-X-DISCONTINUITY` tags; skipping it on index
     0 keeps `first.discontinuity_seq` exact).
   - `#EXT-X-MAP:URI="<relative_init_uri>"` on the first segment, and again whenever `seg.init_key`
     differs from the previous segment's `init_key` (RFC 8216 §3.3 & §4.3.2.5).
   - `#EXT-X-PROGRAM-DATE-TIME:<ISO-8601 UTC ms>` derived from `seg.start_ts` (e.g.,
     `2026-11-25T10:00:00.000Z`). Applied to every segment so `hls.js` can seek accurately by date.
   - `#EXTINF:<duration_sec>,` formatted with 3 decimal places (`duration_ms / 1000.0`, e.g.,
     `6.000` or `2.000`).
   - `<relative_segment_uri>` (e.g., `1764064800.m4s`).
3. **Footer tag:**
   - `live.m3u8`: omitted so `hls.js` continues polling.
   - `dvr.m3u8`: `#EXT-X-ENDLIST`.

### 3.3 Live Window Selection

- Queries the last `LIVE_WINDOW_SEGMENTS` rows for `stream_id` ordered by `media_seq DESC`, then
  reverses them to ascending order.
- Per RFC 8216 §6.2.2, a live sliding playlist should cover at least 3 target durations (18 s). The
  proposed default is `LIVE_WINDOW_SEGMENTS = 10` (up to ~60 s of rolling live audio, configurable,
  enforced minimum `>= 3` when configured).
- If a stream stalls, `hls-server` keeps returning the last available window without
  `EXT-X-ENDLIST` so `hls.js` stays ready to resume when the streamer reconnects.

### 3.4 DVR Range Selection & Seek Flow

```mermaid
sequenceDiagram
    participant UI as Frontend (hls.js)
    participant HLS as hls-server
    participant PG as Postgres (hls_segment)
    participant S3 as RustFS (S3)

    UI->>HLS: GET /streams/{id}/segments?from=T1&to=T2
    HLS->>PG: SELECT ordered by media_seq
    HLS-->>UI: 200 JSON [{start_ts, duration_ms, discontinuity}, ...]

    Note over UI: User places DVR cursor at date T
    UI->>HLS: GET /streams/{id}/dvr.m3u8?from=T1&to=T2
    HLS->>PG: SELECT overlapping [T1, T2)
    HLS-->>UI: 200 application/vnd.apple.mpegurl (VOD + ENDLIST)

    UI->>HLS: GET /streams/{id}/init-1764064200.mp4
    HLS->>S3: GetObject(stream-{id}/init-1764064200.mp4)
    S3-->>HLS: stream bytes
    HLS-->>UI: 200 video/mp4 (immutable cache)

    UI->>HLS: GET /streams/{id}/1764064800.m4s
    HLS->>S3: GetObject(stream-{id}/1764064800.m4s)
    S3-->>HLS: stream bytes
    HLS-->>UI: 200 video/iso.segment (immutable cache)
```

- Overlap predicate for `[from, to)` (unix seconds):
  - `start_ts < to` AND `(start_ts * 1000 + duration_ms) > from * 1000` (computed using integer
    bounds in SeaORM: `start_ts < to` and `(start_ts + 6) > from` as an indexed pre-filter, then
    exact millisecond overlap check in Rust on the returned rows so short segments ending before
    `from` are excluded cleanly without raw SQL).
- Validation: `from < to` and `(to - from) <= MAX_DVR_RANGE_SECONDS` (default `86400`, i.e., 24 h).

## 4. Core Endpoints & Protocol

All REST endpoints are documented with `utoipa` and exposed via Swagger UI at `/swagger-ui` and
`/api-doc/openapi.json` (per `CODYNG_STYLE.md` §08).

| Method | Path | Purpose | Status Codes |
|---|---|---|---|
| `GET` | `/health/check` | Liveness/readiness probe | `200` (`"ok"`) |
| `GET` | `/streams/{stream_id}/live.m3u8` | Live sliding HLS playlist | `200`, `400`, `404`, `500` |
| `GET` | `/streams/{stream_id}/dvr.m3u8?from=&to=` | Bounded historical VOD playlist | `200`, `400`, `404`, `500` |
| `GET` | `/streams/{stream_id}/segments?from=&to=` | DVR timeline JSON for UI histogram | `200`, `400`, `500` |
| `GET` | `/streams/{stream_id}/{object_name}` | Stream `.m4s` or `init-*.mp4` from S3 | `200`, `400`, `404`, `500` |

### 4.1 `GET /streams/{stream_id}/live.m3u8`

- **Path param:** `stream_id` (UUID).
- **Response (`200 OK`):**
  - `Content-Type: application/vnd.apple.mpegurl; charset=utf-8`
  - `Cache-Control: no-store`
  - Example body:
    ```m3u8
    #EXTM3U
    #EXT-X-VERSION:7
    #EXT-X-TARGETDURATION:6
    #EXT-X-MEDIA-SEQUENCE:812
    #EXT-X-DISCONTINUITY-SEQUENCE:3
    #EXT-X-MAP:URI="init-1764064200.mp4"
    #EXT-X-PROGRAM-DATE-TIME:2026-11-25T10:00:00.000Z
    #EXTINF:6.000,
    1764064800.m4s
    #EXT-X-PROGRAM-DATE-TIME:2026-11-25T10:00:06.000Z
    #EXTINF:6.000,
    1764064806.m4s
    #EXT-X-PROGRAM-DATE-TIME:2026-11-25T10:00:12.000Z
    #EXTINF:2.000,
    1764064812.m4s
    #EXT-X-DISCONTINUITY
    #EXT-X-MAP:URI="init-1764064816.mp4"
    #EXT-X-PROGRAM-DATE-TIME:2026-11-25T10:00:16.000Z
    #EXTINF:2.000,
    1764064816.m4s
    ```
- **Errors:** `404` if no segments exist for `stream_id`; `400` if `stream_id` is not a valid UUID.

### 4.2 `GET /streams/{stream_id}/dvr.m3u8?from=<unix>&to=<unix>`

- **Path param:** `stream_id` (UUID).
- **Query params:** `from` (`i64`, unix seconds, inclusive), `to` (`i64`, unix seconds, exclusive).
- **Response (`200 OK`):**
  - `Content-Type: application/vnd.apple.mpegurl; charset=utf-8`
  - `Cache-Control: public, max-age=60` (historical range is immutable once closed; short TTL avoids
    stale responses if `to` was near the live edge).
  - Body contains `#EXT-X-PLAYLIST-TYPE:VOD` and `#EXT-X-ENDLIST`.
- **Errors:**
  - `400` if `from >= to` or `(to - from) > MAX_DVR_RANGE_SECONDS`.
  - `404` if no segments overlap `[from, to)` for `stream_id`.

### 4.3 `GET /streams/{stream_id}/segments?from=<unix>&to=<unix>`

- **Path param:** `stream_id` (UUID).
- **Query params:** `from` (`i64`, unix seconds), `to` (`i64`, unix seconds).
- **Response (`200 OK`):**
  - `Content-Type: application/json`
  - JSON array ordered by `media_seq` (empty `[]` if no audio exists in `[from, to)`):
    ```json
    [
      {
        "start_ts": 1764064800,
        "duration_ms": 6000,
        "discontinuity": false
      },
      {
        "start_ts": 1764064812,
        "duration_ms": 2000,
        "discontinuity": true
      }
    ]
    ```
- **Errors:** `400` if `from >= to` or `(to - from) > MAX_DVR_RANGE_SECONDS`.

### 4.4 `GET /streams/{stream_id}/{object_name}`

- **Path params:** `stream_id` (UUID), `object_name` (validated filename: either `<digits>.m4s` or
  `init-<digits>.mp4`). Rejecting arbitrary paths prevents directory/key traversal.
- **Mapping to S3:** Maps directly to S3 key `stream-{stream_id}/{object_name}` in bucket
  `S3_BUCKET` (`real-time-streams`), matching `audio-disk-saver`'s exact layout (ADR-006 §6).
- **Streaming & Headers (`200 OK`):**
  - Streams S3 `GetObject` body directly via `axum::body::Body::from_stream(...)` (no full-object
    buffering in memory).
  - `Content-Type`: `video/mp4` for `init-*.mp4`, `video/iso.segment` for `*.m4s`.
  - `Content-Length`: forwarded from S3 `GetObject` metadata when present.
  - `Cache-Control: public, max-age=31536000, immutable` (keys are content/timestamp-addressed per
    ADR-006).
- **Errors:** `400` if `stream_id` or `object_name` fails format validation; `404` if S3 returns
  `NoSuchKey`.

### 4.5 Error Payload Shape

Consistent JSON error body (`ErrResponse` with `utoipa::ToSchema`) for `4xx`/`5xx` JSON/API
errors:

```json
{
  "error": "no segments found for stream"
}
```

## 5. Service Layout & Tech Stack

Follows `ARCHITECTURE.md` §03 and `CODYNG_STYLE.md`:

```text
hls-server/
├── Cargo.toml
├── Dockerfile
├── README.md
└── src/
    ├── main.rs              # Tracing, env config, DB & S3 clients, Swagger UI, graceful shutdown
    ├── endpoints.rs         # OpenAPI ApiDoc registration
    ├── models/
    │   ├── mod.rs
    │   └── hls_segment.rs   # SeaORM entity matching core-backend/migrations/001_init.sql
    ├── routes/
    │   ├── mod.rs           # Axum router wiring (/health/check, /streams/...)
    │   ├── health.rs        # GET /health/check
    │   └── streams.rs       # live.m3u8, dvr.m3u8, segments JSON, S3 segment/init proxy
    └── utils/
        ├── mod.rs
        ├── db_utils.rs      # SeaORM queries against hls_segment
        ├── playlist.rs      # Pure RFC 8216 M3U8 builder + unit tests
        └── s3_utils.rs      # aws-sdk-s3 GetObject streaming wrapper
```

Core crates (versions to be matched with `audio-disk-saver` / `core-backend` and verified on
crates.io before adding): `axum`, `tokio`, `sea-orm`, `aws-sdk-s3`, `chrono` (or `time` for
ISO-8601 UTC formatting), `serde`, `utoipa`, `utoipa-swagger-ui`, `tracing`, `tracing-subscriber`,
`uuid`, `bytes`, `futures-util` / `tokio-util`.

## 6. Configuration (Environment Variables)

| Variable | Required | Default | Description |
|---|---|---|---|
| `LISTEN_ADDR` | No | `0.0.0.0:8082` | HTTP bind address |
| `DATABASE_URL` | Yes | - | Postgres connection string |
| `S3_ENDPOINT` | No | `http://localhost:9000` | RustFS / S3 endpoint URL |
| `S3_BUCKET` | No | `real-time-streams` | S3 bucket containing segments |
| `S3_ACCESS_KEY` | Yes | - | S3 access key |
| `S3_SECRET_KEY` | Yes | - | S3 secret key |
| `S3_REGION` | No | `us-east-1` | S3 region |
| `LIVE_WINDOW_SEGMENTS` | No | `10` | Max segments in `live.m3u8` (min 3) |
| `MAX_DVR_RANGE_SECONDS` | No | `86400` | Max `[from, to)` span for DVR/segments |
| `RUST_LOG` | No | `hls_server=info` | Tracing filter directive |

## 7. Docker Compose & CORS Notes

- `hls-server` joins `db-net` and `s3-net` (no `kafka-net` needed) and depends on healthy
  `postgres` and `rustfs`.
- Default port `8082` avoids colliding with `core-backend` (`8080`) and `audio-disk-saver`
  (`8081`).
- CORS (`tower-http` permissive/configured CORS) can be enabled if the React frontend calls
  `hls-server` directly in local dev before Nginx routing is wired.

## 8. Open Decisions for Confirmation

Please confirm or adjust these choices before implementation starts:

1. **Relative segment URIs (`1764064800.m4s` vs `stream-<id>/1764064800.m4s`):**
   ADR-007's snippet shows `stream-abc/1764064800.m4s` inside a playlist served at
   `/streams/{stream_id}/live.m3u8`, which in standard relative URL resolution would resolve to
   `/streams/{stream_id}/stream-abc/1764064800.m4s` (duplicating `stream_id`). This blueprint
   proposes cleaner relative URIs (`init-<ts>.mp4` and `<ts>.m4s`) served at
   `GET /streams/{stream_id}/{object_name}` and mapped to `stream-{stream_id}/{object_name}` in
   S3. Do you agree, or do you prefer `/objects/stream-{id}/...`?
2. **Live window size (`LIVE_WINDOW_SEGMENTS`):**
   Proposed default is `10` segments (~60 s, safely above RFC 8216's 3-segment minimum). Agree, or
   prefer a smaller/larger window?
3. **DVR end behavior (`VOD` + `EXT-X-ENDLIST`):**
   Proposed behavior follows ADR-007 §3: `dvr.m3u8` is a bounded `VOD` playlist with
   `EXT-X-ENDLIST` (`from` and `to` required), and the UI switches to `live.m3u8` when returning to
   live. Agree, or should `to` be optional to allow playing straight into the live edge?
4. **Empty stream / empty range status code:**
   Proposed: `live.m3u8` and `dvr.m3u8` return `404` when 0 segments match (since RFC 8216 playlists
   without segments fail in `hls.js`), while `GET /streams/{id}/segments` returns `200 []` so the
   DVR timeline renders cleanly for empty ranges. Agree?
5. **Maximum DVR span & CORS / Docker Compose:**
   Proposed `MAX_DVR_RANGE_SECONDS = 86400` (24 h), port `8082`, and `tower-http` CORS middleware +
   adding `hls-server` to `docker-compose.yml` during implementation. Agree?
