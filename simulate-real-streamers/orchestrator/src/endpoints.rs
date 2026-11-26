use axum::{
    Router,
    body::Body,
    extract::{ConnectInfo, Json, Path, Query, Multipart, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    response::sse::{Event, KeepAlive, Sse},
    routing::{get, delete},
};
use bollard::container::LogOutput;
use bollard::query_parameters::LogsOptions;
use futures_util::{Stream, StreamExt};
use std::{net::SocketAddr, os::raw};
use std::{convert::Infallible, sync::Arc};

use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;
use std::path::Path as FilePath;
use utoipa::{OpenApi, ToResponse, ToSchema, IntoParams};
use uuid::Uuid;

use crate::{AppState, AudioOptionsResponse, ChannelCount, ErrResponse, MsgResponse, SampleRate};
use crate::s3_utils;
use crate::utils::{docker_utils, redis_utils};

#[derive(Serialize, ToResponse, ToSchema)]
pub struct HealthStatusResponse {
    pub enc_keys_api_ok: bool,
    pub audio_gateway_ok: bool,
    pub message: String,
}

#[derive(Serialize, ToResponse, ToSchema)]
pub struct HealthCheckResponse {
    pub err: String,
    pub enc_keys_api_ok: bool,
    pub enc_keys_base_url: String,
    pub audio_gateway_ok: bool,
    pub audio_gateway_base_url: String,
}

#[derive(Serialize, Deserialize, Clone, ToSchema, Debug)]
#[serde(deny_unknown_fields)]
pub struct CreateAudioStreamerRequest {
    streamer_id: Uuid,
    audio_config: Option<redis_utils::AudioConfig>
}

pub fn app_router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/health/check", get(health_check))
        .route("/health/check/stream-relay", get(stream_relay_health_check))
        .route("/audio/options", get(get_audio_options))
        .route(
            "/audio-streamers",
            get(get_all_streamer_status)
                .post(create_simulated_streamer)
                .delete(delete_all_simulated_streamers),
        )
        .route("/audio-streamers/{id}", delete(delete_simulated_streamer))
        .route("/audio-streamers/{id}/config", get(get_streamer_audio_config))
        .route("/audio-streamers/{id}/logs", get(stream_service_logs_sse))
        .route("/audio",  get(download_audio_handler).post(upload_audio_handler))
        .route("/audio/list",  get(list_audio_entries))

}

#[derive(OpenApi)]
#[openapi(
    tags(
        (name = "Health Check", description = "Service health check"),
        (name = "Settings", description = "Application settings"),
        (name = "Audio Streamers", description = "Simulated audio streamers management"),
        (name = "Audio Storage", description = "Audio File System"),
    ),
    paths(
        health_check,
        stream_relay_health_check,
        get_audio_options,
        create_simulated_streamer,
        get_all_streamer_status,
        get_streamer_audio_config,
        delete_simulated_streamer,
        delete_all_simulated_streamers,
        stream_service_logs_sse,
        upload_audio_handler,
        download_audio_handler,
        list_audio_entries,
    ),
    components(
        schemas(PageSize)
    ),
)]
pub struct ApiDoc;

#[utoipa::path(
    get,
    path = "/health/check",
    responses(
        (status = StatusCode::OK, body = MsgResponse, description = "Return status of "),
    ),
    tag = "Health Check",
    summary = "Health Check",
    description = "Health Check",
)]
async fn health_check(State(_state): State<Arc<AppState>>) -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(MsgResponse {
            msg: "Server is up and running".into()
        })
    )
}


