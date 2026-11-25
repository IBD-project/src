# audio-gateway

Stateless HTTP/WebSocket ingest gateway for streamer audio chunks.

## Stateless Design

`audio-gateway` holds no per-streamer or per-session state in memory or on disk:

- No session registry, sequence tracking, or chunk buffering/reordering is performed here.
- No WebM/Opus transcoding or segmenting happens in the gateway.
- Each binary WebSocket frame on `/audio/ingest` is validated independently for the 56-byte
  header and non-empty WebM payload, then immediately published as-is to Kafka (`audio-streams`
  topic) keyed by `streamer_id` (16-byte UUID).
- Downstream Kafka consumers handle ordering, deduplication, and stream assembly.
- Because no state is retained locally, any gateway instance can serve any connection or reconnect,
  allowing horizontal scaling behind a TLS-terminating reverse proxy or load balancer.

## Endpoints

- `GET /health/check`: Returns `200 OK` (`ok`) for liveness/readiness probes.
- `GET /audio/ingest` (WebSocket upgrade, `WSS` via upstream TLS proxy): Accepts binary frames
  matching:
  `[streamer_id 16 B UUID][session_id 16 B UUID][session_start i64 LE][session_seq u64 LE][start_timestamp i64 LE][WebM bytes]`

## Configuration

- `LISTEN_ADDR`: Socket address to bind (default: `0.0.0.0:4444`).
- `KAFKA_BROKERS`: Comma-separated Kafka bootstrap servers (default: `localhost:9092`).
- `KAFKA_TOPIC`: Target Kafka topic (default: `audio-streams`).
