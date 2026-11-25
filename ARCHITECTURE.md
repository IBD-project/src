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
- **audio disk saver**: is stateful, might need external redis/apache storm, contantly reads Kafka queue and assure persistant disk storage,
    grouping Kafka audio packets into S3 chunks of 6 seconds
- **core-backend**: REST API for metadata axum, sea-orm
- **hls-server**: server S3 chunks over HLS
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
3. **audio disk saver** consumes Kafka MQ and group packets by streamer, forming 6 seconds chunks stored on S3
4. user interacts with frontend to request a chunk from an audio stream
5. **hls server** handles user requests by responding with S3 chunk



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
  data (`5 seconds * N devices`) in RAM or an intermediate store (e.g., Redis)
  until the minute completes. If the container crashes or restarts at second 5,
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

Redis HashMap named `tumbling-windows`
- Key: `stream-<UUID>`
- Value:
```json
[
  {
    "start_timestamp": unix_value
    "audio_data": Vec<u8>
  }
]
```


### Assumming a continous flow (no packets lost / delayed)

Each stream has its own window.
It works by appending audio packet in hashmap value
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
bucket `real-time-streams`: `stream-<UUID>/<start_UNIX_timestamp>.webm`

### How to handle continous timestamps in flows

Let's say streamer engages to send 500ms packages every 500ms.
Are there any guarantees that ADC sampler will mark `t1 == t0 + 500ms`?
Or should a 10-20% error be accepted?


### What happens with tumnling window when a packet is really missed

Appending a packet to a window that is clearly missing some data is clearly not a sollution.
Since S3 will store from `t0`.

I see 2 sollutions to this problem, both of them imply discarding tumbling window and starting a fresh one
1. dump eveything from window in S3 storage (6-seconds segment storage will not be respected, but data will kept)
2. don't save remaining segments from window

### how hls-server should seek data

should there any be constrains regarding how `audio-disk-saver` samples data from Kafka message queue
(e.g. when being converted to RFC 3339, all start timestamps for chunks stored in S3 must have the number for seconds divisible by 6 and microseconds === 0,
this makes it easy and deterministic to search, but requires additional checks)?

should hls-server by provided by the user an UNIX timestamp and return the chunk that contains it?

> hls-server will expose a `GET /chunk?stream=<UUID>&start_timestamp=<unix timestamp>` endpoint (or something similar)

### frontend real time streaming

How should client interact with previous endpoint?
Are there any restriction regarding unix timestamp (e.g. hls-server to accept only exact seconds divisible by 6)?
How should frontend client keep up with the track? Make a request every 6 seconds (or a few seconds in advance)? should it sleep or active poll?



## Out of scope
- K8
