use axum::{extract::State, response::Response, Json};
use sea_orm::Set;

use crate::{
    AppState, ErrResponse,
    dto::streamer::{CreateStreamerRequest, StreamerResponse},
    models::streamer,
    utils::db_utils::insert_entry,
};

#[utoipa::path(
    post,
    path = "/streamers",
    request_body = CreateStreamerRequest,
    responses(
        (status = CREATED, body = StreamerResponse, description = "Streamer created"),
        (status = CONFLICT, description = "A streamer with this name already exists"),
        (status = INTERNAL_SERVER_ERROR, body = ErrResponse),
    ),
    tag = "Streamers",
    summary = "Create a streamer",
)]
pub async fn create_streamer(
    State(state): State<AppState>,
    Json(body): Json<CreateStreamerRequest>,
) -> Response {
    let active_model = streamer::ActiveModel {
        name: Set(body.name),
        ..Default::default()
    };

    insert_entry::<streamer::ActiveModel, StreamerResponse>(&state.db, active_model).await
}
