use sea_orm::{ColumnTrait, DatabaseConnection, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use uuid::Uuid;

use crate::{models::hls_segment, utils::playlist::is_overlapping};

/// Maximum expected segment duration in seconds, plus 1 second buffer for sub-frame rounding.
const MAX_SEGMENT_LOOKBACK_SECS: i64 = 7;

/// Loads the newest `limit` segments for `stream_id` ordered by ascending `media_seq`.
pub async fn fetch_live_segments(
    db: &DatabaseConnection,
    stream_id: Uuid,
    limit: u64,
) -> Result<Vec<hls_segment::Model>, String> {
    let mut rows = hls_segment::Entity::find()
        .filter(hls_segment::Column::StreamId.eq(stream_id))
        .order_by_desc(hls_segment::Column::MediaSeq)
        .limit(limit)
        .all(db)
        .await
        .map_err(|e| format!("failed to query live segments: {e}"))?;

    // Reverse descending tail query so playlist tags follow ascending media_seq order.
    rows.reverse();
    Ok(rows)
}

/// Loads all segments for `stream_id` overlapping `[from, to)` ordered by ascending `media_seq`.
pub async fn fetch_range_segments(
    db: &DatabaseConnection,
    stream_id: Uuid,
    from: i64,
    to: i64,
) -> Result<Vec<hls_segment::Model>, String> {
    let min_start_ts = from.saturating_sub(MAX_SEGMENT_LOOKBACK_SECS);
    let rows = hls_segment::Entity::find()
        .filter(hls_segment::Column::StreamId.eq(stream_id))
        .filter(hls_segment::Column::StartTs.lt(to))
        .filter(hls_segment::Column::StartTs.gt(min_start_ts))
        .order_by_asc(hls_segment::Column::MediaSeq)
        .all(db)
        .await
        .map_err(|e| format!("failed to query range segments: {e}"))?;

    // Filter exact millisecond end bounds in Rust so short segments ending before `from` drop out.
    Ok(rows
        .into_iter()
        .filter(|seg| is_overlapping(seg, from, to))
        .collect())
}
