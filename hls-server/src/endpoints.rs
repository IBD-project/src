use utoipa::OpenApi;

use crate::routes::{
    health,
    streams::{self, ErrResponse, SegmentSummary},
};

/// OpenAPI specification exposed via `/api-doc/openapi.json` and `/swagger-ui`.
#[derive(OpenApi)]
#[openapi(
    paths(
        health::health_check,
        streams::get_live_playlist,
        streams::get_dvr_playlist,
        streams::list_stream_segments,
        streams::get_stream_object,
    ),
    components(
        schemas(ErrResponse, SegmentSummary)
    ),
    tags(
        (name = "Health", description = "Service health endpoints"),
        (name = "HLS", description = "HLS live/DVR playlists, timelines, and segment streaming"),
    )
)]
pub struct ApiDoc;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn openapi_spec_registers_all_routes() {
        let spec = ApiDoc::openapi();
        let json = spec.to_json().expect("OpenAPI spec should serialize");
        assert!(json.contains("/health/check"));
        assert!(json.contains("/streams/{stream_id}/live.m3u8"));
        assert!(json.contains("/streams/{stream_id}/dvr.m3u8"));
        assert!(json.contains("/streams/{stream_id}/segments"));
        assert!(json.contains("/streams/{stream_id}/{object_name}"));
    }
}
