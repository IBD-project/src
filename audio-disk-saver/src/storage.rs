use aws_sdk_s3::{
    Client as AwsS3Client,
    config::{BehaviorVersion, Credentials, Region},
    primitives::ByteStream,
};
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DatabaseConnection, DbErr, EntityTrait, QueryFilter,
    QueryOrder, sea_query::OnConflict,
};
use thiserror::Error;
use uuid::Uuid;

use crate::models::hls_segment;

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("S3 error: {0}")]
    S3(String),
    #[error("Postgres error: {0}")]
    Db(#[from] DbErr),
}

/// Thin wrapper over `aws-sdk-s3` configured for RustFS / MinIO path-style access.
#[derive(Clone)]
pub struct S3Store {
    client: AwsS3Client,
    bucket: String,
}

impl S3Store {
    pub fn new(
        endpoint: &str,
        bucket: String,
        access_key: &str,
        secret_key: &str,
        region: &str,
    ) -> Self {
        let credentials = Credentials::new(access_key, secret_key, None, None, "env");
        let config = aws_sdk_s3::Config::builder()
            .behavior_version(BehaviorVersion::latest())
            .region(Region::new(region.to_string()))
            .endpoint_url(endpoint)
            .credentials_provider(credentials)
            .force_path_style(true)
            .build();
        let client = AwsS3Client::from_conf(config);
        Self { client, bucket }
    }

    /// Creates the target bucket if it does not already exist.
    pub async fn ensure_bucket(&self) -> Result<(), StorageError> {
        match self.client.create_bucket().bucket(&self.bucket).send().await {
            Ok(_) => Ok(()),
            Err(err) => {
                let svc_err = err.into_service_error();
                if svc_err.is_bucket_already_exists() || svc_err.is_bucket_already_owned_by_you() {
                    Ok(())
                } else {
                    Err(StorageError::S3(svc_err.to_string()))
                }
            }
        }
    }

    /// Uploads an object to the configured S3 bucket.
    pub async fn put_object(
        &self,
        key: &str,
        bytes: Vec<u8>,
        content_type: &str,
    ) -> Result<(), StorageError> {
        self.client
            .put_object()
            .bucket(&self.bucket)
            .key(key)
            .content_type(content_type)
            .body(ByteStream::from(bytes))
            .send()
            .await
            .map_err(|e| StorageError::S3(e.to_string()))?;
        Ok(())
    }
}

/// Persists and recovers `hls_segment` index rows in Postgres via SeaORM.
#[derive(Clone)]
pub struct SegmentIndex {
    db: DatabaseConnection,
}

#[derive(Debug, Clone, Copy)]
pub struct StreamSeqState {
    pub next_media_seq: i64,
    pub discontinuity_seq: i64,
}

impl SegmentIndex {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }

    /// Loads the next `media_seq` and current `discontinuity_seq` for a stream from Postgres.
    pub async fn load_stream_state(&self, stream_id: Uuid) -> Result<StreamSeqState, StorageError> {
        let last = hls_segment::Entity::find()
            .filter(hls_segment::Column::StreamId.eq(stream_id))
            .order_by_desc(hls_segment::Column::MediaSeq)
            .one(&self.db)
            .await?;

        Ok(match last {
            Some(row) => StreamSeqState {
                next_media_seq: row.media_seq + 1,
                discontinuity_seq: row.discontinuity_seq,
            },
            None => StreamSeqState {
                next_media_seq: 0,
                discontinuity_seq: 0,
            },
        })
    }

    /// Upserts a segment row, preserving `media_seq` if `(stream_id, start_ts)` already exists.
    pub async fn upsert_segment(
        &self,
        stream_id: Uuid,
        start_ts: i64,
        duration_ms: i32,
        media_seq: i64,
        discontinuity: bool,
        discontinuity_seq: i64,
        s3_key: String,
        init_key: String,
    ) -> Result<(), StorageError> {
        let model = hls_segment::ActiveModel {
            stream_id: Set(stream_id),
            start_ts: Set(start_ts),
            duration_ms: Set(duration_ms),
            media_seq: Set(media_seq),
            discontinuity: Set(discontinuity),
            discontinuity_seq: Set(discontinuity_seq),
            s3_key: Set(s3_key),
            init_key: Set(init_key),
        };

        hls_segment::Entity::insert(model)
            .on_conflict(
                OnConflict::columns([hls_segment::Column::StreamId, hls_segment::Column::StartTs])
                    .update_columns([
                        hls_segment::Column::DurationMs,
                        hls_segment::Column::Discontinuity,
                        hls_segment::Column::DiscontinuitySeq,
                        hls_segment::Column::S3Key,
                        hls_segment::Column::InitKey,
                    ])
                    .to_owned(),
            )
            .exec(&self.db)
            .await?;

        Ok(())
    }
}
