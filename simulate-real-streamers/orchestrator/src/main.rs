use bollard::Docker;
use redis::aio::ConnectionManager as RedisConnection;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::utils::{docker_utils, redis_utils, s3_utils};
use serde::Serialize;
use serde_repr::{Deserialize_repr, Serialize_repr};
use std::env;

use axum::Router;
use reqwest::Client;
use std::net::SocketAddr;
use std::time::Duration;
use utoipa::{OpenApi, ToResponse, ToSchema};
use utoipa_swagger_ui::{Config, SwaggerUi};

pub mod endpoints;
pub mod utils;

pub const API_PORT: u16 = 8000;

const ENV_REDIS_URL: &str = "REDIS_URL";
const ENV_STREAMER_DCKR_IMG_NAME: &str = "STREAMER_DCKR_IMG_NAME";
const ENV_STREAMER_DCKR_CONTAINER_PREFIX: &str = "STREAMER_DCKR_CONTAINER_PREFIX";
const ENV_STREAMER_DCKR_SVC_PREFIX: &str = "STREAMER_DCKR_SVC_PREFIX";
const ENV_ENC_KEYS_API_URL: &str = "ENC_KEYS_API_URL";
const ENV_AUDIO_GATEWAY_URL: &str = "AUDIO_GATEWAY_URL";

const ENV_S3_USER: &str = "S3_ADMIN_USER";
const ENV_S3_PASSWORD: &str = "S3_ADMIN_PASSWORD";
const ENV_S3_ENDPOINT_URL: &str = "S3_ENDPOINT_URL";
const ENV_S3_REGION: &str = "S3_REGION";
const ENV_S3_AUDIO_BUCKET: &str = "S3_AUDIO_BUCKET";


pub type NumChannelsType = u8;
pub type SampleRateType = u32;

#[derive(Serialize, ToResponse, ToSchema)]
pub struct ErrResponse {
    pub err: String,
}

#[derive(Serialize, ToResponse, ToSchema)]
pub struct MsgResponse {
    pub msg: String,
}

impl ErrResponse {
    pub fn from(err: &str) -> Self {
        Self {
            err: err.into()
        }
    }
}



impl MsgResponse {
    pub fn from(msg: &str) -> Self {
        Self {
            msg: msg.into()
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize_repr, Deserialize_repr, ToSchema)]
#[repr(u8)]
#[schema(as = u8, example = 1)]
pub enum ChannelCount {
    Mono = 1,
    Stereo = 2,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct AudioOptionsResponse {
    #[schema(value_type = Vec<u8>)]
    pub allowed_num_channels: Vec<ChannelCount>,
    #[schema(value_type = Vec<u32>)]
    pub allowed_sample_rates: Vec<SampleRate>,
}

impl Default for AudioOptionsResponse {
    fn default() -> Self {
        Self {
            allowed_num_channels: vec![ChannelCount::Mono, ChannelCount::Stereo],
            allowed_sample_rates: vec![
                SampleRate::Rate8000,
                SampleRate::Rate12000,
                SampleRate::Rate16000,
                SampleRate::Rate24000,
                SampleRate::Rate48000,
            ],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize_repr, Deserialize_repr, ToSchema)]
#[repr(u32)]
#[schema(as = u32, example = 24000)]
pub enum SampleRate {
    Rate8000 = 8000,
    Rate12000 = 12000,
    Rate16000 = 16000,
    Rate24000 = 24000,
    Rate48000 = 48000,
}


pub struct S3Config {
    user: String,
    password: String,
    region: String,
    endpoint_url: String,
    bucket: String,
}


impl S3Config {
    pub fn load_env() -> Self {
        Self {
            user: get_env_var(ENV_S3_USER),
            password: get_env_var(ENV_S3_PASSWORD),
            region: get_env_var(ENV_S3_REGION),
            endpoint_url: get_env_var(ENV_S3_ENDPOINT_URL),
            bucket: get_env_var(ENV_S3_AUDIO_BUCKET),
        }
    }
}

pub struct AppState {
    pub redis_conn: RedisConnection,
    pub docker: Docker,
    pub http_client: Client,