#[utoipa::path(
    get,
    path = "/health/check/stream-relay",
    responses(
        (status = StatusCode::OK, body = HealthStatusResponse, description = "Get stream relay services health checks"),
    ),
    tag = "Health Check",
    summary = "Health Check",
    description = "Checks status flags updated by the background monitor worker for external services",
)]
async fn stream_relay_health_check(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let enc_keys_ok = state.enc_keys_api_health.load(Ordering::Relaxed);
    let gateway_ok = state.audio_gateway_health.load(Ordering::Relaxed);

    (
        StatusCode::OK,
        Json(HealthCheckResponse {
            err: "Downstream health check failed".into(),
            enc_keys_api_ok: enc_keys_ok,
            enc_keys_base_url: state.enc_keys_api_url.clone(),
            audio_gateway_ok: gateway_ok,
            audio_gateway_base_url: state.audio_gateway_url.clone(),
        })
    )
}

#[utoipa::path(
    get,
    path = "/audio/options",
    responses(
        (status = StatusCode::OK, body = AudioOptionsResponse, description = "Get supported audio options"),
    ),
    tag = "Settings",
    summary = "Get supported audio options",
)]
async fn get_audio_options(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    State(_state): State<Arc<AppState>>,
) -> impl IntoResponse {
    log::info!(
        "Request from {}: {} {}",
        addr,
        method,
        matched_path.as_str(),
    );

    Json(AudioOptionsResponse::default())
}

