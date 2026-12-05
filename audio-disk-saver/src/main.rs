mod models;
mod packet;
mod remux;
mod storage;
mod window;

use std::{
    collections::{HashMap, HashSet},
    net::SocketAddr,
    time::{Duration, Instant},
};

use axum::{Router, http::StatusCode, response::IntoResponse, routing::get};
use rdkafka::{
    Message, TopicPartitionList,
    config::ClientConfig,
    consumer::{CommitMode, Consumer, StreamConsumer},
};
use sea_orm::Database;
use tracing::{error, info, warn};
use uuid::Uuid;
use std::sync::LazyLock;

use crate::{
    packet::PacketHeader,
    remux::{OpusPacket, build_init_segment, build_media_segment, demux_webm_opus, total_duration_ms},
    storage::{S3Store, SegmentIndex, StreamSeqState},
    window::{ClosedWindow, WindowManager},
};


const DEFAULT_KAFKA_BROKERS: &str = "localhost:9092";
const DEFAULT_KAFKA_TOPIC: &str = "audio-streams";
const DEFAULT_KAFKA_GROUP_ID: &str = "audio-disk-saver";
const DEFAULT_S3_ENDPOINT: &str = "http://localhost:9000";
const DEFAULT_S3_BUCKET: &str = "real-time-streams";
const DEFAULT_S3_REGION: &str = "us-east-1";
const DEFAULT_IDLE_TIMEOUT_MS: u64 = 2500;
const IDLE_TICK_INTERVAL: Duration = Duration::from_millis(250);

const DEFAULT_API_PORT: &str = "8080";
const ENV_API_PORT: &str = "API_PORT";

pub static API_PORT: LazyLock<u16> = LazyLock::new(|| {
    std::env::var(ENV_API_PORT)
        .unwrap_or_else(|_| DEFAULT_API_PORT.to_string())
        .parse()
        .expect("API PORT must be a valid port number")
});


struct Config {
    kafka_brokers: String,
    kafka_topic: String,
    kafka_group_id: String,
    database_url: String,
    s3_endpoint: String,
    s3_bucket: String,
    s3_access_key: String,
    s3_secret_key: String,
    s3_region: String,
    idle_timeout: Duration,
}

