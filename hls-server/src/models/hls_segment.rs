use sea_orm::entity::prelude::*;

/// SeaORM entity for the `hls_segment` index table written by `audio-disk-saver`.
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "hls_segment")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub stream_id: Uuid,
    #[sea_orm(primary_key, auto_increment = false)]
    pub start_ts: i64,
    pub duration_ms: i32,
    pub media_seq: i64,
    pub discontinuity: bool,
    pub discontinuity_seq: i64,
    pub s3_key: String,
    pub init_key: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
