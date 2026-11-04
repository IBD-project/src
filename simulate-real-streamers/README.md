# Sim Opus Audio Streamers

- [Sim Opus Audio Streamers](#sim-opus-audio-streamers)
  - [Overview](#overview)
  - [Requirements](#requirements)
    - [Backend (orchestrator)](#backend-orchestrator)
    - [Frontend](#frontend)
      - [Devices table](#devices-table)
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

Design an admin dashboard for managing IoT devices simulated as docker containers.

The platform is scalable and based on a microservices architecture:

- backend (orchestrator): provides an API to interact with the Docker API
- frontend: admin dashboard for interacting with Stream Relay and the orchestrator
- redis: stores audio config metadata
- S3 storage: stores the actual audio files

The platform interacts with an external Stream Relay stack.

## Requirements

### Backend (orchestrator)

Simulated devices are created as docker containers named after the rule `<prefix>-<device UUID>`.
The prefix is passed as an environment variable to the orchestrator service.

Endpoints:

| Method | Path                  | Description                                                              |
|--------|-----------------------|--------------------------------------------------------------------------|
| POST   | `/device`             | Takes a JSON audio config and launches a simulated device                |
| DELETE | `/device`             | Equivalent of `docker rm -f <prefix>-<device UUID>`                      |
| GET    | `/device/{id}/logs`   | Streams all container logs over SSE (no tail allowed)                    |
| GET    | `/device/{id}/config` | Retrieves the device audio config from redis (no Stream Relay dependency) |

### Frontend

Features:

- overlay modal to create a user in Stream Relay
- overlay modal to create a device in Stream Relay
- table of IoT devices simulated as docker containers (no dependency on Stream Relay)
- upload to the internal audio file storage
- terminal drawer to display device logs

#### Devices table

Cards displayed above the table (MUST):

- Total Users
- Registered Devices
- Running containers
- Orchestrator status ("online"/"offline")

Layout:

- on the left side of the table, Stream Relay users are displayed as a list, with a button to
  create a new user
  - clicking an entry displays only the target user's devices

Columns:

- device name & UUID
- username + email
- status key & validity
- audio profile (DON'T depend on Stream Relay: display the audio config from the internal Redis)
- container status
- actions: "Logs", "Start"/"Stop"

Filtering (done in the frontend, no backend queries):

- search bar to query the table by name and UUID
- filter by device status "active"/"pending"/"offline"/"revoked" (or all)

#### Audio storage page

- MUST let the user select between a **paginated** "List" and "Grid" view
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
- MUST spawn 2 threads:
  1. checks in a loop if the key has expired and requests a new one
  2. streams files
- implements the communication protocol Stream Relay expects

## Acceptance criteria

- the dashboard syncs users and devices from the Stream Relay stack
- polling the audio config of a running device DOESN'T depend on Stream Relay: even if the external
  services are down, the config MUST be fetched from redis memory
- the orchestrator MUST be independent of Stream Relay and launch/stop simulated devices even if the
  external services are down
- port forwarding: use different ports than Stream Relay does
- analyze best practices for scalable file provisioning on device containers with audio config
  - the audio file running on the device MUST be retrievable at any time

## Out of scope

- JWT, auth, login page
- PKI for simulated IoT devices
- audio folders
- bulk actions on simulated devices
- REST API orchestrator queries on device status / name identifiers

## Future improvements

- replace Redis with PostgreSQL

## Solution documentation

### Service interaction diagram

```mermaid
flowchart LR
    subgraph StreamRelay["Stream Relay"]
        AG["audio gateway"]
        DEK["dev enc keys"]
        BE["backend"]
    end

    DEV1["dev-uuid 1"]
    DEV2["dev-uuid 2"]
    DEVN["dev-uuid n"]

    S3["S3"]
    REDIS["Redis"]
    ORCH["orchestrator"]
    FE["frontend"]

    %% Device connections (exactly 2 per device: to audio gateway & dev enc keys)
    DEV1 --> AG
    DEV1 --> DEK

    DEV2 --> AG
    DEV2 --> DEK

    DEVN --> AG
    DEVN --> DEK

    %% Orchestrator connections
    ORCH --> S3
    ORCH --> REDIS
    ORCH --> DEV1
    ORCH --> DEV2
    ORCH --> DEVN

    %% Frontend connections
    FE --> ORCH
    FE --> BE
```

### Create audio config

```mermaid
flowchart LR
    %% Endpoints & Requests (unboxed)
    REQ1[/"POST /audio<br/>multipart/form-data: audio.wav"/]
    REQ2[/"POST /devices<br/>{ device-id: UUID, audio-config: {...} }"/]

    %% Main Services & Storage
    ORCH["orchestrator"]
    S3[("S3")]
    REDIS[("Redis")]
    DEV["dev-UUID"]

    %% Interactions with step indices on arrows
    REQ1 -- "(1)" --> ORCH
    ORCH -- "(2)" --> S3

    REQ2 -- "(3)" --> ORCH
    ORCH -- "(4) check/kill exists" --> S3
    ORCH -- "(5) audio-config" --> REDIS
    ORCH -- "(6) Docker API start" --> DEV
```

### Redis audio config

HSET `audio-configs:devices`:

- Field: device UUID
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