#[utoipa::path(
    get,
    path = "/audio-streamers",
    responses(
        (status = StatusCode::OK, body = [docker_utils::ListAudioStreamer], description = "Get all audio streamer status"),
        (status = StatusCode::INTERNAL_SERVER_ERROR, description = "An error occured"),
    ),
    tag = "Audio Streamers",
    summary = "Get status of all audio streamers",
)]
async fn get_all_streamer_status(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    log::info!(
        "Request from {}: {} {}",
        addr,
        method,
        matched_path.as_str(),
    );

    match docker_utils::list_status_simulated_streamers(
        &state.docker,
        &state.streamer_dckr_container_prefix,
    )
    .await
    {
        Ok(streamers) => (StatusCode::OK, Json(streamers)).into_response(),
        Err(err) => {
            log::error!("Internal error occured: {}", err);
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}



#[utoipa::path(
    get,
    path = "/audio-streamers/{id}/config",
    responses(
        (status = StatusCode::OK, description = "Successfully retrieved audio streamer audio config"),
        (status = StatusCode::INTERNAL_SERVER_ERROR, description = "An error occured"),
    ),
    tag = "Audio Streamers",
    summary = "Retrieve audio streamer audio config",
)]
async fn get_streamer_audio_config(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    State(state): State<Arc<AppState>>,
    Path(id): Path<Uuid>,
) -> impl IntoResponse {
    log::info!(
        "Request from {}: {} {}",
        addr,
        method,
        matched_path.as_str(),
    );

    match redis_utils::get_streamer_audio_config(
        state.redis_conn.clone(),
        &id
    ).await
    {
        Ok(Some(config)) => (StatusCode::OK, Json(config)).into_response(),
        Ok(None) => StatusCode::NOT_FOUND.into_response(),
        Err(err) => {
            log::error!("Failed to retrieve in-memory audio config due to: {}", err);
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}



#[utoipa::path(
    post,
    path = "/audio-streamers",
    responses(
        (status = StatusCode::CREATED, body = MsgResponse, description = "Successfully created a simulated audio streamer"),
        (status = StatusCode::NOT_FOUND, body = ErrResponse, description = "No in-memory audio config was created for this audio streamer"),
        (status = StatusCode::INTERNAL_SERVER_ERROR, description = "An error occured"),
    ),
    tag = "Audio Streamers",
    summary = "Create a simulated audio streamer",
)]
async fn create_simulated_streamer(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    State(state): State<Arc<AppState>>,
    Json(payload): Json<CreateAudioStreamerRequest>,
) -> impl IntoResponse {
    log::info!(
        "Request from {}: {} {} | payload: {:?}",
        addr,
        method,
        matched_path.as_str(),
        &payload
    );


    if let Some(audio_config) = payload.audio_config {
        match redis_utils::create_streamer_audio_config(
            state.redis_conn.clone(),
            &payload.streamer_id,
            &audio_config,
        ).await {
            Ok(()) => {
                log::info!("Audio config successfully created for audio streamer: {}", payload.streamer_id);
            },
            Err(redis_utils::CreateConfigError::AlreadyExists) => {
                log::error!("Conflict: Audio config already exists for audio streamer: {}", payload.streamer_id);
                return (
                    StatusCode::BAD_REQUEST,
                    Json(ErrResponse::from("Audio config for targeted audio streamer was already provisioned and cannot be overwritten"))
                ).into_response(); 
            },
            Err(redis_utils::CreateConfigError::Serialization(e)) => {
                log::error!("Payload serialization failed: {}", e);
                return (
                    StatusCode::BAD_REQUEST,
                    Json(ErrResponse::from("Failed to serialize audio streamer audio config JSON"))
                ).into_response(); 
            },
            Err(redis_utils::CreateConfigError::Redis(e)) => {
                log::error!("Redis storage failure: {}", e);
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
        }
    };



    let audio_config = match redis_utils::get_streamer_audio_config(
        state.redis_conn.clone(),
        &payload.streamer_id
    ).await
    {
        Ok(Some(config)) => config,
        Ok(None) => {
            return (
                StatusCode::NOT_FOUND,
                Json(ErrResponse::from("No in-memory audio config was created for this audio streamer"))
            ).into_response();
        },
        Err(err) => {
            log::error!("Failed to retrieve in-memory audio streamer config due to: {}", err);
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
    };

    match docker_utils::launch_container(
        &state.docker,
        &state.streamer_dckr_img_name,
        &state.streamer_dckr_container_prefix,
        
        payload.streamer_id,
        audio_config.sample_rate as u32,
        audio_config.num_channels as u8,
        audio_config.chunk_seconds,
        &state.enc_keys_api_url,
        &state.audio_gateway_url,

        &audio_config.s3_audio_key,
    )
    .await
    {
        Ok(container_name) => (
            StatusCode::CREATED,
            Json(MsgResponse {
                msg: format!("container '{}' was successfully created", container_name),
            }),
        )
            .into_response(),
        Err(err) => {
            log::error!("Failed to create container due to: {}", err);
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}


#[utoipa::path(
    delete,
    path = "/audio-streamers/{id}",
    params(
        ("id" = Uuid, Path, description = "Simulated audio streamer UUID")
    ),
    responses(
        (status = StatusCode::OK, description = "Successfully deleted target service"),
        (status = StatusCode::NOT_FOUND, description = "Target service not found"),
        (status = StatusCode::INTERNAL_SERVER_ERROR, description = "An error occured"),
    ),
    tag = "Audio Streamers",
    summary = "Delete a simulated audio streamer",
)]
async fn delete_simulated_streamer(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    Path(id): Path<Uuid>,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    log::info!(
        "Request from {}: {} {}",
        addr,
        method,
        matched_path.as_str(),
    );

    let container_name = format!("{}-{}", &state.streamer_dckr_container_prefix, id);

    match docker_utils::delete_container(&state.docker, &state.streamer_dckr_container_prefix, id).await {
        Ok(_) => {
            log::info!("Deleted container: {}", container_name);
            StatusCode::OK
        }
        Err(bollard::errors::Error::DockerResponseServerError {
            status_code: 404, ..
        }) => {
            log::info!("Container '{}' NOT FOUND", container_name);
            StatusCode::NOT_FOUND
        }
        Err(err) => {
            log::error!(
                "Failed to delete container {} due to: {}",
                container_name, err
            );
            StatusCode::INTERNAL_SERVER_ERROR
        }
    }

}


#[utoipa::path(
    delete,
    path = "/audio-streamers",
    responses(
        (
            status = StatusCode::OK, body = [Uuid],
            description = "Successfully deleted all services (that simulate audio streamers) and return their UUID list"
        ),
        (status = StatusCode::INTERNAL_SERVER_ERROR, description = "An error occured"),
    ),
    tag = "Audio Streamers",
    summary = "Delete all simulated audio streamers",
)]
async fn delete_all_simulated_streamers(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    log::info!(
        "Request from {}: {} {}",
        addr,
        method,
        matched_path.as_str(),
    );

    match docker_utils::delete_all_containers(&state.docker, &state.streamer_dckr_container_prefix).await {
        Ok(streamers) => (StatusCode::OK, Json(streamers)).into_response(),
        Err(err) => {
            log::error!(
                "Failed to delete all services that simulate audio streamers due to: {}",
                err
            );
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

#[utoipa::path(
    get,
    path = "/audio-streamers/{id}/logs",
    params(
        ("id" = Uuid, Path, description = "Simulated audio streamer UUID")
    ),
    responses(
        (status = StatusCode::OK, description = "Server-sent events stream of service logs", content_type = "text/event-stream"),
        (status = StatusCode::INTERNAL_SERVER_ERROR, description = "An error occurred"),
    ),
    tag = "Audio Streamers",
    summary = "Stream service logs over SSE",
    description = "Streams Docker service logs for the simulated audio streamer as Server-Sent Events",
)]
pub async fn stream_service_logs_sse(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    State(state): State<Arc<AppState>>,
    Path(streamer_id): Path<Uuid>,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, (StatusCode, String)> {
    log::info!(
        "Request from {}: {} {}",
        addr,
        method,
        matched_path.as_str(),
    );

    let container_name = format!("{}-{}", state.streamer_dckr_container_prefix, streamer_id);

    let log_options = LogsOptions {
        stdout: true,
        stderr: true,
        follow: true,
        timestamps: true,
        ..Default::default()
    };

    let log_stream = state.docker.logs(&container_name, Some(log_options));

    let stream = log_stream.map(|item| match item {
        Ok(log_output) => {
            let line = match log_output {
                LogOutput::StdOut { message } => String::from_utf8_lossy(&message).to_string(),
                LogOutput::StdErr { message } => {
                    format!("[STDERR] {}", String::from_utf8_lossy(&message))
                }
                _ => String::new(),
            };
            Ok(Event::default().data(line.trim_end()))
        }
        Err(e) => Ok(Event::default()
            .event("error")
            .data(format!("Docker error: {}", e))),
    });

    Ok(Sse::new(stream).keep_alive(KeepAlive::default()))
}



#[derive(ToSchema)]
pub struct UploadAudioRequest {
    #[schema(value_type = String, format = Binary)]
    pub file: Vec<u8>,
}


#[derive(Serialize, ToResponse, ToSchema)]

struct AudioConflictResponse {
    pub msg: String,
    pub streamer_ids: Vec<Uuid>,
}

pub async fn get_running_streamers_using_audio(
    state: &AppState,
    file_name: &str,
) -> Result<Vec<Uuid>, String> {
    let streamer_ids = docker_utils::list_streamer_ids(
        &state.docker,
        &state.streamer_dckr_container_prefix,
    )
    .await?;

    let mut running_streamers = Vec::new();

    for streamer_id in streamer_ids {
        let status = docker_utils::get_streamer_status(
            &state.docker,
            &state.streamer_dckr_container_prefix,
            streamer_id,
        )
        .await?;

        if status == Some(docker_utils::ContainerStatus::Running) {
            if let Some(config) = redis_utils::get_streamer_audio_config(
                state.redis_conn.clone(),
                &streamer_id,
            )
            .await?
            {
                if config.s3_audio_key == file_name {
                    running_streamers.push(streamer_id);
                }
            }
        }
    }

    Ok(running_streamers)
}


#[utoipa::path(
    post,
    path = "/audio",
    request_body(
        content = UploadAudioRequest,
        content_type = "multipart/form-data",
        description = "Audio file to upload"
    ),
    responses(
        (status = StatusCode::CREATED, body = MsgResponse, description = "Audio file uploaded (created/replaced) successfully"),
        (status = StatusCode::CONFLICT, body = AudioConflictResponse, description = "Cannot modify this file because one or more active audio streamers are currently using it"),
        (status = StatusCode::BAD_REQUEST, body = ErrResponse, description = "Invalid or missing audio file"),
        (status = StatusCode::INTERNAL_SERVER_ERROR, description = "Internal server error occured")
    ),
    tag = "Audio Storage",
    summary = "Upload audio file",
)]
pub async fn upload_audio_handler(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    State(state): State<Arc<AppState>>,
    mut multipart: Multipart,
) -> impl IntoResponse {
    log::info!(
        "Request from {}: {} {}",
        addr,
        method,
        matched_path.as_str(),
    );

    // Actually upload file
    while let Ok(Some(field)) = multipart.next_field().await {
        let file_name = field
            .file_name()
            .map(|s| s.to_string())
            .unwrap_or_else(|| "audio_file".to_string());

        let running_streamer_ids: Vec<Uuid> = match get_running_streamers_using_audio(&state, &file_name).await {
            Ok(streamer_ids) => streamer_ids,
            Err(err) => {
                log::error!("Failed to get list of audio streamers who are already running with the target audio file: {}", err);
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
        };

        let s3_path = format!("{file_name}");
        let s3_file_already_exists: bool = match s3_utils::file_exists(&state.s3_client, &state.s3_config.bucket, &s3_path).await {
            Ok(is_file) => is_file,
            Err(err) => {
                log::error!("Failed to check S3 key existance: {}", err);
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
        };

        if !running_streamer_ids.is_empty() {
            return (
                StatusCode::CONFLICT,
                Json(AudioConflictResponse {
                    msg: format!("Cannot update file {} because one or more active audio streamers are currently using it", file_name),
                    streamer_ids: running_streamer_ids
                })
            ).into_response();
        }


        let content_type_header = field.content_type().map(|s| s.to_string());

        let data = match field.bytes().await {
            Ok(bytes) => bytes.to_vec(),
            Err(e) => {
                log::error!("Failed to read file bytes due to: {}", e);
                return (
                    StatusCode::BAD_REQUEST,
                    Json(ErrResponse {
                        err: "Failed to read file bytes".into(),
                    }),
                )
                    .into_response();
            }
        };

        if data.is_empty() {
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrResponse {
                    err: "Uploaded file is empty".to_string(),
                }),
            )
                .into_response();
        }

        let is_audio = match infer::get(&data) {
            Some(kind) => kind.matcher_type() == infer::MatcherType::Audio,
            None => {
                content_type_header
                    .as_deref()
                    .map(|ct| ct.starts_with("audio/"))
                    .unwrap_or(false)
            }
        };

        if !is_audio {
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrResponse {
                    err: "Provided file is not a valid audio format".to_string(),
                }),
            )
                .into_response();
        }


        if let Err(err) = s3_utils::upload_file(
            &state.s3_client,
            &state.s3_config.bucket,
            &s3_path,
            data,
        )
        .await
        {
            log::error!("Couldn't upload file due to: {}", err);
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }

        let msg = if s3_file_already_exists {
            format!("File {} replaced successfully", file_name)
        } else {
            format!("File {} created successfully", file_name)
        };
        return (
            StatusCode::CREATED,
            Json(MsgResponse::from(&msg))
        ).into_response();
    }

    (
        StatusCode::BAD_REQUEST,
        Json(ErrResponse {
            err: "No file provided in request".to_string(),
        }),
    )
        .into_response()
}



