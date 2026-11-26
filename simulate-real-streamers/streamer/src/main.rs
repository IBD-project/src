use std::env;

use std::str::FromStr;
use tokio::time::{self, Duration};
use uuid::Uuid;

pub mod audio_provision;
pub mod stream;

const ENV_STREAMER_ID: &str = "STREAMER_ID";
const ENV_SAMPLE_RATE: &str = "SAMPLE_RATE";
const ENV_NUM_CHANNELS: &str = "NUM_CHANNELS";
const ENV_CHUNK_DURATION_SECONDS: &str = "CHUNK_DURATION_SECONDS";
const ENV_AUDIO_GATEWAY_URL: &str = "AUDIO_GATEWAY_URL";

const ENV_GET_AUDIO_FILE_EP_URL: &str = "GET_AUDIO_FILE_EP_URL";
const ENV_S3_AUDIO_KEY: &str = "S3_AUDIO_KEY";


pub const RECONNECTION_BACKOFF_SECONDS: u64 = 3;
const TIMEOUT_SECONDS: u64 = 3;
pub const OPUS_FRAME_MS: f32 = 20.0;





#[derive(Debug)]
pub struct Config {
    pub streamer_id: Uuid,
    pub sample_rate: u32,
    pub num_channels: u16,
    pub chunk_duration_seconds: u64,
    
    pub audio_gateway_url: String,

    pub get_audio_file_ep_url: String,
    pub s3_audio_key: String,
}

pub fn get_env_var(key: &str) -> String {
    env::var(key).unwrap_or_else(|_| panic!("{} environment variable is not set", key))
}

pub fn load_config_from_env() -> Config {
    let streamer_id = Uuid::from_str(&get_env_var(ENV_STREAMER_ID))
        .unwrap_or_else(|_| panic!("Streamer ID '{}' does NOT have UUID format", ENV_STREAMER_ID));

    let sample_rate: u32 = get_env_var(ENV_SAMPLE_RATE)
        .parse()
        .unwrap_or_else(|_| panic!("'{}' must be an integer", ENV_SAMPLE_RATE));
    let num_channels: u16 = get_env_var(ENV_NUM_CHANNELS)
        .parse()
        .unwrap_or_else(|_| panic!("{} must be an integer", ENV_NUM_CHANNELS));
    let chunk_duration_seconds: u64 = get_env_var(ENV_CHUNK_DURATION_SECONDS)
        .parse()
        .unwrap_or_else(|_| panic!("{} must be an integer", ENV_CHUNK_DURATION_SECONDS));
    let audio_gateway_url = get_env_var(ENV_AUDIO_GATEWAY_URL);

    let get_audio_file_ep_url = get_env_var(ENV_GET_AUDIO_FILE_EP_URL);
    let s3_audio_key = get_env_var(ENV_S3_AUDIO_KEY);

    Config {
        streamer_id,
        sample_rate,
        num_channels,
        chunk_duration_seconds,
        
        audio_gateway_url,

        get_audio_file_ep_url,
        s3_audio_key,
    }
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::from_default_env()
                .add_directive(tracing::Level::INFO.into()),
        )
        .init();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(TIMEOUT_SECONDS))
        .build()
        .map_err(|err| format!("Couldn't configure HTTP client due to: {}", err))
        .unwrap();


    let config = load_config_from_env();
    log::info!("Audio config: {:?}", &config);
    let streamer_id_bytes: [u8; 16] = *config.streamer_id.as_bytes();


    log::info!("Send GET {}?file_name={}",
        &config.get_audio_file_ep_url, &config.s3_audio_key);
    let audio_data: Vec<u8> = client
        .get(&config.get_audio_file_ep_url)
        .query(&[("file_name", &config.s3_audio_key)])
        .send()
        .await
        .and_then(|res| res.error_for_status())
        .map_err(|err| format!("Failed to download audio file due to: {}", err))
        .unwrap()
        .bytes()
        .await
        .map_err(|err| format!("Failed to download audio file due to: {}", err))
        .unwrap()
        .to_vec();
    let pcm_buffer: Vec<f32> =
        audio_provision::load_resample_wav_to_pcm(audio_data, config.sample_rate, config.num_channels);

    log::info!("STEP 1: provision audio stream chunks with Opus codec");
    let opus_encoder =
        audio_provision::create_opus_encoder(config.sample_rate, config.num_channels);

    log::info!("STEP 2: wait audio gateway to become ready");
    loop {
        let url = format!("{}/health/check", config.audio_gateway_url);
        time::sleep(Duration::from_secs(RECONNECTION_BACKOFF_SECONDS)).await;
        log::info!("Send GET {}", &url);
        match client
            .get(url)
            .send()
            .await
        {
            Ok(response) => {
                if response.status().is_success() {
                    log::info!("Responded with {}", response.status());
                    break;
                } else {
                    log::warn!("Responded with {}", response.status());
                }
            }
            Err(err) => {
                log::error!("Audio gateway health check failed due to: {}", err);
            }
        };
    }

    let audio_streamer_worker = tokio::spawn(async move {
        stream::websocket_connection_handler(
            streamer_id_bytes,
            config.streamer_id,
            config.audio_gateway_url,
            pcm_buffer,
            config.sample_rate,
            config.num_channels,
            config.chunk_duration_seconds,
            opus_encoder,
        )
        .await;
    });

    let (streamer_res,) = tokio::join!(audio_streamer_worker);
    if let Err(e) = streamer_res {
        if e.is_panic() {
            std::panic::resume_unwind(e.into_panic());
        }
    }
}
