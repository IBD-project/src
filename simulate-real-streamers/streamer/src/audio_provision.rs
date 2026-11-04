use audiopus::coder::Encoder as OpusEncoder;
use audiopus::{Application, Channels, SampleRate};
use rubato::audioadapter_buffers::owned::InterleavedOwned;
use rubato::{Fft, FixedSync, Resampler};
use std::io::Cursor;
use webm::mux;

use crate::OPUS_FRAME_MS;

pub fn create_opus_encoder(sample_rate: u32, num_channels: u16) -> OpusEncoder {
    let opus_sample_rate = match sample_rate {
        8000 => SampleRate::Hz8000,
        12000 => SampleRate::Hz12000,
        16000 => SampleRate::Hz16000,
        24000 => SampleRate::Hz24000,
        48000 => SampleRate::Hz48000,
        _ => panic!("Opus only supports sample rates of: 8000, 12000, 16000, 24000, 48000 Hz"),
    };

    let opus_channels = match num_channels {
        1 => Channels::Mono,
        2 => Channels::Stereo,
        _ => panic!("Opus only supports 1 (Mono) or 2 (Stereo) channels"),
    };

    OpusEncoder::new(opus_sample_rate, opus_channels, Application::Audio)
        .expect("Failed to create Opus encoder")
}

pub fn load_resample_wav_to_pcm(
    audio_data: Vec<u8>,
    target_sample_rate: u32,
    target_num_channels: u16,
) -> Vec<f32> {
    let cursor = Cursor::new(audio_data);
    let mut wav_reader = hound::WavReader::new(cursor).expect("Failed to parse WAV header/data");
    let src_spec = wav_reader.spec();

    let raw_samples: Vec<f32> = match src_spec.sample_format {
        hound::SampleFormat::Float => wav_reader
            .samples::<f32>()
            .map(|s| s.expect("Failed to read f32 sample"))
            .collect(),
        hound::SampleFormat::Int => {
            let max_val = (1i64 << (src_spec.bits_per_sample - 1)) as f32;
            wav_reader
                .samples::<i32>()
                .map(|s| s.expect("Failed to read i32 sample") as f32 / max_val)
                .collect()
        }
    };

    if raw_samples.is_empty() {
        panic!("WAV file contains no audio samples");
    }

    let src_channels = src_spec.channels;
    let mut channel_adjusted_samples: Vec<f32> = Vec::new();

    if src_channels == 2 && target_num_channels == 1 {
        for chunk in raw_samples.chunks_exact(2) {
            let mono = (chunk[0] + chunk[1]) / 2.0;
            channel_adjusted_samples.push(mono);
        }
    } else if src_channels == 1 && target_num_channels == 2 {
        for sample in raw_samples {
            channel_adjusted_samples.push(sample);
            channel_adjusted_samples.push(sample);
        }
    } else if src_channels == target_num_channels {
        channel_adjusted_samples = raw_samples;
    } else {
        panic!("Unsupported audio channel configuration");
    }

    if src_spec.sample_rate != target_sample_rate {
        let n_channels = target_num_channels as usize;
        let total_frames = channel_adjusted_samples.len() / n_channels;
        let mut resampler = Fft::<f32>::new(
            src_spec.sample_rate as usize,
            target_sample_rate as usize,
            1024,
            n_channels,
            FixedSync::Input,
        )
        .expect("Failed to initialize resampler");

        let input_buffer =
            InterleavedOwned::new_from(channel_adjusted_samples, n_channels, total_frames)
                .expect("Failed to create input audio buffer");

        let output_buffer = resampler
            .process_all(&input_buffer, total_frames, None)
            .expect("Failed during resampling process");

        output_buffer.take_data()
    } else {
        channel_adjusted_samples
    }
}