fn is_valid_audio_filename(name: &str) -> bool {
    if name.is_empty() || name.len() > 255 {
        return false;
    }

    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return false;
    }

    let has_safe_chars = name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.');

    if !has_safe_chars {
        return false;
    }

    let path = FilePath::new(name);
    match path.extension().and_then(|ext| ext.to_str()) {
        Some(ext) => matches!(
            ext.to_ascii_lowercase().as_str(),
            "mp3" | "wav" | "aac" | "flac" | "ogg" | "m4a" | "opus"
        ),
        None => false,
    }
}


#[derive(Deserialize, IntoParams)]
pub struct FileNameQuery {
    pub file_name: String,
}

#[utoipa::path(
    get,
    path = "/audio",
    params(FileNameQuery),
    responses(
        (
            status = StatusCode::OK,
            content_type = "audio/*",
            body = Vec<u8>,
            description = "Audio file retrieved successfully"
        ),
        (status = StatusCode::BAD_REQUEST, description = "Invalid requested file"),
    ),
    tag = "Audio Storage",
    summary = "Download audio file",
)]
pub async fn download_audio_handler(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    State(state): State<Arc<AppState>>,

    // NOTICE: a serialization error occurs if String is directly used
    Query(query): Query<FileNameQuery>,
) -> impl IntoResponse {
    log::info!(
        "Request from {}: {} {} | file_name='{}'",
        addr,
        method,
        matched_path.as_str(),
        &query.file_name
    );


    let raw_name = query.file_name.trim();

    if !is_valid_audio_filename(raw_name) {
        log::warn!("Rejected invalid or unsupported audio file name: {raw_name}");
        return (
            StatusCode::BAD_REQUEST,
            axum::Json(ErrResponse {
                err: "Invalid file name or unsupported audio extension".to_string(),
            }),
        )
            .into_response();
    }

    let s3_path = format!("{}", raw_name);

    match s3_utils::download_file(
        &state.s3_client,
        &state.s3_config.bucket,
        &s3_path,
    )
    .await
    {
        Ok(data) => {
            // Determine MIME type by extension or fallback to binary stream
            let mime_type: &str = infer::get(&data)
                .map(|kind| kind.mime_type())
                .unwrap_or("application/octet-stream");

            let mut headers = HeaderMap::new();
            if let Ok(val) = HeaderValue::from_str(&mime_type) {
                headers.insert(header::CONTENT_TYPE, val);
            }

            let disposition = format!("inline; filename=\"{}\"", raw_name);
            if let Ok(val) = HeaderValue::from_str(&disposition) {
                headers.insert(header::CONTENT_DISPOSITION, val);
            }

            headers.insert(
                header::CONTENT_LENGTH,
                HeaderValue::from(data.len()),
            );

            (StatusCode::OK, headers, Body::from(data)).into_response()
        }
        Err(err) => {
            log::error!("Couldn't download file due to: {}", err);
            StatusCode::BAD_REQUEST.into_response()
        }
    }
}




