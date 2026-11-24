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

## Out of scope
- K8
