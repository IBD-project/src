use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use sea_orm::prelude::Uuid;

use crate::{
    AppState, ErrResponse, MsgResponse, models::streamer, utils::db_utils::delete_entry,
};

#[utoipa::path(
    delete,
    path = "/streamers/{id}",
    params(("id" = Uuid, Path, description = "Streamer id")),
    responses(
        (status = OK, body = MsgResponse, description = "Streamer permanently deleted"),
        (status = NOT_FOUND, body = MsgResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrResponse),
    ),
    tag = "Streamers",
    summary = "Delete a streamer (hard delete)",
)]
pub async fn delete_streamer(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> (StatusCode, Json<serde_json::Value>) {
    delete_entry::<streamer::Entity, Uuid>(id, &state.db).await
}
