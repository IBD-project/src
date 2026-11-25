use std::io::Cursor;

use matroska_demuxer::{DemuxError, Frame, MatroskaFile, TrackType};
use thiserror::Error;

/// Media timescale used for Opus in ISO BMFF (always 48 kHz).
pub const OPUS_TIMESCALE: u32 = 48_000;

#[derive(Debug, Error)]
pub enum RemuxError {
    #[error("failed to demux WebM chunk: {0}")]
    Demux(#[from] DemuxError),
    #[error("WebM chunk has no audio track")]
    NoAudioTrack,
    #[error("WebM audio track codec is {0}, expected A_OPUS")]
    UnsupportedCodec(String),
    #[error("WebM audio track is missing OpusHead CodecPrivate")]
    MissingCodecPrivate,
    #[error("invalid OpusHead header (expected at least 19 bytes starting with 'OpusHead')")]
    InvalidOpusHead,
    #[error("chunk contains no Opus frames")]
    NoFrames,
}

/// Extracted Opus packet with its duration in 48 kHz samples.
#[derive(Debug, Clone)]
pub struct OpusPacket {
    pub data: Vec<u8>,
    pub duration_samples: u32,
}

/// Demuxed contents of a single 1-second WebM/Opus chunk.
#[derive(Debug, Clone)]
pub struct DemuxedChunk {
    pub opus_head: Vec<u8>,
    pub packets: Vec<OpusPacket>,
}

/// Demuxes a self-contained WebM/Opus chunk into its `OpusHead` and raw Opus packets.
pub fn demux_webm_opus(webm_bytes: &[u8]) -> Result<DemuxedChunk, RemuxError> {
    let mut mkv = MatroskaFile::open(Cursor::new(webm_bytes))?;

    let audio_track = mkv
        .tracks()
        .iter()
        .find(|t| t.track_type() == TrackType::Audio)
        .ok_or(RemuxError::NoAudioTrack)?;

    if audio_track.codec_id() != "A_OPUS" {
        return Err(RemuxError::UnsupportedCodec(
            audio_track.codec_id().to_string(),
        ));
    }

    let codec_private = audio_track
        .codec_private()
        .ok_or(RemuxError::MissingCodecPrivate)?;
    if codec_private.len() < 19 || &codec_private[0..8] != b"OpusHead" {
        return Err(RemuxError::InvalidOpusHead);
    }

    let track_number = audio_track.track_number().get();
    let opus_head = codec_private.to_vec();

    let mut packets = Vec::new();
    let mut frame = Frame::default();
    while mkv.next_frame(&mut frame)? {
        if frame.track == track_number && !frame.data.is_empty() {
            let duration_samples = opus_packet_duration_samples(&frame.data);
            packets.push(OpusPacket {
                data: std::mem::take(&mut frame.data),
                duration_samples,
            });
        }
    }

    if packets.is_empty() {
        return Err(RemuxError::NoFrames);
    }

    Ok(DemuxedChunk { opus_head, packets })
}

/// Computes the duration of an Opus packet in 48 kHz samples from its TOC byte (RFC 6716).
pub fn opus_packet_duration_samples(packet: &[u8]) -> u32 {
    if packet.is_empty() {
        return 960;
    }

    let toc = packet[0];
    let config = toc >> 3;
    let frame_size_48k = match config {
        0..=11 => match config & 0x03 {
            0 => 480,  // 10 ms
            1 => 960,  // 20 ms
            2 => 1920, // 40 ms
            _ => 2880, // 60 ms
        },
        12..=15 => {
            if (config & 0x01) == 0 {
                480 // 10 ms
            } else {
                960 // 20 ms
            }
        }
        16..=31 => match config & 0x03 {
            0 => 120, // 2.5 ms
            1 => 240, // 5 ms
            2 => 480, // 10 ms
            _ => 960, // 20 ms
        },
        _ => 960,
    };

    let frame_count = match toc & 0x03 {
        0 => 1,
        1 | 2 => 2,
        _ => {
            if packet.len() >= 2 {
                (packet[1] & 0x3F).max(1) as u32
            } else {
                1
            }
        }
    };

    frame_size_48k * frame_count
}

/// Builds an fMP4 init segment (`ftyp` + `moov`) for an Opus audio track from `OpusHead`.
pub fn build_init_segment(opus_head: &[u8]) -> Result<Vec<u8>, RemuxError> {
    if opus_head.len() < 19 || &opus_head[0..8] != b"OpusHead" {
        return Err(RemuxError::InvalidOpusHead);
    }

    let channels = opus_head[9];
    let pre_skip = u16::from_le_bytes([opus_head[10], opus_head[11]]);
    let input_sample_rate =
        u32::from_le_bytes([opus_head[12], opus_head[13], opus_head[14], opus_head[15]]);
    let output_gain = i16::from_le_bytes([opus_head[16], opus_head[17]]);
    let channel_mapping_family = opus_head[18];

    // dOps box payload (Opus in ISO BMFF specification, version 0)
    let mut dops_payload = Vec::with_capacity(11);
    dops_payload.push(0); // Version
    dops_payload.push(channels);
    dops_payload.extend_from_slice(&pre_skip.to_be_bytes());
    dops_payload.extend_from_slice(&input_sample_rate.to_be_bytes());
    dops_payload.extend_from_slice(&output_gain.to_be_bytes());
    dops_payload.push(channel_mapping_family);
    if channel_mapping_family != 0 && opus_head.len() > 19 {
        dops_payload.extend_from_slice(&opus_head[19..]);
    }
    let dops = box_bytes(b"dOps", &dops_payload);

    // Opus sample entry (AudioSampleEntry + dOps)
    let mut opus_entry_payload = Vec::with_capacity(28 + dops.len());
    opus_entry_payload.extend_from_slice(&[0u8; 6]); // reserved
    opus_entry_payload.extend_from_slice(&1u16.to_be_bytes()); // data_reference_index = 1
    opus_entry_payload.extend_from_slice(&[0u8; 8]); // reserved
    opus_entry_payload.extend_from_slice(&(channels as u16).to_be_bytes()); // channelcount
    opus_entry_payload.extend_from_slice(&16u16.to_be_bytes()); // samplesize = 16
    opus_entry_payload.extend_from_slice(&0u16.to_be_bytes()); // pre_defined
    opus_entry_payload.extend_from_slice(&0u16.to_be_bytes()); // reserved
    opus_entry_payload.extend_from_slice(&((OPUS_TIMESCALE as u32) << 16).to_be_bytes()); // samplerate 16.16 fixed-point
    opus_entry_payload.extend_from_slice(&dops);
    let opus_sample_entry = box_bytes(b"Opus", &opus_entry_payload);

    // stsd
    let mut stsd_payload = Vec::with_capacity(8 + opus_sample_entry.len());
    stsd_payload.extend_from_slice(&0u32.to_be_bytes()); // version + flags
    stsd_payload.extend_from_slice(&1u32.to_be_bytes()); // entry_count = 1
    stsd_payload.extend_from_slice(&opus_sample_entry);
    let stsd = box_bytes(b"stsd", &stsd_payload);

    let stts = full_box_bytes(b"stts", 0, 0, &0u32.to_be_bytes());
    let stsc = full_box_bytes(b"stsc", 0, 0, &0u32.to_be_bytes());
    let stsz = full_box_bytes(b"stsz", 0, 0, &[0u8; 8]);
    let stco = full_box_bytes(b"stco", 0, 0, &0u32.to_be_bytes());

    let mut stbl_payload = Vec::new();
    stbl_payload.extend_from_slice(&stsd);
    stbl_payload.extend_from_slice(&stts);
    stbl_payload.extend_from_slice(&stsc);
    stbl_payload.extend_from_slice(&stsz);
    stbl_payload.extend_from_slice(&stco);
    let stbl = box_bytes(b"stbl", &stbl_payload);

    // dinf -> dref -> url
    let url_box = full_box_bytes(b"url ", 0, 1, &[]);
    let mut dref_payload = Vec::with_capacity(4 + url_box.len());
    dref_payload.extend_from_slice(&1u32.to_be_bytes());
    dref_payload.extend_from_slice(&url_box);
    let dref = full_box_bytes(b"dref", 0, 0, &dref_payload);
    let dinf = box_bytes(b"dinf", &dref);

    // smhd
    let smhd = full_box_bytes(b"smhd", 0, 0, &[0u8; 4]);

    let mut minf_payload = Vec::new();
    minf_payload.extend_from_slice(&smhd);
    minf_payload.extend_from_slice(&dinf);
    minf_payload.extend_from_slice(&stbl);
    let minf = box_bytes(b"minf", &minf_payload);

    // mdhd (timescale = 48000, duration = 0)
    let mut mdhd_payload = Vec::with_capacity(20);
    mdhd_payload.extend_from_slice(&0u32.to_be_bytes()); // creation_time
    mdhd_payload.extend_from_slice(&0u32.to_be_bytes()); // modification_time
    mdhd_payload.extend_from_slice(&OPUS_TIMESCALE.to_be_bytes()); // timescale
    mdhd_payload.extend_from_slice(&0u32.to_be_bytes()); // duration
    mdhd_payload.extend_from_slice(&0x55C4u16.to_be_bytes()); // language = 'und'
    mdhd_payload.extend_from_slice(&0u16.to_be_bytes()); // pre_defined
    let mdhd = full_box_bytes(b"mdhd", 0, 0, &mdhd_payload);

    // hdlr (soun)
    let mut hdlr_payload = Vec::with_capacity(25);
    hdlr_payload.extend_from_slice(&0u32.to_be_bytes()); // pre_defined
    hdlr_payload.extend_from_slice(b"soun"); // handler_type
    hdlr_payload.extend_from_slice(&[0u8; 12]); // reserved
    hdlr_payload.extend_from_slice(b"SoundHandler\0");
    let hdlr = full_box_bytes(b"hdlr", 0, 0, &hdlr_payload);

    let mut mdia_payload = Vec::new();
    mdia_payload.extend_from_slice(&mdhd);
    mdia_payload.extend_from_slice(&hdlr);
    mdia_payload.extend_from_slice(&minf);
    let mdia = box_bytes(b"mdia", &mdia_payload);

    // tkhd (track_id = 1, volume = 1.0)
    let mut tkhd_payload = Vec::with_capacity(80);
    tkhd_payload.extend_from_slice(&0u32.to_be_bytes()); // creation_time
    tkhd_payload.extend_from_slice(&0u32.to_be_bytes()); // modification_time
    tkhd_payload.extend_from_slice(&1u32.to_be_bytes()); // track_ID = 1
    tkhd_payload.extend_from_slice(&0u32.to_be_bytes()); // reserved
    tkhd_payload.extend_from_slice(&0u32.to_be_bytes()); // duration
    tkhd_payload.extend_from_slice(&[0u8; 8]); // reserved
    tkhd_payload.extend_from_slice(&0u16.to_be_bytes()); // layer
    tkhd_payload.extend_from_slice(&0u16.to_be_bytes()); // alternate_group
    tkhd_payload.extend_from_slice(&0x0100u16.to_be_bytes()); // volume = 1.0
    tkhd_payload.extend_from_slice(&0u16.to_be_bytes()); // reserved
    tkhd_payload.extend_from_slice(&identity_matrix()); // matrix
    tkhd_payload.extend_from_slice(&0u32.to_be_bytes()); // width
    tkhd_payload.extend_from_slice(&0u32.to_be_bytes()); // height
    let tkhd = full_box_bytes(b"tkhd", 0, 0x000007, &tkhd_payload);

    let mut trak_payload = Vec::new();
    trak_payload.extend_from_slice(&tkhd);
    trak_payload.extend_from_slice(&mdia);
    let trak = box_bytes(b"trak", &trak_payload);

    // mvhd (timescale = 48000, next_track_id = 2)
    let mut mvhd_payload = Vec::with_capacity(96);
    mvhd_payload.extend_from_slice(&0u32.to_be_bytes()); // creation_time
    mvhd_payload.extend_from_slice(&0u32.to_be_bytes()); // modification_time
    mvhd_payload.extend_from_slice(&OPUS_TIMESCALE.to_be_bytes()); // timescale
    mvhd_payload.extend_from_slice(&0u32.to_be_bytes()); // duration
    mvhd_payload.extend_from_slice(&0x0001_0000u32.to_be_bytes()); // rate = 1.0
    mvhd_payload.extend_from_slice(&0x0100u16.to_be_bytes()); // volume = 1.0
    mvhd_payload.extend_from_slice(&[0u8; 10]); // reserved
    mvhd_payload.extend_from_slice(&identity_matrix()); // matrix
    mvhd_payload.extend_from_slice(&[0u8; 24]); // pre_defined
    mvhd_payload.extend_from_slice(&2u32.to_be_bytes()); // next_track_ID = 2
    let mvhd = full_box_bytes(b"mvhd", 0, 0, &mvhd_payload);

    // mvex -> trex
    let mut trex_payload = Vec::with_capacity(20);
    trex_payload.extend_from_slice(&1u32.to_be_bytes()); // track_ID = 1
    trex_payload.extend_from_slice(&1u32.to_be_bytes()); // default_sample_description_index = 1
    trex_payload.extend_from_slice(&960u32.to_be_bytes()); // default_sample_duration (20ms)
    trex_payload.extend_from_slice(&0u32.to_be_bytes()); // default_sample_size
    trex_payload.extend_from_slice(&0x0200_0000u32.to_be_bytes()); // default_sample_flags (sync)
    let trex = full_box_bytes(b"trex", 0, 0, &trex_payload);
    let mvex = box_bytes(b"mvex", &trex);

    let mut moov_payload = Vec::new();
    moov_payload.extend_from_slice(&mvhd);
    moov_payload.extend_from_slice(&trak);
    moov_payload.extend_from_slice(&mvex);
    let moov = box_bytes(b"moov", &moov_payload);

    // ftyp
    let mut ftyp_payload = Vec::with_capacity(16);
    ftyp_payload.extend_from_slice(b"iso5"); // major_brand
    ftyp_payload.extend_from_slice(&0x0000_0200u32.to_be_bytes()); // minor_version
    ftyp_payload.extend_from_slice(b"iso5");
    ftyp_payload.extend_from_slice(b"iso6");
    ftyp_payload.extend_from_slice(b"mp41");
    let ftyp = box_bytes(b"ftyp", &ftyp_payload);

    let mut out = Vec::with_capacity(ftyp.len() + moov.len());
    out.extend_from_slice(&ftyp);
    out.extend_from_slice(&moov);
    Ok(out)
}

/// Builds an fMP4 media segment (`moof` + `mdat`) from ordered Opus packets.
///
/// `tfdt` is set to `segment_start_unix * 48_000`, making the output deterministic on replay.
pub fn build_media_segment(
    sequence_number: u32,
    segment_start_unix: i64,
    packets: &[OpusPacket],
) -> Vec<u8> {
    let mfhd = full_box_bytes(b"mfhd", 0, 0, &sequence_number.to_be_bytes());

    // tfhd: flags = 0x020000 (default-base-is-moof)
    let tfhd = full_box_bytes(b"tfhd", 0, 0x020000, &1u32.to_be_bytes());

    // tfdt: version 1, 64-bit baseMediaDecodeTime
    let base_decode_time = (segment_start_unix.max(0) as u64) * u64::from(OPUS_TIMESCALE);
    let tfdt = full_box_bytes(b"tfdt", 1, 0, &base_decode_time.to_be_bytes());

    // trun: flags = 0x000301 (data-offset-present | sample-duration-present | sample-size-present)
    let mut trun_payload = Vec::with_capacity(8 + packets.len() * 8);
    trun_payload.extend_from_slice(&(packets.len() as u32).to_be_bytes());
    let data_offset_pos_in_trun_payload = trun_payload.len();
    trun_payload.extend_from_slice(&0i32.to_be_bytes()); // placeholder for data_offset
    for pkt in packets {
        trun_payload.extend_from_slice(&pkt.duration_samples.to_be_bytes());
        trun_payload.extend_from_slice(&(pkt.data.len() as u32).to_be_bytes());
    }
    let mut trun = full_box_bytes(b"trun", 0, 0x000301, &trun_payload);

    let traf_payload_len = tfhd.len() + tfdt.len() + trun.len();
    let moof_len = 8 + mfhd.len() + 8 + traf_payload_len;
    let data_offset = (moof_len + 8) as i32; // +8 skips mdat header

    // Patch data_offset inside trun (8-byte box header + 4-byte fullbox version/flags + offset pos)
    let trun_offset_byte = 8 + 4 + data_offset_pos_in_trun_payload;
    trun[trun_offset_byte..trun_offset_byte + 4].copy_from_slice(&data_offset.to_be_bytes());

    let mut traf_payload = Vec::with_capacity(traf_payload_len);
    traf_payload.extend_from_slice(&tfhd);
    traf_payload.extend_from_slice(&tfdt);
    traf_payload.extend_from_slice(&trun);
    let traf = box_bytes(b"traf", &traf_payload);

    let mut moof_payload = Vec::with_capacity(mfhd.len() + traf.len());
    moof_payload.extend_from_slice(&mfhd);
    moof_payload.extend_from_slice(&traf);
    let moof = box_bytes(b"moof", &moof_payload);

    let mdat_payload_len: usize = packets.iter().map(|p| p.data.len()).sum();
    let mut out = Vec::with_capacity(moof.len() + 8 + mdat_payload_len);
    out.extend_from_slice(&moof);
    out.extend_from_slice(&((8 + mdat_payload_len) as u32).to_be_bytes());
    out.extend_from_slice(b"mdat");
    for pkt in packets {
        out.extend_from_slice(&pkt.data);
    }
    out
}

/// Computes total segment duration in milliseconds from its Opus packets.
pub fn total_duration_ms(packets: &[OpusPacket]) -> i32 {
    let total_samples: u64 = packets.iter().map(|p| u64::from(p.duration_samples)).sum();
    ((total_samples * 1000) / u64::from(OPUS_TIMESCALE)) as i32
}

fn box_bytes(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
    let total_len = (8 + payload.len()) as u32;
    let mut buf = Vec::with_capacity(total_len as usize);
    buf.extend_from_slice(&total_len.to_be_bytes());
    buf.extend_from_slice(kind);
    buf.extend_from_slice(payload);
    buf
}

fn full_box_bytes(kind: &[u8; 4], version: u8, flags: u32, payload: &[u8]) -> Vec<u8> {
    let total_len = (12 + payload.len()) as u32;
    let mut buf = Vec::with_capacity(total_len as usize);
    buf.extend_from_slice(&total_len.to_be_bytes());
    buf.extend_from_slice(kind);
    buf.push(version);
    buf.extend_from_slice(&flags.to_be_bytes()[1..4]);
    buf.extend_from_slice(payload);
    buf
}

fn identity_matrix() -> [u8; 36] {
    let mut m = [0u8; 36];
    m[0..4].copy_from_slice(&0x0001_0000u32.to_be_bytes());
    m[16..20].copy_from_slice(&0x0001_0000u32.to_be_bytes());
    m[32..36].copy_from_slice(&0x4000_0000u32.to_be_bytes());
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opus_duration_calculations() {
        // TOC config 31 (FB 20ms), code 0 (1 frame) -> 960 samples
        assert_eq!(opus_packet_duration_samples(&[31 << 3]), 960);
        // TOC config 31 (FB 20ms), code 1 (2 frames) -> 1920 samples
        assert_eq!(opus_packet_duration_samples(&[(31 << 3) | 1]), 1920);
        // TOC config 31 (FB 20ms), code 3 (VBR/CBR N frames), 3 frames -> 2880 samples
        assert_eq!(opus_packet_duration_samples(&[(31 << 3) | 3, 3]), 2880);
    }

    #[test]
    fn builds_valid_init_and_media_segments() {
        let mut opus_head = Vec::new();
        opus_head.extend_from_slice(b"OpusHead");
        opus_head.push(1); // version
        opus_head.push(2); // channels
        opus_head.extend_from_slice(&312u16.to_le_bytes()); // pre_skip
        opus_head.extend_from_slice(&48_000u32.to_le_bytes()); // sample rate
        opus_head.extend_from_slice(&0i16.to_le_bytes()); // gain
        opus_head.push(0); // mapping family

        let init = build_init_segment(&opus_head).expect("valid OpusHead");
        assert_eq!(&init[4..8], b"ftyp");
        assert!(init.windows(4).any(|w| w == b"moov"));
        assert!(init.windows(4).any(|w| w == b"dOps"));

        let packets = vec![
            OpusPacket {
                data: vec![31 << 3, 0xAA, 0xBB],
                duration_samples: 960,
            },
            OpusPacket {
                data: vec![31 << 3, 0xCC, 0xDD, 0xEE],
                duration_samples: 960,
            },
        ];
        let seg1 = build_media_segment(1, 1_764_064_800, &packets);
        let seg2 = build_media_segment(1, 1_764_064_800, &packets);
        assert_eq!(seg1, seg2);
        assert_eq!(&seg1[4..8], b"moof");
        assert!(seg1.windows(4).any(|w| w == b"tfdt"));
        assert!(seg1.windows(4).any(|w| w == b"mdat"));
        assert_eq!(total_duration_ms(&packets), 40);
    }
}