pub fn encode_pcm_chunk_to_webm(
    pcm_chunk: &[f32],
    sample_rate: u32,
    num_channels: u16,
    opus_encoder: &mut OpusEncoder,
) -> Vec<u8> {
    let samples_per_channel_per_frame = (sample_rate as f32 * (OPUS_FRAME_MS / 1000.0)) as usize;
    let samples_per_opus_frame = samples_per_channel_per_frame * num_channels as usize;

    let memory_writer = Cursor::new(Vec::new());
    let mux_writer = mux::Writer::new(memory_writer);

    let builder = match mux::SegmentBuilder::new(mux_writer) {
        Ok(b) => b,
        Err(e) => panic!("Failed to initialize WebM segment builder: {:?}", e),
    };

    let (builder, track) = match builder.add_audio_track(
        sample_rate,
        num_channels as u32,
        mux::AudioCodecId::Opus,
        None,
    ) {
        Ok(res) => res,
        Err(e) => panic!("Failed to add audio track: {:?}", e),
    };

    let mut segment = builder.build();
    let mut opus_output_packet = vec![0u8; 1275];

    for (frame_idx, frame_samples) in pcm_chunk.chunks_exact(samples_per_opus_frame).enumerate() {
        let encoded_len = opus_encoder
            .encode_float(frame_samples, &mut opus_output_packet)
            .expect("Failed to encode Opus frame");

        let timestamp_ns = (frame_idx as f64 * (OPUS_FRAME_MS as f64) * 1_000_000.0) as u64;

        if let Err(e) = segment.add_frame(
            track,
            &opus_output_packet[..encoded_len],
            timestamp_ns,
            true,
        ) {
            log::error!("Failed to write frame to WebM: {:?}", e);
        }
    }

    match segment.finalize(None) {
        Ok(writer) => writer.into_inner().into_inner(),
        Err(writer) => {
            log::error!("Failed to finalize WebM segment");
            writer.into_inner().into_inner()
        }
    }
}

