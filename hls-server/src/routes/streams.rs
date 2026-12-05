use std::{net::SocketAddr, sync::Arc};

use axum::{
    Json,
    extract::{ConnectInfo, MatchedPath, Path, Query, State},
    http::{HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use tracing::{error, info};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    routes::AppState,
    utils::{
        db_utils::{fetch_live_segments, fetch_range_segments},
        playlist::{PlaylistMode, build_playlist, validate_object_name},
        s3_utils::GetObjectError,
    },
};

const M3U8_CONTENT_TYPE: &str = "application/vnd.apple.mpegurl; charset=utf-8";
const CACHE_LIVE: &str = "no-store";
const CACHE_DVR: &str = "public, max-age=60";
const CACHE_IMMUTABLE: &str = "public, max-age=31536000, immutable";

/// Standard JSON error payload returned on `4xx`/`5xx` failures.
#[derive(Debug, Serialize, ToSchema)]
pub struct ErrResponse {
    pub error: String,
}

/// Query parameters specifying a half-open `[from, to)` unix-second window.
#[derive(Debug, Deserialize, IntoParams)]
pub struct RangeQuery {
    /// Window start timestamp in unix seconds (inclusive).
    pub from: i64,
    /// Window end timestamp in unix seconds (exclusive).
    pub to: i64,
}

/// Segment metadata entry used by the frontend DVR timeline and histogram.
#[derive(Debug, Serialize, ToSchema, PartialEq, Eq)]
pub struct SegmentSummary {
    pub start_ts: i64,
    pub duration_ms: i32,
    pub discontinuity: bool,
}

fn error_response(status: StatusCode, message: impl Into<String>) -> Response {
    (
        status,
        Json(ErrResponse {
            error: message.into(),
        }),
    )
        .into_response()
}

fn playlist_response(body: String, cache_control: &'static str) -> Response {
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, M3U8_CONTENT_TYPE),
            (header::CACHE_CONTROL, cache_control),
        ],
        body,
    )
        .into_response()
}

fn validate_range(from: i64, to: i64, max_range_secs: i64) -> Result<(), String> {
    if from >= to {
        return Err("'from' must be strictly less than 'to'".to_string());
    }
    if to.saturating_sub(from) > max_range_secs {
        return Err(format!(
            "requested range exceeds maximum of {max_range_secs} seconds"
        ));
    }
    Ok(())
}

/// Serves the sliding live HLS playlist for a stream.
#[utoipa::path(
    get,
    path = "/streams/{stream_id}/live.m3u8",
    params(
        ("stream_id" = Uuid, Path, description = "Target stream UUID")
    ),
    responses(
        (status = OK, body = String, description = "Live HLS media playlist (M3U8)"),
        (status = NOT_FOUND, body = ErrResponse, description = "No segments found for stream"),
        (status = INTERNAL_SERVER_ERROR, body = ErrResponse, description = "Failed to load segments or build playlist")
    ),
    tag = "HLS",
    summary = "Get live HLS playlist",
    description = "Generates a sliding live M3U8 playlist from the newest indexed segments for the stream."
)]
pub async fn get_live_playlist(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: MatchedPath,
    State(state): State<Arc<AppState>>,
    Path(stream_id): Path<Uuid>,
) -> Response {
    info!(
        %addr,
        %method,
        path = matched_path.as_str(),
        %stream_id,
        "serving live playlist"
    );

    let segments = match fetch_live_segments(&state.db, stream_id, state.live_window_segments).await
    {
        Ok(rows) => rows,
        Err(err) => {
            error!(%stream_id, error = %err, "failed to fetch live segments");
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, err);
        }
    };

    if segments.is_empty() {
        return error_response(StatusCode::NOT_FOUND, "no segments found for stream");
    }

    match build_playlist(&segments, PlaylistMode::Live) {
        Ok(m3u8) => playlist_response(m3u8, CACHE_LIVE),
        Err(err) => {
            error!(%stream_id, error = %err, "failed to build live playlist");
            error_response(StatusCode::INTERNAL_SERVER_ERROR, err)
        }
    }
}

/// Serves a bounded VOD HLS playlist for historical DVR playback.
#[utoipa::path(
    get,
    path = "/streams/{stream_id}/dvr.m3u8",
    params(
        ("stream_id" = Uuid, Path, description = "Target stream UUID"),
        RangeQuery
    ),
    responses(
        (status = OK, body = String, description = "Bounded DVR HLS VOD playlist (M3U8)"),
        (status = BAD_REQUEST, body = ErrResponse, description = "Invalid time range"),
        (status = NOT_FOUND, body = ErrResponse, description = "No segments found in requested range"),
        (status = INTERNAL_SERVER_ERROR, body = ErrResponse, description = "Failed to load segments or build playlist")
    ),
    tag = "HLS",
    summary = "Get DVR HLS playlist",
    description = "Generates a VOD M3U8 playlist with EXT-X-ENDLIST for segments overlapping [from, to)."
)]
pub async fn get_dvr_playlist(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: MatchedPath,
    State(state): State<Arc<AppState>>,
    Path(stream_id): Path<Uuid>,
    Query(range): Query<RangeQuery>,
) -> Response {
    info!(
        %addr,
        %method,
        path = matched_path.as_str(),
        %stream_id,
        from = range.from,
        to = range.to,
        "serving dvr playlist"
    );

    if let Err(err) = validate_range(range.from, range.to, state.max_dvr_range_secs) {
        return error_response(StatusCode::BAD_REQUEST, err);
    }

    let segments = match fetch_range_segments(&state.db, stream_id, range.from, range.to).await {
        Ok(rows) => rows,
        Err(err) => {
            error!(%stream_id, error = %err, "failed to fetch dvr segments");
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, err);
        }
    };

    if segments.is_empty() {
        return error_response(
            StatusCode::NOT_FOUND,
            "no segments found in requested range",
        );
    }

    match build_playlist(&segments, PlaylistMode::Dvr) {
        Ok(m3u8) => playlist_response(m3u8, CACHE_DVR),
        Err(err) => {
            error!(%stream_id, error = %err, "failed to build dvr playlist");
            error_response(StatusCode::INTERNAL_SERVER_ERROR, err)
        }
    }
}

