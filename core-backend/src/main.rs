use std::{net::SocketAddr, sync::Arc};

use axum::{Router, http::StatusCode, response::IntoResponse, routing::get};
use sea_orm::{ConnectionTrait, Database, DatabaseConnection};
use tracing::info;
use utoipa::OpenApi;
use utoipa_swagger_ui::{Config, SwaggerUi};

const DEFAULT_LISTEN_ADDR: &str = "0.0.0.0:8080";
const INIT_MIGRATION_SQL: &str = include_str!("../migrations/001_init.sql");

const ENV_LISTEN_ADDR: &str = "LISTEN_ADDR";
const ENV_DATABASE_URL: &str = "DATABASE_URL";

#[derive(Clone)]
struct AppState {
    #[allow(dead_code)]
    db: Arc<DatabaseConnection>,
}

fn get_env_var(key: &str) -> String {
    std::env::var(key).unwrap_or_else(|_| panic!("{key} environment variable is not set"))
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "core_backend=info".into()),
        )
        .init();

    let listen_addr: SocketAddr = std::env::var(ENV_LISTEN_ADDR)
        .unwrap_or_else(|_| DEFAULT_LISTEN_ADDR.to_string())
        .parse()
        .expect("LISTEN_ADDR must be a valid socket address");

    let database_url = get_env_var(ENV_DATABASE_URL);
    let db = Database::connect(&database_url)
        .await
        .expect("failed to connect to postgres");

    db.execute_unprepared(INIT_MIGRATION_SQL)
        .await
        .expect("failed to apply database migrations");
    info!("database migrations applied");

    let state = AppState { db: Arc::new(db) };
    let app = build_router(state);

    info!(%listen_addr, "starting core-backend");

    let listener = tokio::net::TcpListener::bind(listen_addr)
        .await
        .expect("failed to bind TCP listener");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("server error");
}

#[derive(OpenApi)]
#[openapi(
    paths(health_check),
    tags(
        (name = "Health", description = "Service health endpoints"),
    )
)]
struct ApiDoc;

fn build_router(state: AppState) -> Router {
    let swagger_config = Config::new(["/api-doc/openapi.json"])
        .use_base_layout()
        .deep_linking(true);

    Router::new()
        .merge(
            SwaggerUi::new("/swagger-ui")
                .url("/api-doc/openapi.json", ApiDoc::openapi())
                .config(swagger_config),
        )
        .route("/health/check", get(health_check))
        .with_state(state)
}

#[utoipa::path(
    get,
    path = "/health/check",
    responses(
        (status = OK, body = String, description = "Service is healthy")
    ),
    tag = "Health",
    summary = "Health check",
)]
async fn health_check() -> impl IntoResponse {
    (StatusCode::OK, "ok")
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
