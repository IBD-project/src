# ADR-002: Audio file delivery to simulated audio streamers via S3 storage and orchestrator REST API

## Status
Accepted

## Date
2026-10-31

## Context
The orchestrator launches simulated audio streamers as Docker containers. Each simulated audio
streamer must stream a specific audio file, so the file has to reach the container somehow.

The orchestrator is a fire-and-forget launcher: once an audio streamer container is started, the
orchestrator does not manage its lifecycle in detail, and it should not have to track which files
exist on which host or keep an internal database of file locations.

Three ways of getting the audio file into the container were evaluated.

Out of scope: folders (only single audio files are addressed).

## Decision
Store audio files in an S3-compatible object storage container, using a map-object paradigm: the
S3 object key identifies the file.

- The orchestrator passes the S3 key to the audio streamer container as an environment variable
  (`S3_AUDIO_KEY`).
- On startup, the simulated audio streamer calls the orchestrator with `GET /audio` to retrieve
  the file content.
- The audio streamer never talks to S3 directly; the orchestrator is the only component that reads
  from storage. The two sides are decoupled by a REST API.

Execution flow:
- The orchestrator spawns the audio streamer container with the S3 key in its environment.
- The audio streamer sends `GET /audio` to the orchestrator.
- The orchestrator reads the object from S3 and returns its content.

## Alternatives Considered

### Bind mount files
Mount audio files from the host filesystem into each audio streamer container.

Assessment:
- Cons: Very fragile (worst practice) for an orchestrator that launches other services in a
  fire-and-forget manner.
- Cons: Raises the question of whether the file exists on the host at launch time.
- Cons: Requires the orchestrator to store an internal database of files.
- Rejected: Couples the orchestrator to the state of the host filesystem.

### Configs
Deliver the audio file as a Docker config attached to the container.

Assessment:
- Cons: Limited to **500KB**, too small for audio files.
- Rejected: Size limit.

## Consequences

### Positive
- No dependency on the host filesystem: the orchestrator does not need to verify file existence on
  the host or keep its own file database; S3 is the single source of truth.
- No size limit comparable to the 500KB cap on configs.
- Decoupled architecture: audio streamers depend only on the orchestrator's REST API, not on how
  or where files are stored.
- Containers only need the S3 key (a short string) in their environment.

### Negative
- Extra runtime dependency: an S3 storage container must be available for audio streamers to start
  streaming.
- Additional network round trip at audio streamer startup (`GET /audio`), and the orchestrator
  proxies the file content.
- The orchestrator becomes a runtime dependency of every audio streamer, not only a launcher.
