# ADR-003: Store audio streamer audio configs in PostgreSQL instead of Redis

## Status
Proposed

## Date
2026-12-05

## Context
ADR-001 defines a one-time, immutable audio config per simulated audio streamer, which the
orchestrator persists before launching the audio streamer container. Until now the config was
stored in Redis as a JSON string in the hash `audio-configs:streamers`, with the audio streamer
UUID as the field name (`HSETNX` gave the "cannot be overwritten" guarantee).

<!-- TODO(developer): state the motivation for moving away from Redis. The README only listed
"replace Redis with PostgreSQL" under future improvements, without a reason. -->

## Decision
Store audio configs in PostgreSQL, in a typed table owned by the orchestrator:

```sql
CREATE TABLE audio_configs (
    streamer_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sample_rate INTEGER NOT NULL CHECK (sample_rate IN (8000, 12000, 16000, 24000, 48000)),
    num_channels SMALLINT NOT NULL CHECK (num_channels IN (1, 2)),
    chunk_seconds BIGINT NOT NULL CHECK (chunk_seconds >= 0),
    s3_audio_key TEXT NOT NULL
);
```

- The orchestrator provisions the schema at startup through SeaORM migrations
  (`sea-orm-migration`). Applied migrations are tracked in the `seaql_migrations` table and each
  migration uses `IF NOT EXISTS`, so running it again is a no-op.
- The orchestrator accesses the table through SeaORM entities.
- Immutability (ADR-001) is enforced by the primary key: inserting an existing `streamer_id` fails
  with a unique violation, which the orchestrator maps to `400 BAD_REQUEST`.
- Redis and Redis Insight are removed from the stack.

## Alternatives Considered

### Keep Redis
Assessment:
- Cons: Values are opaque JSON strings; value ranges are validated only by the orchestrator.
- Rejected: <!-- TODO(developer): confirm or replace this reason. -->

## Consequences

### Positive
- Value ranges are enforced by the database (CHECK constraints), not only by the API layer.
- Schema changes are versioned as migrations in the orchestrator's source code.

### Negative
- `chunk_seconds` is `u64` in the API but `BIGINT` (signed) in the table: values above `i64::MAX`
  are rejected with `400 BAD_REQUEST`.
- The orchestrator cannot serve requests until Postgres is reachable and migrations have succeeded:
  it retries the connection, and exits if a migration fails.
- Existing configs in Redis are not migrated: they are lost when Redis is removed.
