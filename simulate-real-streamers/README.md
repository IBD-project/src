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
  - [Solution documentation](#solution-documentation)
    - [Service interaction diagram](#service-interaction-diagram)
    - [Create audio config](#create-audio-config)
    - [PostgreSQL audio config](#postgresql-audio-config)
    - [Circular buffer](#circular-buffer)
  - [Bootstrap data](#bootstrap-data)

## Overview

Design an admin dashboard for managing audio streamers simulated as docker containers.

The platform is scalable and based on a microservices architecture:

- backend (orchestrator): provides an API to interact with the Docker API
- frontend: admin dashboard for interacting with Stream Analyzer and the orchestrator
- PostgreSQL: stores audio config metadata (schema provisioned by the orchestrator)
- S3 storage: stores the actual audio files

The platform interacts with an external Stream Analyzer stack.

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
| GET    | `/audio-streamers/{id}/config`  | Retrieves the audio streamer audio config from PostgreSQL (no Stream Analyzer dep.) |

### Frontend

Features:

- overlay modal to register an audio streamer in Stream Analyzer
- table of audio streamers simulated as docker containers (no dependency on Stream Analyzer)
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
- audio profile (DON'T depend on Stream Analyzer: display the audio config from the internal PostgreSQL)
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
- external Stream Analyzer services: backend, audio gateway

### Audio streamer

- MUST use a single audio file and play it in a continuous audio loop, repeating it over and over
  again with no padding
- implements the communication protocol Stream Analyzer expects

## Acceptance criteria

- the dashboard syncs audio streamers from the Stream Analyzer stack
- polling the audio config of a running audio streamer DOESN'T depend on Stream Analyzer: even if
  the external services are down, the config MUST be fetched from the internal PostgreSQL
- the orchestrator MUST be independent of Stream Analyzer and launch/stop simulated audio streamers
  even if the external services are down
- port forwarding: use different ports than Stream Analyzer does
- analyze best practices for scalable file provisioning on audio streamer containers with audio
  config
  - the audio file running on the audio streamer MUST be retrievable at any time

## Out of scope

- JWT, auth, login page
- PKI for simulated audio streamers
- audio folders
- bulk actions on simulated audio streamers
- REST API orchestrator queries on audio streamer status / name identifiers

## Solution documentation

### Service interaction diagram

```mermaid
flowchart LR
    subgraph StreamAnalyzer["Stream Analyzer"]
        AG["audio gateway"]
        BE["backend"]
    end

    STR1["streamer-uuid 1"]
    STR2["streamer-uuid 2"]
    STRN["streamer-uuid n"]

    S3["S3"]
    PG["PostgreSQL"]
    ORCH["orchestrator"]
    FE["frontend"]

    %% Streamer connections (to audio gateway)
    STR1 --> AG
    STR2 --> AG
    STRN --> AG

    %% Orchestrator connections
    ORCH --> S3
    ORCH --> PG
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
    PG[("PostgreSQL")]
    STR["streamer-UUID"]

    %% Interactions with step indices on arrows
    REQ1 -- "(1)" --> ORCH
    ORCH -- "(2)" --> S3

    REQ2 -- "(3)" --> ORCH
    ORCH -- "(4) check/kill exists" --> S3
    ORCH -- "(5) audio-config" --> PG
    ORCH -- "(6) Docker API start" --> STR
```

### PostgreSQL audio config

Table `audio_configs`, created by the orchestrator at startup through an idempotent SeaORM migration
(see [ADR-003](docs/adr/adr-03.md)):

```sql
CREATE TABLE audio_configs (
    streamer_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sample_rate INTEGER NOT NULL CHECK (sample_rate IN (8000, 12000, 16000, 24000, 48000)),
    num_channels SMALLINT NOT NULL CHECK (num_channels IN (1, 2)),
    chunk_seconds BIGINT NOT NULL CHECK (chunk_seconds >= 0),
    s3_audio_key TEXT NOT NULL
);
```

- one row per audio streamer, keyed by the audio streamer UUID
- rows are immutable: a second insert for the same UUID is rejected (no overwrite)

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

## Bootstrap data

Idempotent script that seeds a freshly started `docker-compose.yml` stack with sample data. Run it
from this folder (where `church-bells.wav` lives) after `docker compose up`.

1. ingests `church-bells.wav` with `POST /audio` (upload creates or replaces the file)
2. registers an audio config + launches a streamer with `POST /audio-streamers`
   (`chunk_seconds = 1`, `num_channels = 1`, `sample_rate = 48000`)

```bash
./bootstrap.py
```

Overridable environment variables: `ORCH_URL` (default `http://localhost:8000`), `AUDIO_FILE`
(default `church-bells.wav`), `STREAMER_ID` (fixed default UUID, so re-runs target the same
streamer). Source: [bootstrap.py](bootstrap.py).

Caveats (not verified against a running stack):

- the spec has no `POST /audio-config`: the config is part of the `POST /audio-streamers` body
- re-running `POST /audio-streamers` with an existing `streamer_id` is not documented in the OpenAPI
  spec; the "check/kill exists" step in [Create audio config](#create-audio-config) suggests the old
  container is replaced
