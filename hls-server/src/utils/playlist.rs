use std::fmt::Write;

use chrono::DateTime;

use crate::models::hls_segment;

const HLS_TARGET_DURATION_SECS: u32 = 6;

/// Playlist generation mode controlling VOD tags and `EXT-X-ENDLIST`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlaylistMode {
    Live,
    Dvr,
}

/// Validated media object kind and corresponding HTTP `Content-Type`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ObjectKind {
    InitSegment,
    MediaSegment,
}

impl ObjectKind {
    /// Returns the MIME content type required for fMP4 init or media segments.
    pub fn content_type(self) -> &'static str {
        match self {
            Self::InitSegment => "video/mp4",
            Self::MediaSegment => "video/iso.segment",
        }
    }
}

/// Validates a segment or init filename to prevent path traversal outside the stream prefix.
pub fn validate_object_name(name: &str) -> Result<ObjectKind, String> {
    if let Some(stem) = name.strip_suffix(".m4s")
        && is_non_empty_digits(stem)
    {
        return Ok(ObjectKind::MediaSegment);
    }

    if let Some(stem) = name
        .strip_prefix("init-")
        .and_then(|s| s.strip_suffix(".mp4"))
        && is_non_empty_digits(stem)
    {
        return Ok(ObjectKind::InitSegment);
    }

    Err(format!("invalid media object name: '{name}'"))
}

fn is_non_empty_digits(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit())
}

/// Checks whether a segment overlaps the half-open `[from, to)` unix-second window.
pub fn is_overlapping(seg: &hls_segment::Model, from: i64, to: i64) -> bool {
    let start_ms = seg.start_ts.saturating_mul(1000);
    let duration_ms = i64::from(seg.duration_ms.max(0));
    let end_ms = start_ms.saturating_add(duration_ms);
    let from_ms = from.saturating_mul(1000);

    seg.start_ts < to && end_ms > from_ms
}

/// Extracts the filename component from an S3 key so playlist URIs remain relative.
pub fn relative_object_name(s3_key: &str) -> &str {
    s3_key.rsplit('/').next().unwrap_or(s3_key)
}

/// Formats a unix-second timestamp as UTC ISO-8601 with millisecond precision.
pub fn format_program_date_time(start_ts: i64) -> Result<String, String> {
    let dt = DateTime::from_timestamp(start_ts, 0)
        .ok_or_else(|| format!("timestamp out of range: {start_ts}"))?;
    Ok(dt.format("%Y-%m-%dT%H:%M:%S.000Z").to_string())
}

