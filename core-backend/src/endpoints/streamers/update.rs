use axum::{
    Json,
    extract::{Path, State},
    response::Response,
};
use sea_orm::{IntoActiveModel, Set, prelude::Uuid};

use crate::{
    AppState, ErrResponse,
    dto::streamer::{StreamerResponse, UpdateStreamerRequest},
    models::streamer,
    utils::db_utils::update_entry,
};

#[utoipa::path(
    patch,
    path = "/streamers/{id}",
    params(("id" = Uuid, Path, description = "Streamer id")),
    request_body = UpdateStreamerRequest,
    responses(
        (status = OK, body = StreamerResponse, description = "Streamer updated"),
        (status = NOT_FOUND, body = ErrResponse),
        (status = CONFLICT, description = "A streamer with this name already exists"),
        (status = INTERNAL_SERVER_ERROR, body = ErrResponse),
    ),
    tag = "Streamers",
    summary = "Update a streamer's name",
)]
pub async fn update_streamer(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateStreamerRequest>,
) -> Response {
    update_entry::<streamer::Entity, streamer::ActiveModel, StreamerResponse, Uuid, _>(
        id,
        &state.db,
        |model| {
            let mut active_model = model.into_active_model();
            active_model.name = Set(body.name);
            active_model
        },
    )
    .await
}