#[derive(Serialize, Debug, Clone, Copy, ToSchema)]
pub enum FileSystemType {
    Folder,
    File
}

#[derive(Serialize, Debug, Clone, ToSchema)]
pub struct FileSystemEntry {
    fs_type: FileSystemType,
    name: String
}


#[derive(Serialize, ToSchema)]
pub struct PageMetadata {
    #[schema(example = 6)]
    pub current_page: u64,

    #[schema(example = 40)]
    pub page_size: u64,

    #[schema(example = 8)]
    pub total_pages: u64,

    #[schema(example = 320)]
    pub total_items: u64,
}


#[derive(Serialize, ToSchema)]
pub struct FileSystemEntriesPage {
    pub metadata: PageMetadata,
    pub items: Vec<FileSystemEntry>,
}

#[derive(Deserialize, Debug, Clone, Copy, Default, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum PageSize {
    #[default]
    #[serde(rename = "20")]
    Twenty = 20,

    #[serde(rename = "25")]
    Fourty = 25,
    #[serde(rename = "50")]
    Fifty = 50,
    #[serde(rename = "100")]
    Hundred = 100,
}


impl PageSize {
    pub fn as_u64(&self) -> u64 {
        *self as u64
    }
}

#[derive(Deserialize, Debug, IntoParams, ToSchema)]
#[into_params(parameter_in = Query)]
pub struct PaginationQuery {
    #[schema(minimum = 1, example = 3)]
    pub page: Option<u64>,
    pub page_size: Option<PageSize>,
}