pub fn yield_pcm_chunk(
    idx: &mut usize,
    pcm_buffer: &[f32],
    sample_rate: u32,
    num_channels: u16,
    chunk_duration_seconds: u64,
) -> Vec<f32> {
    let len = pcm_buffer.len();
    let num_chunk_values: usize =
        (chunk_duration_seconds as usize) * (sample_rate as usize) * (num_channels as usize);

    let mut audio_chunk: Vec<f32> = Vec::with_capacity(num_chunk_values);
    if len == 0 || num_chunk_values == 0 {
        return audio_chunk;
    }

    let mut remaining = num_chunk_values;
    let mut cur = *idx % len;

    while remaining > 0 {
        let take = remaining.min(len - cur);
        audio_chunk.extend_from_slice(&pcm_buffer[cur..cur + take]);
        cur = (cur + take) % len;
        remaining -= take;
    }

    *idx = cur;
    audio_chunk
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_linear_read_within_buffer_bounds() {
        // Buffer: 6 samples [1.0, 2.0, 3.0, 4.0, 5.0, 6.0]
        // Request: 2 samples (rate: 1, channels: 2, duration: 1s -> 1 * 2 * 1 = 2)
        let buffer = vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0];
        let mut idx = 0;

        let chunk = yield_pcm_chunk(&mut idx, &buffer, 1, 2, 1);

        assert_eq!(chunk, vec![1.0, 2.0]);
        assert_eq!(idx, 2, "Cursor should advance to index 2");
    }

    #[test]
    fn test_num_channels_multiplies_chunk_size() {
        // sample_rate = 2, num_channels = 2, chunk_duration_seconds = 1 -> 4 samples
        let buffer = vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0];
        let mut idx = 0;

        let chunk = yield_pcm_chunk(&mut idx, &buffer, 2, 2, 1);

        assert_eq!(chunk, vec![1.0, 2.0, 3.0, 4.0]);
        assert_eq!(idx, 4);
    }

    #[test]
    fn test_wrap_around_buffer_end_without_padding() {
        // Buffer: 4 samples [10.0, 20.0, 30.0, 40.0]
        // Start index at 2 -> reads 2 tail samples [30.0, 40.0] and wraps to head [10.0]
        // Request: 3 samples (rate: 3, channels: 1, duration: 1s)
        let buffer = vec![10.0, 20.0, 30.0, 40.0];
        let mut idx = 2;

        let chunk = yield_pcm_chunk(&mut idx, &buffer, 3, 1, 1);

        // Must wrap seamlessly: tail + head, with NO 0.0 padding
        assert_eq!(chunk, vec![30.0, 40.0, 10.0]);
        assert_eq!(idx, 1, "Cursor should wrap around to index 1");
    }

    #[test]
    fn test_consecutive_calls_maintain_continuous_stream() {
        // Chunk size: 3 items (rate: 3, channels: 1, duration: 1s)
        let buffer = vec![1.0, 2.0, 3.0, 4.0];
        let mut idx = 0;

        assert_eq!(yield_pcm_chunk(&mut idx, &buffer, 3, 1, 1), vec![1.0, 2.0, 3.0]);
        assert_eq!(idx, 3);

        assert_eq!(yield_pcm_chunk(&mut idx, &buffer, 3, 1, 1), vec![4.0, 1.0, 2.0]);
        assert_eq!(idx, 2);

        assert_eq!(yield_pcm_chunk(&mut idx, &buffer, 3, 1, 1), vec![3.0, 4.0, 1.0]);
        assert_eq!(idx, 1);

        assert_eq!(yield_pcm_chunk(&mut idx, &buffer, 3, 1, 1), vec![2.0, 3.0, 4.0]);
        assert_eq!(idx, 0);
    }

    #[test]
    fn test_oversized_chunk_exceeds_entire_buffer_length() {
        // Buffer has only 3 samples, but chunk requests 7 samples (rate: 7, channels: 1, duration: 1s)
        // Expected behavior: circular repetition [1, 2, 3, 1, 2, 3, 1] without padding
        let buffer = vec![1.0, 2.0, 3.0];
        let mut idx = 0;

        let chunk = yield_pcm_chunk(&mut idx, &buffer, 7, 1, 1);

        assert_eq!(chunk, vec![1.0, 2.0, 3.0, 1.0, 2.0, 3.0, 1.0]);
        assert_eq!(idx, 1, "Cursor should land at index (7 % 3) = 1");
    }

    #[test]
    fn test_chunk_exactly_equals_buffer_length() {
        // Buffer: 3 samples, Chunk: 3 samples
        let buffer = vec![1.0, 2.0, 3.0];
        let mut idx = 0;

        let chunk = yield_pcm_chunk(&mut idx, &buffer, 3, 1, 1);

        assert_eq!(chunk, vec![1.0, 2.0, 3.0]);
        assert_eq!(idx, 0, "Cursor should cleanly wrap to 0 when chunk size == buffer size");
    }

    #[test]
    fn test_single_element_buffer() {
        // Edge case: buffer with only 1 element
        let buffer = vec![99.0];
        let mut idx = 0;

        let chunk = yield_pcm_chunk(&mut idx, &buffer, 4, 1, 1);

        assert_eq!(chunk, vec![99.0, 99.0, 99.0, 99.0]);
        assert_eq!(idx, 0);
    }

    #[test]
    fn test_zero_duration_returns_empty_without_advancing_cursor() {
        let buffer = vec![1.0, 2.0, 3.0];
        let mut idx = 1;

        let chunk = yield_pcm_chunk(&mut idx, &buffer, 48000, 2, 0);

        assert!(chunk.is_empty(), "0-second duration should yield an empty vector");
        assert_eq!(idx, 1, "Cursor should not move when yielding 0 samples");
    }

    #[test]
    fn test_empty_buffer_returns_empty_without_panicking() {
        let buffer: Vec<f32> = vec![];
        let mut idx = 0;

        let chunk = yield_pcm_chunk(&mut idx, &buffer, 48000, 2, 1);

        assert!(chunk.is_empty(), "Empty buffer should yield an empty vector");
        assert_eq!(idx, 0);
    }

    #[test]
    fn test_realistic_stereo_audio_duration_sizing() {
        // 48 kHz stereo (2 channels) * 2 seconds = 192,000 samples
        let buffer = vec![0.1; 1000];
        let mut idx = 0;

        let chunk = yield_pcm_chunk(&mut idx, &buffer, 48_000, 2, 2);

        assert_eq!(chunk.len(), 192_000);
        assert_eq!(idx, 192_000 % 1000);
    }
}

