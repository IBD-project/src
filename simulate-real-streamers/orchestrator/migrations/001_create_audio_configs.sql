CREATE TABLE IF NOT EXISTS audio_configs (
    streamer_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sample_rate INTEGER NOT NULL CHECK (sample_rate IN (8000, 12000, 16000, 24000, 48000)),
    num_channels SMALLINT NOT NULL CHECK (num_channels IN (1, 2)),
    chunk_seconds BIGINT NOT NULL CHECK (chunk_seconds >= 0),
    s3_audio_key TEXT NOT NULL
);
