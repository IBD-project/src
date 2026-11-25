# Architecture

Don't take this file for granted. Is under development.

> High-level overview of the project structure, tech stack, and how everything connects.

scalable architecture based on microservices.

## 01 System Overview

A visual overview of how the application works and the main services involved.

- **database**: postgres
- **S3 storage**: rustfs
- **audio gateway**: REST API, exposes WS endpoint for streamers to connect, stateless,
  pushes each chunk it receives directly in Kafka queue
- **audio disk saver**: stateful, constantly reads the Kafka queue and ensures persistent storage.
  Groups 1-second Opus/WebM packets into 6-second windows, remuxes each window to one fMP4 HLS segment in S3 and
  records it in the Postgres segment index. State is in memory, the Kafka log is the recovery store.
- **core-backend**: REST API for metadata axum, sea-orm
- **hls-server**: serves S3 segments over HLS. Generates live and DVR playlists from the Postgres segment index
- **rustfs**: S3 storage
- **kafka**: message queue
- **audio classifier**: reads message queue to check against acoustic events. if it happens, it sends a notification on a separate topic



```mermaid
flowchart LR
    subgraph Input [External Streamers]
        S1[stream 1]
        S2[stream 2]
        S3[stream 3]
        SN[stream n]
    end

    AG[audio gateway]
    K[(kafka mq)]
    ADS[audio disk saver]
    S3B[(S3 chunks)]
    PG[(postgres)]
    HS[HLS server]
    HLS([HTTP / HLS])

    S1 --> AG
    S2 --> AG
    S3 --> AG
    SN --> AG

    AG -->|producer| K
    K -->|consumer| ADS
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
    s3_datasets[("S3<br/>buckets: only acoustic classification datasets")]

    nginx --> hls
    nginx --> core
    hls --> s3_streams
    core --> pg
    hls -->|segment index| pg
    core --> s3_datasets
```

## 02 Tech Stack
Tools and technologies used in the project:

- **Frontend**: React, nginx, TanStack 
- Other services: rust (python must be justified exception as it lacks compiler feedback loop)
- REST APIs: axum, sea-orm
- DO NOT hardcode SQL queries, always use ORM queries
- deploy: `docker compose`
- Design: basic HTML+CSS+JS in `./ui-design/`


## 03 Data Flow
How data moves through the application:
1. Streamer sends audio packet over WS
2. **audio gateway** ingests it into Kafka MQ
3. **audio disk saver** consumes Kafka MQ and groups packets by stream into aligned 6-second windows. Each window
   is remuxed (no re-encode) to one fMP4 segment in S3, then indexed in Postgres table `hls_segment`
4. user interacts with frontend (`hls.js`) to play the live edge or place the DVR cursor at a date
5. **hls server** builds `live.m3u8` / `dvr.m3u8` from the index and serves segment bytes from S3



## S3 buckets
- real-time-streams
- each dataset must have its own bucket, e.g.
  - acustic-classification-dataset-1
  - acustic-classification-dataset-2
  - ....
  - acustic-classification-dataset-n

## Audio disk saver

> Stream Aggregation Problem: Tumbling Window over streamed Chunks

### Problem Statement

During development, a data aggregation problem emerged that resembles MapReduce
but does not fully fit its classic batch model:

- **Input:** `N` devices continuously stream data split into 1-second chunks.
- **Pipeline:** Chunks arrive in a message queue and must be grouped into
  6-seconds chunks before being persisted to Amazon S3 to reconstruct each
  device's original livestream.
- **Core Question:** Is writing a custom microservice to perform this grouping
  a trivial task?

### Underlying Pattern

This pattern is known as **Stream Windowing** -- specifically, a **Tumbling
Window** aggregation (fixed-size, non-overlapping time windows). Rather than
classic MapReduce, this is a **Stateful Stream Processing** operation.

### Why a Custom Microservice Is Not Trivial

Building this microservice from scratch is a classic distributed systems trap.
While it initially looks like buffering six 1-second chunks, concatenating
them, and uploading the result to S3, a custom implementation must handle
several complex challenges:

- **Out-of-Order Delivery:** Networks and message queues do not guarantee strict
  ordering. A chunk from second 40 may arrive before the chunk from second 30,
  requiring custom buffer reordering logic.
- **Late Arrivals and Missing Data:** If a device drops its connection and a
  10-second chunk is missing, you must decide how long to keep the window open.
  Waiting indefinitely exhausts memory; closing the window early and writing a
  50-second file to S3 raises the problem of handling that missing chunk if it
  arrives 3 minutes later.
- **Fault Tolerance and State Management:** The microservice must hold in-flight
  data (`5 seconds * N devices`) in RAM until the window completes. If the container crashes or restarts at second 5,
  all partial work across active streams is lost.

### Recommended Approach

Writing this logic manually leads to weeks of complex infrastructure engineering
that distracts from core research goals.

The standard approach in both industry and academia is to use a dedicated stream
processing framework that solves these issues by design.
Tools such as **Apache Flink**, **Kafka Streams**, or **Apache Spark** provide native
`TumblingWindow(1 minute)` aggregations with built-in handling for ordering,
late arrivals, and fault tolerance.


## How should audio-disk-saver keep state

Decided: open windows live in process memory, one per stream. After a crash the disk saver rebuilds them by
replaying Kafka from the committed offset.


### Assumming a continous flow (no packets lost / delayed)

Each stream has its own window.
It works by appending each audio packet to the stream's window
e.g.