    pub s3_client: aws_sdk_s3::Client,
    pub s3_config: S3Config,

    pub streamer_dckr_img_name: String,
    pub streamer_dckr_container_prefix: String,

    pub enc_keys_api_url: String,
    pub audio_gateway_url: String,

    pub enc_keys_api_health: AtomicBool,
    pub audio_gateway_health: AtomicBool,
}

fn get_env_var(key: &str) -> String {
    env::var(key).expect(&format!("{} environment variable is not set", key))
}

async fn start_web_server(state: Arc<AppState>) {
    let swagger_config = Config::new(["/api-doc/openapi.json"])
        .use_base_layout()
        .deep_linking(true);

    let app = Router::new()
        .merge(
            SwaggerUi::new("/swagger-ui")
                .url("/api-doc/openapi.json", endpoints::ApiDoc::openapi())
                .config(swagger_config),
        )
        .merge(endpoints::app_router())
        .with_state(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], API_PORT));
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    tracing::info!("Webserver running on {}", addr);

    if let Err(err) = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    {
        tracing::error!("Server error: {}", err);
    }
}

async fn check_endpoint(client: &Client, url: &str) -> bool {
    let target = format!("{}/health/check", url.trim_end_matches('/'));
    match client.get(&target).send().await {
        Ok(res) => res.status().is_success(),
        Err(_) => false,
    }
}

async fn health_check_worker(state: Arc<AppState>) {
    let mut interval = tokio::time::interval(Duration::from_secs(5));

    log::info!(
        "Health check endpoint: {}",
        format!(
            "{}/health/check",
            state.enc_keys_api_url.trim_end_matches('/')
        )
    );
    log::info!(
        "Health check endpoint: {}",
        format!(
            "{}/health/check",
            state.audio_gateway_url.trim_end_matches('/')
        )
    );

    loop {
        interval.tick().await;

        let enc_keys_ok = check_endpoint(&state.http_client, &state.enc_keys_api_url).await;
        state
            .enc_keys_api_health
            .store(enc_keys_ok, Ordering::Relaxed);

        let gateway_ok = check_endpoint(&state.http_client, &state.audio_gateway_url).await;
        state
            .audio_gateway_health
            .store(gateway_ok, Ordering::Relaxed);

        log::info!(
            "Health tick: enc_keys={}, gateway={}",
            enc_keys_ok,
            gateway_ok
        );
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

    let redis_conn: RedisConnection = redis_utils::connect_redis(&get_env_var(ENV_REDIS_URL)).await;
    let docker = docker_utils::connect_docker().await;

    let s3_config = S3Config::load_env();
    let s3_client = s3_utils::init_s3_client(
        &s3_config.user,
        &s3_config.password,
        &s3_config.endpoint_url,
        &s3_config.region,
        &[&s3_config.bucket]
    ).await;


    let client = Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .expect("HTTP client creation failed");


    let state = Arc::new(AppState {
        redis_conn,
        docker,
        http_client: client,
        s3_client,
        s3_config,

        streamer_dckr_img_name: get_env_var(ENV_STREAMER_DCKR_IMG_NAME),
        streamer_dckr_container_prefix: env::var(ENV_STREAMER_DCKR_CONTAINER_PREFIX)
            .or_else(|_| env::var(ENV_STREAMER_DCKR_SVC_PREFIX))
            .expect(&format!("Neither {} nor {} environment variable is set", ENV_STREAMER_DCKR_CONTAINER_PREFIX, ENV_STREAMER_DCKR_SVC_PREFIX)),
        enc_keys_api_url: get_env_var(ENV_ENC_KEYS_API_URL),
        audio_gateway_url: get_env_var(ENV_AUDIO_GATEWAY_URL),

        enc_keys_api_health: AtomicBool::new(false),
        audio_gateway_health: AtomicBool::new(false),
    });

    let server_task = tokio::spawn(start_web_server(Arc::clone(&state)));
    let worker_1 = tokio::spawn(health_check_worker(Arc::clone(&state)));

    let _ = tokio::join!(server_task, worker_1);
}
