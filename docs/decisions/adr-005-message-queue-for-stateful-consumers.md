# ADR-005: Use a log-based broker (Kafka) between the audio gateway and its stateful consumers

## Status
Accepted

## Date
2026-11-24

## Context
The [PRD](../../PRD.md) (section 5.1) places a message queue between the gateway that receives streamer chunks over
WebSocket and two consumers:
1. **Disk saver**: groups chunks by stream source into 6-second chunks and writes them to S3 storage.
2. **Processor**: feeds chunks into the ML Ops pipeline.

The PRD names Kafka only as an example ("e.g. Kafka"). The question is whether Kafka is the right choice when both
consumers are stateful.

The 6-second grouping matches the HLS segment duration (PRD 5.3, [ADR-003](adr-003-hls-segment-duration.md)).
Each S3 object written by the disk saver is one HLS segment, so live latency is bounded below by the window length.

### Why the consumers are stateful
- **Disk saver**: holds up to 6 seconds of chunks per active stream until the window closes and is uploaded.
- **Processor**: the state it holds is not designed yet. Likely candidates are an overlap buffer for analysis
  windows that cross chunk boundaries, and per-stream decoder state (see below).
- **Both**: chunks are Opus in WebM ([ADR-001](adr-001-opus-audio-codec.md), [ADR-002](adr-002-opus-container.md)). If
  the streamer sends a continuous WebM stream cut into pieces, only the first piece carries the container header,
  and every later piece is undecodable without it. This depends on the streamer protocol (PRD 5.2), which is not
  designed yet.

### What the broker must provide
| Need | Source |
|---|---|
| Deliver every chunk to both consumers independently, each at its own pace | PRD 5.1 |
| Keep all chunks of one stream in order and on the same consumer instance | Per-stream windowing (PRD 5.1) |
| Scale consumers horizontally as the number of streams grows | PRD 1 ("scalable") |
| Let a crashed consumer rebuild its in-memory state without losing audio | Stateful consumers |
| Add little latency compared with the 6 s window | PRD 5.3 |

### Load estimate
Computed from the Opus bitrates in ADR-001 (32-64 kbps). No load target exists, so 1000 streams is an example.

| Quantity | Value |
|---|---|
| One 1-second chunk | 4-8 KB |
| Ingest rate, 1000 streams | 4-8 MB/s |
| Retention cost, 1000 streams, 1 hour | 14.4-28.8 GB |

### Options
- **Option 1:** a log-based broker (Kafka). Messages stay in a retained log after they are read. Each consumer group
  tracks its own position (offset).
- **Option 2:** a classic queue that deletes a message once it is acknowledged (for example RabbitMQ classic queues),
  with one queue per consumer.
- **Option 3:** no broker. The gateway pushes chunks directly to the consumers (for example over gRPC or HTTP).

## Decision
Proposed: **option 1**, Kafka, used as follows.

- **One topic for raw chunks, keyed by `stream_id`.** Kafka sends every message with the same key to the same
  partition, and keeps order within a partition. All chunks of one stream are therefore read in order by exactly one
  instance of each consumer group. Per-stream state lives on one instance and is never shared.
- **One consumer group per consumer** (disk saver, processor). Each group reads the whole topic independently.
  A slow processor does not delay the disk saver.
- **Consumer state is kept in memory, and the log is the recovery store.** A consumer commits an offset only after
  the side effect for every message before that offset is done (for the disk saver, the S3 upload succeeded).
  After a crash or a partition reassignment, the new owner re-reads from the committed offset and rebuilds its
  windows. No external state store (such as Redis) is needed for this.
- **Consumers are written in Rust on a plain Kafka client**, following the project's tech stack rule. A 6 s tumbling
  window keyed by stream does not need a stream processing framework (see Alternatives).

### How the commit rule works per partition
Offsets are tracked per partition, not per stream. One partition interleaves many streams whose windows close at
different times. The consumer may commit only up to the lowest offset that still belongs to an open window in that
partition.


```mermaid
flowchart LR
    subgraph Partition_0 ["Partition 0"]
        direction LR
        A1["A1"] --> B1["B1"] --> A2["A2"] --> B2["B2"] --> A3["A3"] --> B3["B3"] --> A4["A4"] --> B4["B4"] --> A5["A5"] --> B5["B5"] --> A6["A6"] --> B6["B6"] --> A7["A7 ..."]
    end

    WinA["Window A (A1 - A6)<br/>Status: Uploaded"]
    WinB["Window B (B1 - B6)<br/>Status: Still Open"]
    Commit["Commit Rule:<br/>Commit up to B1 (not past A6)"]

    WinA -. "covers" .-> A1
    WinA -. "ends at" .-> A6
    WinB -. "starts at" .-> B1
    WinB -. "ends at" .-> B6

    WinA --> Commit
    WinB --> Commit
    Commit ==> B1
```

Consequence: a restart replays up to about one window per stream, so delivery is at-least-once and duplicates
happen. Duplicates are harmless when uploads are idempotent:
- The S3 object key is derived from the data, for example `stream_id/window_index`, so a re-upload overwrites the
  same object.
