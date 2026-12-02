use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use sea_orm::prelude::Uuid;

use crate::{
    AppState, ErrResponse,
    dto::streamer::StreamerResponse,
    models::streamer,
    utils::db_utils::{
        PaginatedResponse, PaginationQuery, get_entry, get_page_entries,
    },
};

#[utoipa::path(
    get,
    path = "/streamers",
    params(PaginationQuery),
    responses(
        (status = OK, body = PaginatedResponse<StreamerResponse>,
            description = "Page of streamers, oldest first"),
        (status = BAD_REQUEST, body = ErrResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrResponse),
    ),
    tag = "Streamers",
    summary = "List streamers (paginated, ascending by created_at)",
)]
pub async fn list_streamers(
    State(state): State<AppState>,
    Query(params): Query<PaginationQuery>,
) -> (StatusCode, Json<serde_json::Value>) {
    get_page_entries::<streamer::Entity, StreamerResponse>(
        params,
        &state.db,
        streamer::Column::CreatedAt,
    )
    .await
}

#[utoipa::path(
    get,
    path = "/streamers/{id}",
    params(("id" = Uuid, Path, description = "Streamer id")),
    responses(
        (status = OK, body = StreamerResponse),
        (status = NOT_FOUND, description = "No streamer with this id"),
        (status = INTERNAL_SERVER_ERROR, body = ErrResponse),
    ),
    tag = "Streamers",
    summary = "Get a streamer by id",
)]
pub async fn get_streamer(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> (StatusCode, Json<serde_json::Value>) {
    get_entry::<streamer::Entity, StreamerResponse, Uuid>(id, &state.db).await
}