impl Config {
    fn from_env() -> Self {
        let idle_timeout_ms: u64 = std::env::var("IDLE_TIMEOUT_MS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(DEFAULT_IDLE_TIMEOUT_MS);

        Self {
            kafka_brokers: std::env::var("KAFKA_BROKERS")
                .unwrap_or_else(|_| DEFAULT_KAFKA_BROKERS.to_string()),
            kafka_topic: std::env::var("KAFKA_TOPIC")
                .unwrap_or_else(|_| DEFAULT_KAFKA_TOPIC.to_string()),
            kafka_group_id: std::env::var("KAFKA_GROUP_ID")
                .unwrap_or_else(|_| DEFAULT_KAFKA_GROUP_ID.to_string()),
            database_url: std::env::var("DATABASE_URL")
                .expect("DATABASE_URL environment variable must be set"),
            s3_endpoint: std::env::var("S3_ENDPOINT")
                .unwrap_or_else(|_| DEFAULT_S3_ENDPOINT.to_string()),
            s3_bucket: std::env::var("S3_BUCKET")
                .unwrap_or_else(|_| DEFAULT_S3_BUCKET.to_string()),
            s3_access_key: std::env::var("S3_ACCESS_KEY")
                .expect("S3_ACCESS_KEY environment variable must be set"),
            s3_secret_key: std::env::var("S3_SECRET_KEY")
                .expect("S3_SECRET_KEY environment variable must be set"),
            s3_region: std::env::var("S3_REGION")
                .unwrap_or_else(|_| DEFAULT_S3_REGION.to_string()),
            idle_timeout: Duration::from_millis(idle_timeout_ms),
        }
    }
}

struct PipelineState {
    s3: S3Store,
    index: SegmentIndex,
    stream_seqs: HashMap<Uuid, StreamSeqState>,
    uploaded_inits: HashSet<(Uuid, Uuid)>,
    max_persisted_offsets: HashMap<i32, i64>,
}

impl PipelineState {
    async fn persist_window(&mut self, window: ClosedWindow) -> Result<(), String> {
        let mut all_packets: Vec<OpusPacket> = Vec::new();
        let mut opus_head: Option<Vec<u8>> = None;

        for chunk in &window.chunks {
            let demuxed = demux_webm_opus(&chunk.webm_bytes).map_err(|e| e.to_string())?;
            if opus_head.is_none() {
                opus_head = Some(demuxed.opus_head);
            }
            all_packets.extend(demuxed.packets);
        }

        let opus_head = opus_head.ok_or_else(|| "closed window had no chunks".to_string())?;
        let duration_ms = total_duration_ms(&all_packets);

        let seq_state = match self.stream_seqs.get(&window.stream_id).copied() {
            Some(s) => s,
            None => {
                let loaded = self
                    .index
                    .load_stream_state(window.stream_id)
                    .await
                    .map_err(|e| e.to_string())?;
                self.stream_seqs.insert(window.stream_id, loaded);
                loaded
            }
        };

        let media_seq = seq_state.next_media_seq;
        let discontinuity_seq = if window.discontinuity {
            seq_state.discontinuity_seq + 1
        } else {
            seq_state.discontinuity_seq
        };

        let init_key = format!("stream-{}/init-{}.mp4", window.stream_id, window.session_start);
        let s3_key = format!("stream-{}/{}.m4s", window.stream_id, window.segment_start);

        if window.is_first_in_session
            || !self
                .uploaded_inits
                .contains(&(window.stream_id, window.session_id))
        {
            let init_bytes = build_init_segment(&opus_head).map_err(|e| e.to_string())?;
            self.s3
                .put_object(&init_key, init_bytes, "video/mp4")
                .await
                .map_err(|e| e.to_string())?;
            self.uploaded_inits
                .insert((window.stream_id, window.session_id));
        }

        let seg_seq_u32 = (media_seq as u32).saturating_add(1);
        let seg_bytes = build_media_segment(seg_seq_u32, window.segment_start, &all_packets);
        self.s3
            .put_object(&s3_key, seg_bytes, "video/iso.segment")
            .await
            .map_err(|e| e.to_string())?;

        self.index
            .upsert_segment(
                window.stream_id,
                window.segment_start,
                duration_ms,
                media_seq,
                window.discontinuity,
                discontinuity_seq,
                s3_key.clone(),
                init_key,
            )
            .await
            .map_err(|e| e.to_string())?;

        self.stream_seqs.insert(
            window.stream_id,
            StreamSeqState {
                next_media_seq: media_seq + 1,
                discontinuity_seq,
            },
        );

        for chunk in &window.chunks {
            self.max_persisted_offsets
                .entry(chunk.kafka_partition)
                .and_modify(|m| *m = (*m).max(chunk.kafka_offset))
                .or_insert(chunk.kafka_offset);
        }

        info!(
            stream_id = %window.stream_id,
            start_ts = window.segment_start,
            media_seq,
            duration_ms,
            discontinuity = window.discontinuity,
            %s3_key,
            "persisted HLS segment"
        );
        Ok(())
    }