#[utoipa::path(
    get,
    path = "/audio/list",
    params(PaginationQuery),
    responses(
        (status = StatusCode::OK, body = FileSystemEntriesPage, description = "Audio entries list retrieved successfully"),
        (status = StatusCode::BAD_REQUEST, body = ErrResponse, description = "Invalid queyr params"),
        (status = StatusCode::INTERNAL_SERVER_ERROR, description = "Internal error occured")
    ),
    tag = "Audio Storage",
    summary = "List audio entries",
)]
pub async fn list_audio_entries(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    State(state): State<Arc<AppState>>,
    Query(query): Query<PaginationQuery>,
) -> impl IntoResponse {
    log::info!(
        "Request from {}: {} {} | Query: {:?}",
        addr,
        method,
        matched_path.as_str(),
        &query,
    );


    let page = query.page.unwrap_or(1);
    let page_size = query.page_size.unwrap_or_default().as_u64();

    if page == 0 || page_size == 0 {
        return (
            StatusCode::BAD_REQUEST,
           Json(ErrResponse{ err: "page and page_size must be greater than 0".to_string() } )
        ).into_response();
    }

    let prefix = "";

    let mut folders: Vec<String> = Vec::new();
    let mut files: Vec<String> = Vec::new();
    let mut continuation_token: Option<String> = None;

    // Retrieve all entries under the prefix using delimiter "/"
    loop {
        let mut req = state.s3_client
            .list_objects_v2()
            .bucket(&state.s3_config.bucket)
            .delimiter("/")
            .set_continuation_token(continuation_token);

        if !prefix.is_empty() {
            req = req.prefix(prefix);
        }

        let resp = match req
            .send()
            .await
        {
            Ok(res) => res,
            Err(err) => {
                log::error!("Failed to list objects: due to {}", err);
                return StatusCode::INTERNAL_SERVER_ERROR.into_response()
            }
        };

        // 1. Common prefixes represent subdirectories
        if let Some(common_prefixes) = resp.common_prefixes {
            for cp in common_prefixes {
                if let Some(p) = cp.prefix {
                    // Extract relative folder name
                    let relative_name = p
                        .strip_prefix(&prefix)
                        .unwrap_or(&p)
                        .trim_end_matches('/')
                        .to_string();

                    if !relative_name.is_empty() {
                        folders.push(relative_name);
                    }
                }
            }
        }

        // 2. Contents represent regular objects (files)
        if let Some(contents) = resp.contents {
            for obj in contents {
                if let Some(key) = obj.key {
                    // Ignore placeholder directory marker itself
                    if key == prefix {
                        continue;
                    }

                    let relative_name = key
                        .strip_prefix(&prefix)
                        .unwrap_or(&key)
                        .to_string();

                    if !relative_name.is_empty() {
                        files.push(relative_name);
                    }
                }
            }
        }

        if resp.is_truncated.unwrap_or(false) {
            continuation_token = resp.next_continuation_token;
        } else {
            break;
        }
    }

    // Sort folders ASC, files ASC
    folders.sort();
    files.sort();

    // Combine: directories first, then files
    let mut all_entries: Vec<FileSystemEntry> = Vec::with_capacity(folders.len() + files.len());

    for folder in folders {
        all_entries.push(FileSystemEntry {
            fs_type: FileSystemType::Folder,
            name: folder,
        });
    }

    for file in files {
        all_entries.push(FileSystemEntry {
            fs_type: FileSystemType::File,
            name: file,
        });
    }

    let total_items = all_entries.len() as u64;
    let total_pages = if total_items == 0 {
        1
    } else {
        (total_items + page_size - 1) / page_size
    };

    // Calculate window slice for requested page
    let start_index = ((page - 1) * page_size) as usize;
    let items = if start_index >= all_entries.len() {
        Vec::new()
    } else {
        let end_index = (start_index + page_size as usize).min(all_entries.len());
        all_entries[start_index..end_index].to_vec()
    };

    let res = FileSystemEntriesPage {
        metadata: PageMetadata {
            current_page: page,
            page_size: page_size,
            total_pages,
            total_items,
        },
        items,
    };

    (StatusCode::OK, Json(res)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Manually run with: `cargo test generate_openapi_docs -- --ignored`
    #[test]
    #[ignore = "manual: writes docs/openapi.json and docs/openapi.md"]
    fn generate_openapi_docs() {
        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let json_path = manifest_dir.join("docs/openapi.json");
        let md_path = manifest_dir.join("docs/openapi.md");
        let script_path = manifest_dir.join("scripts/openapi_to_md.py");

        let json = ApiDoc::openapi()
            .to_pretty_json()
            .expect("failed to serialize OpenAPI spec");

        std::fs::write(&json_path, json).expect("failed to write openapi.json");
        println!("OpenAPI spec written to {}", json_path.display());

        let output = std::process::Command::new("python3")
            .arg(&script_path)
            .arg(&json_path)
            .arg("-o")
            .arg(&md_path)
            .output()
            .expect("failed to execute scripts/openapi_to_md.py with python3");

        if !output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let stderr = String::from_utf8_lossy(&output.stderr);
            panic!(
                "openapi_to_md.py failed with exit code {:?}:\nSTDOUT:\n{}\nSTDERR:\n{}",
                output.status.code(),
                stdout,
                stderr
            );
        }

        if !output.stderr.is_empty() {
            eprintln!("{}", String::from_utf8_lossy(&output.stderr));
        }

        println!("OpenAPI markdown written to {}", md_path.display());
    }

    /// Verifies that `docs/openapi.json` and `docs/openapi.md` match the REST API documentation (`ApiDoc`).
    /// Runs in CI pipelines to ensure documentation is kept up-to-date.
    #[test]
    fn test_openapi_docs_match_api() {
        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let json_path = manifest_dir.join("docs/openapi.json");
        let md_path = manifest_dir.join("docs/openapi.md");
        let script_path = manifest_dir.join("scripts/openapi_to_md.py");

        // 1. Verify docs/openapi.json matches ApiDoc::openapi()
        let on_disk_json = std::fs::read_to_string(&json_path).unwrap_or_else(|e| {
            panic!(
                "failed to read {} ({}). Run `cargo test generate_openapi_docs -- --ignored` to generate it.",
                json_path.display(),
                e
            )
        });

        let expected_json = ApiDoc::openapi()
            .to_pretty_json()
            .expect("failed to serialize OpenAPI spec");

        assert_eq!(
            on_disk_json.replace("\r\n", "\n").trim(),
            expected_json.replace("\r\n", "\n").trim(),
            "docs/openapi.json is out of date with the OpenAPI documentation offered by the REST API (ApiDoc). \
             Run `cargo test generate_openapi_docs -- --ignored` to update it."
        );

        // 2. Verify docs/openapi.md matches rendered markdown from openapi_to_md.py
        let on_disk_md = std::fs::read_to_string(&md_path).unwrap_or_else(|e| {
            panic!(
                "failed to read {} ({}). Run `cargo test generate_openapi_docs -- --ignored` to generate it.",
                md_path.display(),
                e
            )
        });

        let output = std::process::Command::new("python3")
            .arg(&script_path)
            .arg(&json_path)
            .output()
            .expect("failed to execute scripts/openapi_to_md.py with python3");

        assert!(
            output.status.success(),
            "scripts/openapi_to_md.py failed with status {:?}:\nSTDOUT:\n{}\nSTDERR:\n{}",
            output.status.code(),
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );

        let generated_md = String::from_utf8(output.stdout)
            .expect("openapi_to_md.py output was not valid UTF-8");

        assert_eq!(
            on_disk_md.replace("\r\n", "\n").trim(),
            generated_md.replace("\r\n", "\n").trim(),
            "docs/openapi.md is out of date with the rendered OpenAPI documentation. \
             Run `cargo test generate_openapi_docs -- --ignored` to update it."
        );
    }
}
