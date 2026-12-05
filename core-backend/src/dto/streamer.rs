use sea_orm::prelude::{DateTimeWithTimeZone, Uuid};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::models::streamer;

#[derive(Deserialize, ToSchema)]
pub struct CreateStreamerRequest {
    #[schema(example = "some_streamer")]
    pub name: String,
}

#[derive(Deserialize, ToSchema)]
pub struct UpdateStreamerRequest {
    #[schema(example = "new_name")]
    pub name: String,
}

#[derive(Serialize, ToSchema)]
pub struct StreamerResponse {
    pub id: Uuid,
    pub name: String,
    #[schema(value_type = String, format = DateTime)]
    pub created_at: DateTimeWithTimeZone,
}

impl From<streamer::Model> for StreamerResponse {
    fn from(model: streamer::Model) -> Self {
        Self {
            id: model.id,
            name: model.name,
            created_at: model.created_at,
        }
    }
}
