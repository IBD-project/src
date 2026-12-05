# Architecture

> High-level overview of the project structure, tech stack, and how everything connects.

Scalable microservices architecture for real-time audio ingestion, acoustic event classification,
and HLS DVR playback.

## 01 System Overview

Main services and storage components:

- **Frontend**: React SPA (`hls.js`, TanStack) served by Nginx.
- **Audio Gateway**: Stateless REST and WebSocket API; receives streamer audio chunks and pushes
  them to Kafka.
- **Kafka**: Log-based message broker; partitions raw chunks by `stream_id` for stateful
  consumers.
- **Audio Disk Saver**: Stateful Rust consumer; groups 1-second Opus/WebM packets into aligned
  6-second windows, remuxes each window to an fMP4 segment in S3, and indexes it in Postgres.
  Rebuilds in-memory windows from Kafka offsets on crash.
- **Audio Classifier**: Stateful consumer; reads Kafka chunks to detect acoustic events and
  publishes notifications on a separate topic.
- **HLS Server**: Serves S3 segments over HTTP/HLS; builds live and DVR playlists from the
  Postgres `hls_segment` index.
- **Core Backend**: Axum + SeaORM REST API for metadata, batch audio analysis, and custom
  reference sounds.
- **Postgres**: Relational database storing application metadata and the `hls_segment` index.
- **RustFS (S3)**: Object storage with bucket `real-time-streams` for stream segments and
  per-dataset buckets (`acustic-classification-dataset-1` through
  `acustic-classification-dataset-n`).

```mermaid
flowchart LR
    subgraph Input [External Streamers]
        S1[stream 1]
        S2[stream 2]
        SN[stream n]
    end

    AG[audio gateway]
    K[(kafka mq)]
    ADS[audio disk saver]
    AC[audio classifier]
    S3B[(S3 real-time-streams)]
    PG[(postgres)]
    HS[HLS server]
    HLS([HTTP / HLS])

    S1 --> AG
    S2 --> AG
    SN --> AG

    AG -->|producer| K
    K -->|consumer| ADS
    K -->|consumer| AC
    ADS --> S3B
    ADS -->|segment index| PG

    S3B --> HS
    PG --> HS
    HS --> HLS
```

```mermaid
flowchart TD
    subgraph Frontend ["Frontend (React)"]
        nginx["Nginx"]
    end

    hls["hls-server"]
    core["core-backend"]
    pg[("Postgres")]
    s3_streams[("S3<br/>bucket: real-time-streams")]
    s3_datasets[("S3<br/>buckets: acoustic classification datasets")]

    nginx --> hls
    nginx --> core
    hls --> s3_streams
    core --> pg
    hls -->|segment index| pg
    core --> s3_datasets
```

## 02 Tech Stack

- **Frontend**: React, TanStack, `hls.js`, Nginx
- **Services**: Rust (Python only as a justified exception; lacks compiler feedback loop)
- **REST APIs**: Axum, SeaORM (no hardcoded SQL queries; always use ORM queries)
- **Message Queue**: Apache Kafka
- **Database**: PostgreSQL
- **Object Storage**: RustFS (S3-compatible)
- **Deployment**: Docker Compose
- **UI Prototyping**: HTML, CSS, and JS in `ui-design/`

## 03 Project Structure

Repository layout:

```text
/
├── docs/                    # Architecture decisions (ADRs) and concept notes
├── experiments/             # Standalone PoCs and benchmarks
├── simulate-real-streamers/ # Streamer simulator, frontend, and test suite
├── skills/                  # Agent skills and conventions
├── ui-design/               # Static HTML/CSS/JS UI prototypes
├── ARCHITECTURE.md          # System blueprint
├── PRD.md                   # Product requirements
└── README.md                # Project overview
```

Standard Rust service layout:

```text
<service>/
├── Cargo.lock
├── Cargo.toml
├── Dockerfile
├── docs/                    # REST API documentation (Swagger, Markdown)
├── scripts -> ../scripts    # Script to convert Swagger JSON to Markdown
└── src/
    ├── main.rs
    ├── endpoints.rs
    ├── models/              # SeaORM structs
    │   ├── mod.rs
    │   └── <model>.rs
    ├── routes/              # CRUD operations grouped by resource (split into folder if large)
    │   ├── mod.rs
    │   └── <group>.rs
    └── utils/               # External service clients and shared helpers
        ├── mod.rs
        ├── db_utils.rs
        └── vault_utils.rs
```

## 04 Data Flow

1. Streamer sends 1-second Opus/WebM audio packets over WebSocket.
2. `audio-gateway` ingests each packet into Kafka, keyed by `stream_id`.
3. `audio-disk-saver` consumes Kafka and groups packets per stream into aligned 6-second windows,
   remuxes each closed window to fMP4 (`.m4s` plus per-session `init-<session_start>.mp4`) in S3,
   and upserts `hls_segment` in Postgres before committing the Kafka offset.
4. `audio-classifier` consumes the same Kafka topic independently and emits acoustic-event
   notifications on a separate topic.
5. User interacts with the frontend (`hls.js`) to play the live edge or seek the DVR cursor to a
   past timestamp.
6. `hls-server` builds `live.m3u8`, `dvr.m3u8`, and `segments` JSON from Postgres `hls_segment`
   and streams segment bytes from S3.

### Audio Disk Saver State & Stream Indexing

```mermaid
flowchart TD
    K[("Kafka Topic<br/>key = stream_id")] -->|"read from committed offset"| W["In-Memory Open Window<br/>one per stream"]
    PG_R[("Postgres: hls_segment")] -->|"on restart: load last media_seq"| W

    W -->|"close: 6th chunk, seq gap,<br/>new session, or idle timeout"| R["Remux Opus packets<br/>WebM to fMP4"]
    R -->|"1. upload init (if new session)<br/>and segment .m4s"| S3[("S3: real-time-streams")]
    S3 -->|"2. upsert (stream_id, start_ts)<br/>media_seq, discontinuity_seq"| PG_W[("Postgres: hls_segment")]
    PG_W -->|"3. commit Kafka offset<br/>up to oldest open window"| K

    PG_W -->|"read segment index"| HS["hls-server"]
    S3 -->|"stream bytes"| HS
```

Detailed specifications for windowing, packaging, gaps, and playlist generation live in the ADRs
and concept notes:

- [ADR-004: Separate livestream and metadata services](docs/decisions/adr-004-serve-audio-architecture.md)
- [ADR-005: Kafka for stateful consumers](docs/decisions/adr-005-message-queue-for-stateful-consumers.md)
- [ADR-006: HLS segment packaging and windowing](docs/decisions/adr-006-hls-segment-packaging.md)
- [ADR-007: Postgres segment index and playlists](docs/decisions/adr-007-segment-index-and-playlists.md)
- [HLS playlist and DVR concept note](docs/concepts/hls-playlist-and-dvr.md)

## 05 Scalability & Future Considerations

- [ ] Decide idle timeout value for closing partial windows on inactive streams
- [ ] Decide whether DVR playback continues into the live edge or ends with `EXT-X-ENDLIST`
- [ ] Define DVR bar-chart histogram contract and verify `hls.js` seek via `EXT-X-PROGRAM-DATE-TIME`
- [ ] Scale `audio-disk-saver` and `audio-classifier` horizontally via Kafka consumer-group
      partitions
- [ ] Scale `hls-server` independently from `core-backend` for listener spikes

### Out of Scope

- Kubernetes (K8s)
- Safari / Apple device HLS support
- User accounts, authorization, and device ownership
