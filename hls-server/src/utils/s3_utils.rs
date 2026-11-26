use aws_sdk_s3::{
    Client as AwsS3Client,
    config::{BehaviorVersion, Credentials, Region},
};
use axum::body::Body;
use tokio_util::io::ReaderStream;

/// Errors returned when reading an object stream from S3.
#[derive(Debug)]
pub enum GetObjectError {
    NotFound,
    Internal(String),
}

/// Streaming S3 object payload with optional content length.
pub struct S3ObjectStream {
    pub body: Body,
    pub content_length: Option<i64>,
}

/// Read-only `aws-sdk-s3` client configured for RustFS / MinIO path-style access.
#[derive(Clone)]
pub struct S3Reader {
    client: AwsS3Client,
    bucket: String,
}

impl S3Reader {
    /// Creates an S3 reader targeting `endpoint` and `bucket` using static credentials.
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

    /// Streams an object from the configured bucket without buffering it in memory.
    pub async fn get_object(&self, key: &str) -> Result<S3ObjectStream, GetObjectError> {
        let output = self
            .client
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await
            .map_err(|err| {
                let svc_err = err.into_service_error();
                if svc_err.is_no_such_key() {
                    GetObjectError::NotFound
                } else {
                    GetObjectError::Internal(format!("S3 GetObject failed for '{key}': {svc_err}"))
                }
            })?;

        let content_length = output.content_length();
        let reader = output.body.into_async_read();
        let body = Body::from_stream(ReaderStream::new(reader));

        Ok(S3ObjectStream {
            body,
            content_length,
        })
    }
}
