//! SeaORM entity for the `audio_configs` table.
//! The schema is owned by `crate::migrations` and CHECK constraints are enforced by Postgres.

use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "audio_configs")]
pub struct Model {
    /// Simulated audio streamer UUID
    #[sea_orm(primary_key, auto_increment = false)]
    pub streamer_id: Uuid,
    /// INTEGER, one of 8000, 12000, 16000, 24000, 48000
    pub sample_rate: i32,
    /// SMALLINT, 1 or 2
    pub num_channels: i16,
    /// BIGINT, >= 0
    pub chunk_seconds: i64,
    pub s3_audio_key: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
