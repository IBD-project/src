use std::net::SocketAddr;

use axum::{
    extract::{ConnectInfo, MatchedPath},
    http::{Method, StatusCode},
    response::IntoResponse,
};
use tracing::debug;

/// Liveness and readiness endpoint for container health checks.
#[utoipa::path(
    get,
    path = "/health/check",
    responses(
        (status = OK, body = String, description = "Service is healthy")
    ),
    tag = "Health",
    summary = "Health check",
)]
pub async fn health_check(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: MatchedPath,
) -> impl IntoResponse {
    debug!(%addr, %method, path = matched_path.as_str(), "health check");
    (StatusCode::OK, "ok")
}