/// Renders an RFC 8216 compliant HLS playlist from ordered `hls_segment` rows.
pub fn build_playlist(
    segments: &[hls_segment::Model],
    mode: PlaylistMode,
) -> Result<String, String> {
    let first = segments
        .first()
        .ok_or_else(|| "cannot build playlist without segments".to_string())?;

    let mut out = String::with_capacity(256 + segments.len() * 128);
    writeln!(out, "#EXTM3U").map_err(|e| e.to_string())?;
    writeln!(out, "#EXT-X-VERSION:7").map_err(|e| e.to_string())?;
    writeln!(out, "#EXT-X-TARGETDURATION:{HLS_TARGET_DURATION_SECS}").map_err(|e| e.to_string())?;
    writeln!(out, "#EXT-X-MEDIA-SEQUENCE:{}", first.media_seq).map_err(|e| e.to_string())?;
    writeln!(
        out,
        "#EXT-X-DISCONTINUITY-SEQUENCE:{}",
        first.discontinuity_seq
    )
    .map_err(|e| e.to_string())?;

    if mode == PlaylistMode::Dvr {
        writeln!(out, "#EXT-X-PLAYLIST-TYPE:VOD").map_err(|e| e.to_string())?;
    }

    let mut current_init: Option<&str> = None;

    for (idx, seg) in segments.iter().enumerate() {
        // RFC 8216 §6.2.1: skip EXT-X-DISCONTINUITY on index 0 so EXT-X-DISCONTINUITY-SEQUENCE
        // equals the first listed segment's discontinuity sequence number.
        if idx > 0 && seg.discontinuity {
            writeln!(out, "#EXT-X-DISCONTINUITY").map_err(|e| e.to_string())?;
        }

        if current_init != Some(seg.init_key.as_str()) {
            let init_uri = relative_object_name(&seg.init_key);
            writeln!(out, "#EXT-X-MAP:URI=\"{init_uri}\"").map_err(|e| e.to_string())?;
            current_init = Some(seg.init_key.as_str());
        }

        let pdt = format_program_date_time(seg.start_ts)?;
        let duration_ms = seg.duration_ms.max(0);
        let seg_uri = relative_object_name(&seg.s3_key);

        writeln!(out, "#EXT-X-PROGRAM-DATE-TIME:{pdt}").map_err(|e| e.to_string())?;
        writeln!(
            out,
            "#EXTINF:{}.{:03},",
            duration_ms / 1000,
            duration_ms % 1000
        )
        .map_err(|e| e.to_string())?;
        writeln!(out, "{seg_uri}").map_err(|e| e.to_string())?;
    }

    if mode == PlaylistMode::Dvr {
        writeln!(out, "#EXT-X-ENDLIST").map_err(|e| e.to_string())?;
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use uuid::Uuid;

    use super::*;

    fn sample_segment(
        stream_id: Uuid,
        start_ts: i64,
        duration_ms: i32,
        media_seq: i64,
        discontinuity: bool,
        discontinuity_seq: i64,
        init_ts: i64,
    ) -> hls_segment::Model {
        hls_segment::Model {
            stream_id,
            start_ts,
            duration_ms,
            media_seq,
            discontinuity,
            discontinuity_seq,
            s3_key: format!("stream-{stream_id}/{start_ts}.m4s"),
            init_key: format!("stream-{stream_id}/init-{init_ts}.mp4"),
        }
    }

    #[test]
    fn builds_live_playlist_with_discontinuity_and_map_transitions() {
        let stream_id = Uuid::nil();
        let segments = vec![
            sample_segment(stream_id, 1_764_064_800, 6000, 812, true, 3, 1_764_064_200),
            sample_segment(stream_id, 1_764_064_806, 6000, 813, false, 3, 1_764_064_200),
            sample_segment(stream_id, 1_764_064_812, 2000, 814, false, 3, 1_764_064_200),
            sample_segment(stream_id, 1_764_064_816, 2000, 815, true, 4, 1_764_064_816),
        ];

        let playlist =
            build_playlist(&segments, PlaylistMode::Live).expect("playlist should build");
        let expected = "\
#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:812
#EXT-X-DISCONTINUITY-SEQUENCE:3
#EXT-X-MAP:URI=\"init-1764064200.mp4\"
#EXT-X-PROGRAM-DATE-TIME:2025-11-25T10:00:00.000Z
#EXTINF:6.000,
1764064800.m4s
#EXT-X-PROGRAM-DATE-TIME:2025-11-25T10:00:06.000Z
#EXTINF:6.000,
1764064806.m4s
#EXT-X-PROGRAM-DATE-TIME:2025-11-25T10:00:12.000Z
#EXTINF:2.000,
1764064812.m4s
#EXT-X-DISCONTINUITY
#EXT-X-MAP:URI=\"init-1764064816.mp4\"
#EXT-X-PROGRAM-DATE-TIME:2025-11-25T10:00:16.000Z
#EXTINF:2.000,
1764064816.m4s
";
        assert_eq!(playlist, expected);
    }

    #[test]
    fn builds_dvr_playlist_with_vod_and_endlist() {
        let stream_id = Uuid::nil();
        let segments = vec![sample_segment(
            stream_id,
            1_764_064_800,
            6000,
            0,
            false,
            0,
            1_764_064_800,
        )];

        let playlist = build_playlist(&segments, PlaylistMode::Dvr).expect("dvr should build");
        assert!(playlist.contains("#EXT-X-PLAYLIST-TYPE:VOD\n"));
        assert!(playlist.ends_with("#EXT-X-ENDLIST\n"));
    }

    #[test]
    fn validates_object_names_strictly() {
        assert_eq!(
            validate_object_name("1764064800.m4s"),
            Ok(ObjectKind::MediaSegment)
        );
        assert_eq!(
            validate_object_name("init-1764064200.mp4"),
            Ok(ObjectKind::InitSegment)
        );
        assert!(validate_object_name("../secret.m4s").is_err());
        assert!(validate_object_name("stream/123.m4s").is_err());
        assert!(validate_object_name("init-.mp4").is_err());
        assert!(validate_object_name(".m4s").is_err());
        assert!(validate_object_name("123.mp4").is_err());
    }

    #[test]
    fn checks_millisecond_range_overlap() {
        let stream_id = Uuid::nil();
        let short = sample_segment(stream_id, 100, 2000, 1, false, 0, 100);
        assert!(!is_overlapping(&short, 102, 110));
        assert!(is_overlapping(&short, 101, 110));
        assert!(!is_overlapping(&short, 90, 100));
        assert!(is_overlapping(&short, 90, 101));
    }
}
