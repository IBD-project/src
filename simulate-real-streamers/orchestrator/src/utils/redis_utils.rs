use chrono::{DateTime, Duration as ChronoDuration, Utc};
use redis::{AsyncCommands, aio::ConnectionManager as RedisConnection};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tokio::time::sleep;
use uuid::Uuid;
use std::fmt;
use crate::{ChannelCount, SampleRate, SampleRateType, NumChannelsType};
use utoipa::{ToSchema};

const EXPIRATION_SECONDS: u64 = 300;
const AUDIO_CONFIGS_KEY: &str = "audio-configs:streamers";


#[derive(Serialize, Deserialize, Debug, Clone, ToSchema)]
pub struct AudioConfig {
    #[schema(value_type = SampleRateType)]
    pub sample_rate: SampleRate,
    #[schema(value_type = NumChannelsType)]
    pub num_channels: ChannelCount,
    pub chunk_seconds: u64,
    pub s3_audio_key: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum CreateConfigError {
    AlreadyExists,
    Serialization(String),
    Redis(String),
}

pub async fn connect_redis(url: &str) -> RedisConnection {
    const RECONNECTION_BACKOFF_SECONDS: u64 = 3;

    loop {
        log::info!("Trying to connect to: {}", url);

        match redis::Client::open(url) {
            Ok(client) => match RedisConnection::new(client).await {
                Ok(conn) => return conn,
                Err(e) => {
                    log::error!(
                        "Couldn't create Redis connection due to: {}. Retrying in {} seconds",
                        e,
                        RECONNECTION_BACKOFF_SECONDS
                    );
                }
            },
            Err(e) => {
                log::error!(
                    "Couldn't create Redis connection due to: {}. Retrying in {} seconds",
                    e,
                    RECONNECTION_BACKOFF_SECONDS
                );
            }
        }

        sleep(Duration::from_secs(RECONNECTION_BACKOFF_SECONDS)).await;
    }
}





impl fmt::Display for CreateConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::AlreadyExists => write!(f, "Audio streamer audio config already exists"),
            Self::Serialization(err) => write!(f, "Serialization error: {}", err),
            Self::Redis(err) => write!(f, "Redis error: {}", err),
        }
    }
}

pub async fn create_streamer_audio_config(
    mut redis_conn: RedisConnection,
    streamer_id: &Uuid,
    config: &AudioConfig,
) -> Result<(), CreateConfigError> {

    let serialized = serde_json::to_string(&config)
        .map_err(|e| CreateConfigError::Serialization(e.to_string()))?;

    let inserted: bool = redis_conn
        .hset_nx(AUDIO_CONFIGS_KEY, streamer_id.to_string(), serialized)
        .await
        .map_err(|e| CreateConfigError::Redis(e.to_string()))?;

    if !inserted {
        return Err(CreateConfigError::AlreadyExists);
    }

    Ok(())
}

pub async fn get_streamer_audio_config(
    mut redis_conn: RedisConnection,
    streamer_id: &Uuid,
) -> Result<Option<AudioConfig>, String> {
    let raw_config: Option<String> = redis_conn
        .hget(AUDIO_CONFIGS_KEY, streamer_id.to_string())
        .await
        .map_err(|e| format!("Redis HGET error: {}", e))?;

    match raw_config {
        Some(json_str) => {
            let config = serde_json::from_str(&json_str)
                .map_err(|e| format!("Failed to deserialize audio config: {}", e))?;
            Ok(Some(config))
        }
        None => Ok(None),
    }
}