/// Returns indexed segment timelines in `[from, to)` so the DVR UI can render gaps.
#[utoipa::path(
    get,
    path = "/streams/{stream_id}/segments",
    params(
        ("stream_id" = Uuid, Path, description = "Target stream UUID"),
        RangeQuery
    ),
    responses(
        (status = OK, body = Vec<SegmentSummary>, description = "Ordered segment timeline entries"),
        (status = BAD_REQUEST, body = ErrResponse, description = "Invalid time range"),
        (status = INTERNAL_SERVER_ERROR, body = ErrResponse, description = "Failed to query segments")
    ),
    tag = "HLS",
    summary = "List stream segments for DVR timeline",
    description = "Returns segment timestamps, durations, and discontinuity flags overlapping [from, to)."
)]
pub async fn list_stream_segments(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: MatchedPath,
    State(state): State<Arc<AppState>>,
    Path(stream_id): Path<Uuid>,
    Query(range): Query<RangeQuery>,
) -> Response {
    info!(
        %addr,
        %method,
        path = matched_path.as_str(),
        %stream_id,
        from = range.from,
        to = range.to,
        "listing stream segments"
    );

    if let Err(err) = validate_range(range.from, range.to, state.max_dvr_range_secs) {
        return error_response(StatusCode::BAD_REQUEST, err);
    }

    let segments = match fetch_range_segments(&state.db, stream_id, range.from, range.to).await {
        Ok(rows) => rows,
        Err(err) => {
            error!(%stream_id, error = %err, "failed to query stream segments");
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, err);
        }
    };

    let payload: Vec<SegmentSummary> = segments
        .into_iter()
        .map(|seg| SegmentSummary {
            start_ts: seg.start_ts,
            duration_ms: seg.duration_ms,
            discontinuity: seg.discontinuity,
        })
        .collect();

    (StatusCode::OK, Json(payload)).into_response()
}

/// Streams an fMP4 init segment or media segment directly from S3.
#[utoipa::path(
    get,
    path = "/streams/{stream_id}/{object_name}",
    params(
        ("stream_id" = Uuid, Path, description = "Target stream UUID"),
        ("object_name" = String, Path, description = "Init ('init-<ts>.mp4') or media ('<ts>.m4s') filename")
    ),
    responses(
        (status = OK, body = Vec<u8>, description = "fMP4 init or media segment bytes"),
        (status = BAD_REQUEST, body = ErrResponse, description = "Invalid stream ID or object filename"),
        (status = NOT_FOUND, body = ErrResponse, description = "Segment object not found in S3"),
        (status = INTERNAL_SERVER_ERROR, body = ErrResponse, description = "S3 read failure")
    ),
    tag = "HLS",
    summary = "Stream fMP4 segment or init object",
    description = "Proxies init-<session_start>.mp4 or <start_ts>.m4s bytes from S3 under stream-<stream_id>/."
)]
pub async fn get_stream_object(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: MatchedPath,
    State(state): State<Arc<AppState>>,
    Path((stream_id, object_name)): Path<(Uuid, String)>,
) -> Response {
    info!(
        %addr,
        %method,
        path = matched_path.as_str(),
        %stream_id,
        %object_name,
        "streaming S3 object"
    );

    let kind = match validate_object_name(&object_name) {
        Ok(kind) => kind,
        Err(err) => return error_response(StatusCode::BAD_REQUEST, err),
    };

    let key = format!("stream-{stream_id}/{object_name}");
    let obj = match state.s3.get_object(&key).await {
        Ok(obj) => obj,
        Err(GetObjectError::NotFound) => {
            return error_response(StatusCode::NOT_FOUND, "segment object not found");
        }
        Err(GetObjectError::Internal(err)) => {
            error!(%key, error = %err, "failed to read object from S3");
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, err);
        }
    };

    let mut response = Response::new(obj.body);
    *response.status_mut() = StatusCode::OK;

    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(kind.content_type()),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(CACHE_IMMUTABLE),
    );
    if let Some(len) = obj.content_length
        && let Ok(val) = HeaderValue::from_str(&len.to_string())
    {
        headers.insert(header::CONTENT_LENGTH, val);
    }

    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_dvr_ranges() {
        assert!(validate_range(100, 160, 86_400).is_ok());
        assert!(validate_range(100, 100, 86_400).is_err());
        assert!(validate_range(200, 100, 86_400).is_err());
        assert!(validate_range(0, 86_401, 86_400).is_err());
        assert!(validate_range(0, 86_400, 86_400).is_ok());
    }
}
