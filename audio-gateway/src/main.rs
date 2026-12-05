mod packet;

use std::{net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    Router,
    Json,
    extract::{
        State,
        ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade, close_code},
    },
    http::StatusCode,
    response::IntoResponse,
    routing::get,
};
use rdkafka::{
    config::ClientConfig,
    producer::{FutureProducer, FutureRecord},
};
use tracing::{error, info, warn};
use utoipa::{OpenApi, ToSchema, ToResponse};
use utoipa_swagger_ui::{Config, SwaggerUi};
use serde::Serialize;
use std::sync::LazyLock;
use crate::packet::PacketHeader;

const KAFKA_CONN_TIMEOUT_MS: &str = "5000";
const KAFKA_CONN_BACKOFF_MS: &str = "500";
const KAFKA_CONN_BACKOFF_MAX_MS: &str = "10000";

const DEFAULT_API_PORT: &str = "8080";
const ENV_API_PORT: &str = "API_PORT";
const DEFAULT_KAFKA_BROKERS: &str = "localhost:9092";
const DEFAULT_KAFKA_TOPIC: &str = "audio-streams";
const KAFKA_DELIVERY_TIMEOUT: Duration = Duration::from_secs(5);

pub static API_PORT: LazyLock<u16> = LazyLock::new(|| {
    std::env::var(ENV_API_PORT)
        .unwrap_or_else(|_| DEFAULT_API_PORT.to_string())
        .parse()
        .expect("API PORT must be a valid port number")
});

#[derive(Clone)]
struct AppState {
    producer: FutureProducer,
    topic: Arc<str>,
}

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



#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "audio_gateway=info".into()),
        )
        .init();


    let kafka_brokers =
        std::env::var("KAFKA_BROKERS").unwrap_or_else(|_| DEFAULT_KAFKA_BROKERS.to_string());
    let kafka_topic =
        std::env::var("KAFKA_TOPIC").unwrap_or_else(|_| DEFAULT_KAFKA_TOPIC.to_string());

    let producer: FutureProducer = ClientConfig::new()
        .set("bootstrap.servers", &kafka_brokers)
        .set("socket.timeout.ms", KAFKA_CONN_TIMEOUT_MS)
        .set("reconnect.backoff.ms", KAFKA_CONN_BACKOFF_MS)
        .set("reconnect.backoff.max.ms", KAFKA_CONN_BACKOFF_MAX_MS)
        .set("message.timeout.ms", KAFKA_CONN_TIMEOUT_MS)
        .create()
        .expect("failed to create Kafka producer");

    let state = AppState {
        producer,
        topic: Arc::from(kafka_topic.as_str()),
    };

    let app = build_router(state);

    let addr = SocketAddr::from(([0, 0, 0, 0], *API_PORT));
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    tracing::info!("Webserver running on {}", addr);

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("server error");
}

#[derive(OpenApi)]
#[openapi(
    paths(health_check, audio_ingest_ws),
    tags(
        (name = "Health", description = "Service health endpoints"),
        (name = "Audio Ingest", description = "Audio stream ingestion endpoints"),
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
        .route("/audio/ingest", get(audio_ingest_ws))
        .with_state(state)
}

#[utoipa::path(
    get,
    path = "/health/check",
    responses(
        (status = OK, body = MsgResponse, description = "Service is healthy")
    ),
    tag = "Health",
    summary = "Health check",
)]
async fn health_check() -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(MsgResponse {
            msg: "Server is up and running".into()
        })
    )
}

#[utoipa::path(
    get,
    path = "/audio/ingest",
    responses(
        (status = SWITCHING_PROTOCOLS, description = "Switching Protocols to WebSocket")
    ),
    tag = "Audio Ingest",
    summary = "Ingest streamer audio packets",
    description = "WebSocket endpoint accepting binary frames in `[streamer_id 16 B UUID][session_id 16 B UUID][session_start i64 LE][session_seq u64 LE][start_timestamp i64 LE][WebM bytes]` format and publishing them to Kafka.",
)]
async fn audio_ingest_ws(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ingest_socket(socket, state))
}

async fn handle_ingest_socket(mut socket: WebSocket, state: AppState) {
    while let Some(msg_result) = socket.recv().await {
        let msg = match msg_result {
            Ok(m) => m,
            Err(err) => {
                warn!(%err, "websocket receive error");
                break;
            }
        };

        match msg {
            Message::Binary(payload) => {
                let header = match PacketHeader::parse(&payload) {
                    Ok(h) => h,
                    Err(err) => {
                        warn!(%err, "invalid audio packet received");
                        let _ = socket
                            .send(Message::Close(Some(CloseFrame {
                                code: close_code::UNSUPPORTED,
                                reason: err.to_string().into(),
                            })))
                            .await;
                        break;
                    }
                };

                let record = FutureRecord::to(&state.topic)
                    .key(header.streamer_id.as_slice())
                    .payload(payload.as_ref());

                if let Err((err, _)) = state.producer.send(record, KAFKA_DELIVERY_TIMEOUT).await {
                    error!(%err, seq = header.session_seq, "failed to produce audio packet to kafka");
                    let _ = socket
                        .send(Message::Close(Some(CloseFrame {
                            code: close_code::ERROR,
                            reason: "kafka publish failed".into(),
                        })))
                        .await;
                    break;
                }
            }
            Message::Text(_) => {
                warn!("unexpected text frame on /audio/ingest");
                let _ = socket
                    .send(Message::Close(Some(CloseFrame {
                        code: close_code::UNSUPPORTED,
                        reason: "binary frames only".into(),
                    })))
                    .await;
                break;
            }
            Message::Close(_) => break,
            Message::Ping(_) | Message::Pong(_) => {}
        }
    }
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