- Window boundaries come from a sequence number or capture timestamp sent by the streamer, not from arrival time.
  Otherwise a replayed window could contain different chunks than the original.

## Alternatives Considered

### Option 2: classic queue (acknowledge and delete)
- Pros:
  - Familiar work-queue model, mature tooling.
  - Per-message acknowledgement is simpler than the per-partition commit rule above.
- Cons:
  - A message is gone once acknowledged. A consumer that acknowledges on receipt loses its open windows on a crash.
    A consumer that acknowledges only after upload holds up to 6 s of unacknowledged messages per stream, and the
    broker redelivers them on a crash, possibly to a different instance than the one holding the rest of that stream.
  - Nothing ties a stream to one consumer instance by default. Keeping per-stream state on one instance needs extra
    routing (for example one queue per stream or a consistent-hash exchange). This was not evaluated.
  - In practice this leads to an external state store for open windows, which is the extra component option 1 avoids.
- Not chosen: recovery and per-stream routing, which option 1 provides through retention and keyed partitions,
  would have to be built on top.

### Option 3: no broker, gateway pushes directly to consumers
- Pros:
  - Fewest components and the lowest latency.
- Cons:
  - The gateway must know every consumer, buffer for slow ones and retry failed ones, so it stops being stateless.
  - A consumer that is down loses audio, because nothing retains it.
  - Adding a third consumer means changing the gateway.
- Not chosen: it moves durability and fan-out into the gateway.

### Stream processing framework on top of Kafka (Apache Flink, Kafka Streams, Apache Spark)
This is not a broker alternative but a way to implement the consumers.
- Pros:
  - Built-in windowing, event-time handling, late-arrival policies and checkpointed state.
- Cons:
  - Kafka Streams and Flink run on the JVM, outside the project's Rust stack. PyFlink and PySpark would need a
    justified Python exception.
  - One more cluster to run in docker compose.
  - The only window needed is a fixed 6 s tumbling window keyed by stream. Keyed partitions already give ordering,
    and the commit rule gives recovery.
- Not chosen for now. Reconsider if the processor needs sliding windows, joins across streams or complex late-data
  rules.

## Consequences
- Kafka itself provides fan-out to both consumers, per-stream ordering, horizontal scaling (up to one consumer
  instance per partition in each group) and crash recovery.
- The partition count limits consumer parallelism and is costly to change later, because changing it remaps keys to
  partitions. It has to be chosen up front.
- Topic retention must be longer than the longest expected consumer outage. At the load estimate above, 1 hour of
  retention costs 14.4-28.8 GB of broker disk.
- The consumers own the custom logic: the per-partition commit rule, idempotent S3 keys and the policy for gaps.
- Kafka does not solve late or missing chunks. Within one WebSocket connection chunks arrive in order (one TCP
  connection, one partition). Gaps appear when a streamer disconnects, and the consumer must decide when to close a
  window with missing audio. This is a protocol and consumer decision, not a broker feature.
- Docker compose gets a Kafka broker, a JVM service to operate.
- The streamer protocol (PRD 5.2) must carry at least `stream_id`, a sequence number and a capture timestamp per
  chunk, so that windows are deterministic and gaps can be detected.

## Open questions
Needs the developer's decision:
- **Streamer protocol.** Which fields each chunk carries, and whether each chunk is a self-contained WebM/Ogg unit or
  a piece of one continuous container stream. If it is a piece, the container header must be stored per stream
  (for example as the first message, or in S3), because topic retention will eventually delete the first message.
- **Gap policy.** How long the disk saver keeps a window open waiting for a missing chunk, and what it writes when
  the chunk never arrives (shorter segment, silence, or an HLS discontinuity).
- **Processor state.** What the processor actually buffers. This decides whether the commit rule above is enough for
  it.
- **Partition count and retention.** No load target exists yet. Both depend on it.
- **Gateway reconnects.** If a streamer reconnects to a different gateway instance while the old one is still
  sending, two producers may write the same stream's chunks out of order. The sequence number lets the consumer
  detect this. Whether to reorder or drop was not decided.

Not verified (stated from general knowledge of Kafka, not checked against documentation or a running broker):
- Ordering guarantee within a partition, per-group offsets and key-to-partition assignment as described above.
- The default maximum message size of about 1 MB. A 4-8 KB chunk is far below it either way.
- That current Kafka releases run without ZooKeeper (KRaft mode), which keeps the docker compose setup to one
  service.
- That browser `MediaRecorder` writes the WebM header only into the first chunk when recording with a timeslice.
- No proof of concept exists yet. A PoC in `./experiments` should show the two consumer groups, keyed partitions
  and a disk saver killed mid-window that replays from its committed offset.

## References
- [PRD](../../PRD.md), sections 1, 5.1, 5.2, 5.3
- [ADR-001](adr-001-opus-audio-codec.md)
- [ADR-002](adr-002-opus-container.md)
- [ADR-003](adr-003-hls-segment-duration.md)
- [ADR-004](adr-004-serve-audio-architecture.md)