    fn commit_safe_offsets(
        &self,
        consumer: &StreamConsumer,
        topic: &str,
        window_mgr: &WindowManager,
    ) {
        let min_open = window_mgr.min_open_offsets();
        let mut tpl = TopicPartitionList::new();
        let mut has_entries = false;

        for (&partition, &max_persisted) in &self.max_persisted_offsets {
            let safe_next = match min_open.get(&partition) {
                Some(&open_off) => open_off.min(max_persisted + 1),
                None => max_persisted + 1,
            };
            if let Err(err) = tpl.add_partition_offset(topic, partition, rdkafka::Offset::Offset(safe_next)) {
                warn!(%err, partition, "failed to add partition offset to commit list");
                continue;
            }
            has_entries = true;
        }

        if has_entries {
            if let Err(err) = consumer.commit(&tpl, CommitMode::Async) {
                warn!(%err, "failed to commit kafka offsets");
            }
        }
    }
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "audio_disk_saver=info".into()),
        )
        .init();

    let cfg = Config::from_env();

    let db = Database::connect(&cfg.database_url)
        .await
        .expect("failed to connect to postgres");
    let s3 = S3Store::new(
        &cfg.s3_endpoint,
        cfg.s3_bucket.clone(),
        &cfg.s3_access_key,
        &cfg.s3_secret_key,
        &cfg.s3_region,
    );
    s3.ensure_bucket()
        .await
        .expect("failed to ensure S3 bucket exists");

    let consumer: StreamConsumer = ClientConfig::new()
        .set("bootstrap.servers", &cfg.kafka_brokers)
        .set("group.id", &cfg.kafka_group_id)
        .set("enable.auto.commit", "false")
        .set("auto.offset.reset", "earliest")
        .create()
        .expect("failed to create Kafka consumer");
    consumer
        .subscribe(&[&cfg.kafka_topic])
        .expect("failed to subscribe to Kafka topic");

    let app = Router::new().route("/health/check", get(health_check));
    let addr = SocketAddr::from(([0, 0, 0, 0], *API_PORT));
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    tracing::info!("Webserver running on {}", addr);
    tokio::spawn(async move {
        if let Err(err) = axum::serve(listener, app).await {
            error!(%err, "health-check server error");
        }
    });

    info!(
        kafka_brokers = %cfg.kafka_brokers,
        kafka_topic = %cfg.kafka_topic,
        kafka_group_id = %cfg.kafka_group_id,
        s3_bucket = %cfg.s3_bucket,
        "starting audio-disk-saver"
    );

    let mut window_mgr = WindowManager::new(cfg.idle_timeout);
    let mut pipeline = PipelineState {
        s3,
        index: SegmentIndex::new(db),
        stream_seqs: HashMap::new(),
        uploaded_inits: HashSet::new(),
        max_persisted_offsets: HashMap::new(),
    };

    let mut idle_tick = tokio::time::interval(IDLE_TICK_INTERVAL);
    let shutdown = shutdown_signal();
    tokio::pin!(shutdown);

    loop {
        tokio::select! {
            _ = &mut shutdown => {
                info!("flushing open windows before shutdown");
                for win in window_mgr.flush_all() {
                    if let Err(err) = pipeline.persist_window(win).await {
                        error!(%err, "failed to persist window on shutdown");
                    }
                }
                pipeline.commit_safe_offsets(&consumer, &cfg.kafka_topic, &window_mgr);
                break;
            }
            _ = idle_tick.tick() => {
                let closed = window_mgr.flush_idle(Instant::now());
                if !closed.is_empty() {
                    for win in closed {
                        if let Err(err) = pipeline.persist_window(win).await {
                            error!(%err, "failed to persist idle window");
                        }
                    }
                    pipeline.commit_safe_offsets(&consumer, &cfg.kafka_topic, &window_mgr);
                }
            }
            msg_res = consumer.recv() => {
                match msg_res {
                    Err(err) => warn!(%err, "kafka receive error"),
                    Ok(msg) => {
                        let Some(payload) = msg.payload() else {
                            warn!(partition = msg.partition(), offset = msg.offset(), "empty kafka message");
                            continue;
                        };
                        let (header, webm_bytes) = match PacketHeader::parse(payload) {
                            Ok(parsed) => parsed,
                            Err(err) => {
                                warn!(%err, partition = msg.partition(), offset = msg.offset(), "invalid packet header");
                                continue;
                            }
                        };

                        let outcome = window_mgr.ingest(
                            header,
                            webm_bytes.to_vec(),
                            msg.partition(),
                            msg.offset(),
                            Instant::now(),
                        );
                        if outcome.dropped_late {
                            warn!(stream_id = %header.streamer_id, seq = header.session_seq, "dropped late packet");
                        }
                        if !outcome.closed.is_empty() {
                            for win in outcome.closed {
                                if let Err(err) = pipeline.persist_window(win).await {
                                    error!(%err, "failed to persist closed window");
                                }
                            }
                            pipeline.commit_safe_offsets(&consumer, &cfg.kafka_topic, &window_mgr);
                        }
                    }
                }
            }
        }
    }
}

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
