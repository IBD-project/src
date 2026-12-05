# ADR-004: Separate the audio livestream service from the metadata service

## Status
Accepted

## Date
2026-11-24

## Context
The system must serve data to users in three ways:
- real-time audio streams as an HLS DVR
- batch analysis of an uploaded file, returned as JSON
- custom reference sounds uploaded by the admin

The system is required to be "scalable". The architecture draft already shows a separate `audio server` and
`backend`, but that draft is under development and is not treated as a decision.

The question is whether one service handles all of this, or whether livestream serving is split from the rest.

### Options
- **Option 1:** a single monolithic service serves livestreams, relational data and audio classification files.
- **Option 2:** one service serves audio livestreams. A second service serves relational data and audio
  classification files.

### Workload comparison
Request rates assume 6 s HLS segments.

| Aspect | Livestream serving | Metadata and classification |
|---|---|---|
| Access pattern | Read-heavy, repeated segment and playlist fetches | Request/response JSON, uploads |
| Per-request size | 24-192 KB per 6 s segment | Small JSON; audio uploads for batch and admin |
| Rate per listener | About 10 segment requests per minute plus playlist refreshes | On demand |
| Bottleneck | Network bandwidth, object storage reads | Postgres, and CPU for batch signal analysis |
| Design status | Packaging, container and DVR window still open | Not yet designed |

## Decision
Proposed: **option 2**. Run the audio livestream service separately from the service that holds relational data and
audio classification files.

The reason is the difference in workload shape and in design maturity, not scalability alone. A stateless monolith
can also scale horizontally, so "more scalable" is not by itself enough to justify the split.

## Alternatives Considered

### Option 1: single monolithic service
- Pros:
  - One deployable in docker compose and no network boundary between components.
  - Simpler to build and demonstrate in an academic project.
  - The DVR timeline (time to segment mapping) can read Postgres in-process.
- Cons:
  - A listener spike and a heavy batch analysis compete for the same process and the same scaling unit.
  - A metadata or database failure can take down playback with it.
  - The HLS packaging design is still open, so its changes would land in the same codebase as the rest.
- Not chosen. It stays a valid fallback if the project does not need independent scaling.

## Consequences
- The two workloads scale independently: more listeners scale only the audio server.
- A metadata outage does not have to stop streams that are already playing. This depends on the answer to the DVR
  timeline question below.
- Each service can use different tooling. For example the packager may need ffmpeg. This was not evaluated.
- Docker compose gets one more service, and one more network boundary to operate.
- The two services must agree on a shared contract for the DVR timeline (see Open questions). Splitting does not
  remove this coupling, it moves it to an interface.

## Open questions
Needs the developer's decision:
- **DVR timeline ownership.** The cursor-at-a-date feature needs a mapping from time to segment. Should the audio
  server read Postgres, or rely only on S3 object keys such as `stream/timestamp`? The first couples the services
  through the database. The second makes the object key layout a contract.
- **Contents of the relational data.** User accounts, authorization and device ownership are out of scope. What
  the metadata service stores is not stated. A guess is the stream catalog, chunk index and reference sound
  metadata, but this was not confirmed.
- **Batch analysis placement.** The batch endpoint is CPU-bound. Should it stay in the metadata
  service, where it can starve other requests, or become a third service?

Not verified:
- No load figures exist for either workload. The comparison above is based on the 6 s segment sizes (24-192 KB) and
  on general reasoning, not on measurement.
