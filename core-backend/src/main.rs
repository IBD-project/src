use std::{net::SocketAddr, sync::Arc};

use axum::{Router, http::StatusCode, response::IntoResponse, routing::{get, post}};
use serde::Serialize;
use sea_orm::{ConnectionTrait, Database, DatabaseConnection};
use tracing::info;
use utoipa::{OpenApi, ToResponse, ToSchema};
use utoipa_swagger_ui::{Config, SwaggerUi};

pub mod dto;
pub mod endpoints;
pub mod models;
pub mod utils;

use utils::db_utils::PageSize;

use endpoints::streamers::{
    create::{__path_create_streamer, create_streamer},
    delete::{__path_delete_streamer, delete_streamer},
    read::{__path_get_streamer, __path_list_streamers, get_streamer, list_streamers},
    update::{__path_update_streamer, update_streamer},
};

const DEFAULT_LISTEN_ADDR: &str = "0.0.0.0:8080";
const INIT_MIGRATION_SQL: &str = include_str!("../migrations/001_init.sql");

const ENV_LISTEN_ADDR: &str = "LISTEN_ADDR";
const ENV_DATABASE_URL: &str = "DATABASE_URL";

#[derive(Clone)]
pub struct AppState {
    pub db: Arc<DatabaseConnection>,
}

#[derive(Serialize, ToResponse, ToSchema)]
pub struct ErrResponse {
    pub err: String,
}

impl ErrResponse {
    pub fn new(err: impl Into<String>) -> Self {
        Self { err: err.into() }
    }
}

#[derive(Serialize, ToResponse, ToSchema)]
pub struct MsgResponse {
    pub msg: String,
}

impl MsgResponse {
    pub fn new(msg: impl Into<String>) -> Self {
        Self { msg: msg.into() }
    }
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
    paths(
        health_check,
        create_streamer,
        list_streamers,
        get_streamer,
        update_streamer,
        delete_streamer,
    ),
    components(schemas(PageSize)),
    tags(
        (name = "Health", description = "Service health endpoints"),
        (name = "Streamers", description = "Streamer CRUD endpoints"),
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
        .route("/streamers", post(create_streamer).get(list_streamers))
        .route(
            "/streamers/{id}",
            get(get_streamer)
                .patch(update_streamer)
                .delete(delete_streamer),
        )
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
