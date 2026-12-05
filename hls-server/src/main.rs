mod endpoints;
mod models;
mod routes;
mod utils;

use std::{net::SocketAddr, sync::Arc};

use axum::Router;
use sea_orm::Database;
use tower_http::cors::CorsLayer;
use tracing::info;
use utoipa::{OpenApi, ToSchema, ToResponse};
use utoipa_swagger_ui::{Config as SwaggerConfig, SwaggerUi};
use serde::Serialize;


use crate::{endpoints::ApiDoc, routes::AppState, utils::s3_utils::S3Reader};

const DEFAULT_LISTEN_ADDR: &str = "0.0.0.0:8082";
const DEFAULT_S3_ENDPOINT: &str = "http://localhost:9000";
const DEFAULT_S3_BUCKET: &str = "real-time-streams";
const DEFAULT_S3_REGION: &str = "us-east-1";
const DEFAULT_LIVE_WINDOW_SEGMENTS: u64 = 10;
const MIN_LIVE_WINDOW_SEGMENTS: u64 = 3;
const DEFAULT_MAX_DVR_RANGE_SECONDS: i64 = 86_400;

const ENV_LISTEN_ADDR: &str = "LISTEN_ADDR";
const ENV_DATABASE_URL: &str = "DATABASE_URL";
const ENV_S3_ENDPOINT: &str = "S3_ENDPOINT";
const ENV_S3_BUCKET: &str = "S3_BUCKET";
const ENV_S3_ACCESS_KEY: &str = "S3_ACCESS_KEY";
const ENV_S3_SECRET_KEY: &str = "S3_SECRET_KEY";
const ENV_S3_REGION: &str = "S3_REGION";
const ENV_LIVE_WINDOW_SEGMENTS: &str = "LIVE_WINDOW_SEGMENTS";
const ENV_MAX_DVR_RANGE_SECONDS: &str = "MAX_DVR_RANGE_SECONDS";

#[derive(Serialize, ToResponse, ToSchema)]
pub struct MsgResponse {
    pub msg: String,
}

impl MsgResponse {
    pub fn from(msg: &str) -> Self {
        Self {
            msg: msg.into()
        }
    }
}

struct ServiceConfig {
    listen_addr: SocketAddr,
    database_url: String,
    s3_endpoint: String,
    s3_bucket: String,
    s3_access_key: String,
    s3_secret_key: String,
    s3_region: String,
    live_window_segments: u64,
    max_dvr_range_secs: i64,
}

fn get_env_var(key: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| panic!("{key} environment variable is not set"))
}

fn get_env_or(key: &str, default: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| default.to_string())
}

impl ServiceConfig {
    fn from_env() -> Self {
        let listen_addr: SocketAddr = get_env_or(ENV_LISTEN_ADDR, DEFAULT_LISTEN_ADDR)
            .parse()
            .expect("LISTEN_ADDR must be a valid socket address");

        let live_window_segments: u64 = std::env::var(ENV_LIVE_WINDOW_SEGMENTS)
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(DEFAULT_LIVE_WINDOW_SEGMENTS)
            .max(MIN_LIVE_WINDOW_SEGMENTS);

        let max_dvr_range_secs: i64 = std::env::var(ENV_MAX_DVR_RANGE_SECONDS)
            .ok()
            .and_then(|v| v.parse().ok())
            .filter(|&v| v > 0)
            .unwrap_or(DEFAULT_MAX_DVR_RANGE_SECONDS);

        Self {
            listen_addr,
            database_url: get_env_var(ENV_DATABASE_URL),
            s3_endpoint: get_env_or(ENV_S3_ENDPOINT, DEFAULT_S3_ENDPOINT),
            s3_bucket: get_env_or(ENV_S3_BUCKET, DEFAULT_S3_BUCKET),
            s3_access_key: get_env_var(ENV_S3_ACCESS_KEY),
            s3_secret_key: get_env_var(ENV_S3_SECRET_KEY),
            s3_region: get_env_or(ENV_S3_REGION, DEFAULT_S3_REGION),
            live_window_segments,
            max_dvr_range_secs,
        }
    }
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "hls_server=info".into()),
        )
        .init();

    let config = ServiceConfig::from_env();
    let db = Database::connect(&config.database_url)
        .await
        .expect("failed to connect to postgres");

    let s3 = S3Reader::new(
        &config.s3_endpoint,
        config.s3_bucket.clone(),
        &config.s3_access_key,
        &config.s3_secret_key,
        &config.s3_region,
    );

    let state = Arc::new(AppState {
        db,
        s3,
        live_window_segments: config.live_window_segments,
        max_dvr_range_secs: config.max_dvr_range_secs,
    });

    let app = build_router(state);
    info!(listen_addr = %config.listen_addr, "starting hls-server");

    let listener = tokio::net::TcpListener::bind(config.listen_addr)
        .await
        .expect("failed to bind TCP listener");

    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await
    .expect("server error");
}

fn build_router(state: Arc<AppState>) -> Router {
    let swagger_config = SwaggerConfig::new(["/api-doc/openapi.json"])
        .use_base_layout()
        .deep_linking(true);

    Router::new()
        .merge(
            SwaggerUi::new("/swagger-ui")
                .url("/api-doc/openapi.json", ApiDoc::openapi())
                .config(swagger_config),
        )
        .merge(routes::router())
        .layer(CorsLayer::permissive())
        .with_state(state)
}

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("failed to install Ctrl+C handler");
    };

    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to install SIGTERM handler")
            .recv()
            .await;
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }

    info!("shutdown signal received");
}
