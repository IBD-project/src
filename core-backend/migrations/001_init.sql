CREATE TABLE IF NOT EXISTS hls_segment (
    stream_id         UUID NOT NULL,
    start_ts          BIGINT NOT NULL,
    duration_ms       INTEGER NOT NULL,
    media_seq         BIGINT NOT NULL,
    discontinuity     BOOLEAN NOT NULL,
    discontinuity_seq BIGINT NOT NULL,
    s3_key            TEXT NOT NULL,
    init_key          TEXT NOT NULL,
    PRIMARY KEY (stream_id, start_ts)
);

CREATE INDEX IF NOT EXISTS idx_hls_segment_media_seq
    ON hls_segment (stream_id, media_seq);

CREATE TABLE IF NOT EXISTS reference_sound (
    id         UUID PRIMARY KEY,
    dataset    TEXT NOT NULL,
    category   TEXT NOT NULL,
    s3_key     TEXT NOT NULL,
    features   JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reference_sound_dataset_category
    ON reference_sound (dataset, category);

CREATE TABLE IF NOT EXISTS streamer (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name       TEXT UNIQUE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
