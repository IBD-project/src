pub mod health;
pub mod streams;

use std::sync::Arc;

use axum::{Router, routing::get};
use sea_orm::DatabaseConnection;

use crate::utils::s3_utils::S3Reader;

/// Shared application state injected into Axum handlers.
#[derive(Clone)]
pub struct AppState {
    pub db: DatabaseConnection,
    pub s3: S3Reader,
    pub live_window_segments: u64,
    pub max_dvr_range_secs: i64,
}

/// Builds the HTTP route tree for health checks and HLS playback endpoints.
pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/health/check", get(health::health_check))
        .route(
            "/streams/{stream_id}/live.m3u8",
            get(streams::get_live_playlist),
        )
        .route(
            "/streams/{stream_id}/dvr.m3u8",
            get(streams::get_dvr_playlist),
        )
        .route(
            "/streams/{stream_id}/segments",
            get(streams::list_stream_segments),
        )
        .route(
            "/streams/{stream_id}/{object_name}",
            get(streams::get_stream_object),
        )
}
