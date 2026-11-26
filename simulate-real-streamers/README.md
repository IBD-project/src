# Sim Opus Audio Streamers

- [Sim Opus Audio Streamers](#sim-opus-audio-streamers)
  - [Overview](#overview)
  - [Requirements](#requirements)
    - [Backend (orchestrator)](#backend-orchestrator)
    - [Frontend](#frontend)
      - [Audio streamers table](#audio-streamers-table)
      - [Audio storage page](#audio-storage-page)
      - [Health check panel](#health-check-panel)
    - [Audio streamer](#audio-streamer)
  - [Acceptance criteria](#acceptance-criteria)
  - [Out of scope](#out-of-scope)
  - [Future improvements](#future-improvements)
  - [Solution documentation](#solution-documentation)
    - [Service interaction diagram](#service-interaction-diagram)
    - [Create audio config](#create-audio-config)
    - [Redis audio config](#redis-audio-config)
    - [Circular buffer](#circular-buffer)

## Overview

Design an admin dashboard for managing audio streamers simulated as docker containers.

The platform is scalable and based on a microservices architecture:

- backend (orchestrator): provides an API to interact with the Docker API
- frontend: admin dashboard for interacting with Stream Relay and the orchestrator
- redis: stores audio config metadata
- S3 storage: stores the actual audio files

The platform interacts with an external Stream Relay stack.

## Requirements

### Backend (orchestrator)

Simulated audio streamers are created as docker containers named after the rule
`<prefix>-<streamer UUID>`. The prefix is passed as an environment variable to the orchestrator
service.

Endpoints:

| Method | Path                            | Description                                                                   |
|--------|---------------------------------|-------------------------------------------------------------------------------|
| POST   | `/audio-streamers`              | Takes a JSON audio config and launches a simulated audio streamer             |
| DELETE | `/audio-streamers`              | Equivalent of `docker rm -f <prefix>-<streamer UUID>` across all streamers    |
| DELETE | `/audio-streamers/{id}`         | Equivalent of `docker rm -f <prefix>-<streamer UUID>`                         |
| GET    | `/audio-streamers/{id}/logs`    | Streams all container logs over SSE (no tail allowed)                         |
| GET    | `/audio-streamers/{id}/config`  | Retrieves the audio streamer audio config from redis (no Stream Relay dep.)   |

### Frontend

Features:

- overlay modal to register an audio streamer in Stream Relay
- table of audio streamers simulated as docker containers (no dependency on Stream Relay)
- upload to the internal audio file storage
- terminal drawer to display audio streamer logs

#### Audio streamers table

Cards displayed above the table (MUST):

- Registered Audio Streamers
- Running Containers
- Orchestrator Status ("online"/"offline")

Columns:

- audio streamer name & UUID
- status key & validity
- audio profile (DON'T depend on Stream Relay: display the audio config from the internal Redis)
- container status
- actions: "Logs", "Launch"/"Stop"

Filtering (done in the frontend, no backend queries):

- search bar to query the table by name and UUID
- filter by audio streamer status "active"/"pending"/"offline"/"revoked" (or all)

#### Audio storage page

- MUST let the operator select between a **paginated** "List" and "Grid" view
- each entry MUST display its duration in "HH:MM:SS" and its human-readable size using the decimal
  system (e.g. 10 MB, 250 KB)
- each entry MUST allow playing and downloading the audio file

#### Health check panel

Displays the health of the following services, including the ports they are hardcoded to run on:

- orchestrator
- external Stream Relay services: backend, enc keys API, audio gateway

### Audio streamer

- MUST use a single audio file and play it in a continuous audio loop, repeating it over and over
  again with no padding
- implements the communication protocol Stream Relay expects

## Acceptance criteria

- the dashboard syncs audio streamers from the Stream Relay stack
- polling the audio config of a running audio streamer DOESN'T depend on Stream Relay: even if
  the external services are down, the config MUST be fetched from redis memory
- the orchestrator MUST be independent of Stream Relay and launch/stop simulated audio streamers
  even if the external services are down
- port forwarding: use different ports than Stream Relay does
- analyze best practices for scalable file provisioning on audio streamer containers with audio
  config
  - the audio file running on the audio streamer MUST be retrievable at any time

## Out of scope

- JWT, auth, login page
- PKI for simulated audio streamers
- audio folders
- bulk actions on simulated audio streamers
- REST API orchestrator queries on audio streamer status / name identifiers

## Future improvements

- replace Redis with PostgreSQL

## Solution documentation

### Service interaction diagram

```mermaid
flowchart LR
    subgraph StreamRelay["Stream Relay"]
        AG["audio gateway"]
        DEK["enc keys"]
        BE["backend"]
    end

    STR1["streamer-uuid 1"]
    STR2["streamer-uuid 2"]
    STRN["streamer-uuid n"]

    S3["S3"]
    REDIS["Redis"]
    ORCH["orchestrator"]
    FE["frontend"]

    %% Streamer connections (to audio gateway & enc keys)
    STR1 --> AG
    STR1 --> DEK

    STR2 --> AG
    STR2 --> DEK

    STRN --> AG
    STRN --> DEK

    %% Orchestrator connections
    ORCH --> S3
    ORCH --> REDIS
    ORCH --> STR1
    ORCH --> STR2
    ORCH --> STRN

    %% Frontend connections
    FE --> ORCH
    FE --> BE
```

### Create audio config

```mermaid
flowchart LR
    %% Endpoints & Requests (unboxed)
    REQ1[/"POST /audio<br/>multipart/form-data: audio.wav"/]
    REQ2[/"POST /audio-streamers<br/>{ streamer_id: UUID, audio_config: {...} }"/]

    %% Main Services & Storage
    ORCH["orchestrator"]
    S3[("S3")]
    REDIS[("Redis")]
    STR["streamer-UUID"]

    %% Interactions with step indices on arrows
    REQ1 -- "(1)" --> ORCH
    ORCH -- "(2)" --> S3

    REQ2 -- "(3)" --> ORCH
    ORCH -- "(4) check/kill exists" --> S3
    ORCH -- "(5) audio-config" --> REDIS
    ORCH -- "(6) Docker API start" --> STR
```

### Redis audio config

HSET `audio-configs:streamers`:

- Field: audio streamer UUID
- Value (example):

  ```json
  {
    "sample_rate":48000,
    "num_channels":2,
    "chunk_seconds":60,
    "s3_audio_key":"bell.wav"
  }
  ```

- no TTL

### Circular buffer

```mermaid
flowchart TD
    classDef active fill:#2563eb,stroke:#1d4ed8,color:#ffffff,stroke-width:2px,min-width:48px,min-height:50px;
    classDef empty fill:#f1f5f9,stroke:#94a3b8,color:#94a3b8,stroke-width:1px,min-width:48px,min-height:50px;

    subgraph Params["Parameters"]
        P["file_len = 5 | chunk_len = 3<br/>end = (start + chunk_len - 1) % file_len"]
    end

    subgraph T0["t = 0 | start = 0, end = 2"]
        direction LR
        b0_0["idx 0<br/><b>1</b>"]:::active ~~~ b0_1["idx 1<br/><b>2</b>"]:::active ~~~ b0_2["idx 2<br/><b>3</b>"]:::active ~~~ b0_3["idx 3<br/>&nbsp;"]:::empty ~~~ b0_4["idx 4<br/>&nbsp;"]:::empty
    end

    subgraph T1["t = 1 | start = 3, end = 0"]
        direction LR
        b1_0["idx 0<br/><b>3</b>"]:::active ~~~ b1_1["idx 1<br/>&nbsp;"]:::empty ~~~ b1_2["idx 2<br/>&nbsp;"]:::empty ~~~ b1_3["idx 3<br/><b>1</b>"]:::active ~~~ b1_4["idx 4<br/><b>2</b>"]:::active
    end

    subgraph T2["t = 2 | start = 1, end = 3"]
        direction LR
        b2_0["idx 0<br/>&nbsp;"]:::empty ~~~ b2_1["idx 1<br/><b>1</b>"]:::active ~~~ b2_2["idx 2<br/><b>2</b>"]:::active ~~~ b2_3["idx 3<br/><b>3</b>"]:::active ~~~ b2_4["idx 4<br/>&nbsp;"]:::empty
    end

    subgraph T3["t = 3 | start = 4, end = 2"]
        direction LR
        b3_0["idx 0<br/><b>2</b>"]:::active ~~~ b3_1["idx 1<br/><b>3</b>"]:::active ~~~ b3_2["idx 2<br/>&nbsp;"]:::empty ~~~ b3_3["idx 3<br/>&nbsp;"]:::empty ~~~ b3_4["idx 4<br/><b>1</b>"]:::active
    end

    subgraph T4["t = 4 | start = 2, end = 4"]
        direction LR
        b4_0["idx 0<br/>&nbsp;"]:::empty ~~~ b4_1["idx 1<br/>&nbsp;"]:::empty ~~~ b4_2["idx 2<br/><b>1</b>"]:::active ~~~ b4_3["idx 3<br/><b>2</b>"]:::active ~~~ b4_4["idx 4<br/><b>3</b>"]:::active
    end

    subgraph T5["t = 5 | start = 0, end = 2"]
        direction LR
        b5_0["idx 0<br/><b>1</b>"]:::active ~~~ b5_1["idx 1<br/><b>2</b>"]:::active ~~~ b5_2["idx 2<br/><b>3</b>"]:::active ~~~ b5_3["idx 3<br/>&nbsp;"]:::empty ~~~ b5_4["idx 4<br/>&nbsp;"]:::empty
    end

    Params --> T0
    T0 --> T1
    T1 --> T2
    T2 --> T3
    T3 --> T4
    T4 --> T5
```