- step 1: window is empty, 1 packet arrives
window becomes:
```json
[
  {
    "start_timestamp": t0,
    "audio_data": [...]
  }
]
```

- step 2: window has 1 element, 1 packet arrives
window becomes
```json
[
  {
    "start_timestamp": t0,
    "audio_data": [...]
  },
  {
    "start_timestamp": t1,
    "audio_data": [...]
  }
]
```

- step 3: window has 2 elements, 1 packet arrives
window becomes
```json
[
  {
    "start_timestamp": t0,
    "audio_data": [...]
  },
  {
    "start_timestamp": t1,
    "audio_data": [...]
  },
  {
    "start_timestamp": t2,
    "audio_data": [...]
  }
]
```

- final step 4: window has 5 elements, 1 packet arrives
audio-disk-saver concatenates all data from tumbling window, then appends current packet
places the result in S3 storage on
bucket `real-time-streams`: `stream-<UUID>/<start_UNIX_timestamp>.m4s`

> Update: HLS does not allow WebM segments, so the
> window is remuxed to fMP4 (`.m4s`), plus one `stream-<UUID>/init-<session_start>.mp4` per session.

### How to handle continous timestamps in flows

Let's say streamer engages to send 500ms packages every 500ms.
Are there any guarantees that ADC sampler will mark `t1 == t0 + 500ms`?
Or should a 10-20% error be accepted?

> Answer: no wall-clock guarantee. Today the simulator
> stamps `Utc::now()` at each send tick, in whole seconds. Proposed: the streamer sends a per-connection `seq`, and
> `start_timestamp = session_start + seq` (whole seconds). Tick jitter then does not matter. Drift between the
> streamer's audio clock and real time over a long session is accepted and not measured. A reconnect resets it.


### What happens with tumnling window when a packet is really missed

Appending a packet to a window that is clearly missing some data is clearly not a sollution.
Since S3 will store from `t0`.

I see 2 sollutions to this problem, both of them imply discarding tumbling window and starting a fresh one
1. dump eveything from window in S3 storage (6-seconds segment storage will not be respected, but data will kept)
2. don't save remaining segments from window

> Decided: option 1. The partial window becomes a
> segment shorter than 6 s, and the next segment carries `EXT-X-DISCONTINUITY`. Triggers: a `seq` gap, a new
> session (`seq = 0`), or an idle timeout (value not decided).

### how hls-server should seek data

should there any be constrains regarding how `audio-disk-saver` samples data from Kafka message queue
(e.g. when being converted to RFC 3339, all start timestamps for chunks stored in S3 must have the number for seconds divisible by 6 and microseconds === 0,
this makes it easy and deterministic to search, but requires additional checks)?

should hls-server by provided by the user an UNIX timestamp and return the chunk that contains it?

> hls-server will expose a `GET /chunk?stream=<UUID>&start_timestamp=<unix timestamp>` endpoint (or something similar)

> Decided: windows are aligned,
> `window_start = floor(start_timestamp / 6) * 6`. The client does not request chunks by timestamp. The hls-server
> serves playlists built from the Postgres `hls_segment` index:
> - `GET /streams/{stream_id}/live.m3u8`: sliding live playlist
> - `GET /streams/{stream_id}/dvr.m3u8?from=<unix>&to=<unix>`: finished VOD playlist for a past range
> - `GET /streams/{stream_id}/segments?from=<unix>&to=<unix>`: JSON timeline (where audio and gaps are)
>
> An index is needed: segments after a gap are shorter than 6 s, and HLS media sequence numbers must be consecutive
> (RFC 8216 section 3).

### frontend real time streaming

How should client interact with previous endpoint?
Are there any restriction regarding unix timestamp (e.g. hls-server to accept only exact seconds divisible by 6)?
How should frontend client keep up with the track? Make a request every 6 seconds (or a few seconds in advance)? should it sleep or active poll?

> Answer: `hls.js` handles this. It reloads `live.m3u8` and fetches new segments by itself, so no custom polling
> code is needed. The client sends any date. The hls-server finds the segment that contains it, and `hls.js` seeks
> using `EXT-X-PROGRAM-DATE-TIME`. This seek is not tested yet. Live latency is about 18 s or more, because a
> standards-following player starts about three 6 s segments behind the live edge.
> Still open: whether DVR playback continues into live, and what the DVR bar-chart histogram shows.



##  Project Structure
A simplified view of the folder structure:

```txt
/
├── scripts/
├── <svc-1>/
├── <svc-2>/
├── docs/            # Project documentation (.md)
├── .env             # Environment variables
└── README.md        # Project overview
```

Rust service project structure

```txt
├── Cargo.lock
├── Cargo.toml
├── Dockerfile
├── docs                      # REST API documentation (swagger, markdown)
├── scripts -> ../scripts     # Script to conver swagger json to markdown
├── src
├── endpoints.rs
├── main.rs
  ├── models                  # Sea ORM structs
  │   ├── <struct-1>.rs
  │   ├── mod.rs
  │   └── <struct-2>.rs
  ├── routes                  # CRUD operation on same resource must be grouped into a module (e.g. GET /users, GET /users/{id}, POST /users. DELETE /users/{id}, PATCH /users/{id} -> will go in users.rs. if business logic makes this file to be long, split it in a folder by methods)
  │   └── mod.rs
  │   └── <group>.rs
  └── utils                   # Reusable function calls to external services or any reusable logic
      ├── mod.rs
      └── vault_utils.rs
      └── db_utils.rs
```

## Out of scope
- K8
