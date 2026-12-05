use audiopus::coder::Encoder as OpusEncoder;
use chrono::Utc;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpStream;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, tungstenite::protocol::Message};
use uuid::Uuid;

use std::time::Duration;
use tokio::time;

use crate::audio_provision;

/// Path of the audio gateway WebSocket ingest endpoint.
const INGEST_PATH: &str = "/audio/ingest";

/// Size of the binary frame header expected by the audio gateway.
pub const PACKET_HEADER_LEN: usize = 16 + 16 + 8 + 8 + 8;

/// Builds the WebSocket ingest URL from the audio gateway base URL.
///
/// `http://` maps to `ws://` and `https://` maps to `wss://`.
/// A base URL that already uses `ws://` or `wss://` is kept as is.
pub fn build_ingest_url(audio_gateway_url: &str) -> String {
    let base = audio_gateway_url.trim_end_matches('/');

    let ws_base_url = if let Some(stripped) = base.strip_prefix("http://") {
        format!("ws://{stripped}")
    } else if let Some(stripped) = base.strip_prefix("https://") {
        format!("wss://{stripped}")
    } else {
        base.to_string()
    };

    format!("{ws_base_url}{INGEST_PATH}")
}

/// Builds one binary frame in the format the audio gateway expects:
/// `[streamer_id 16 B UUID][session_id 16 B UUID][session_start i64 LE][session_seq u64 LE]`
/// `[start_timestamp i64 LE][WebM bytes]`.
pub fn build_packet(
    streamer_id_bytes: &[u8; 16],
    session_id_bytes: &[u8; 16],
    session_start: i64,
    session_seq: u64,
    start_timestamp: i64,
    webm: &[u8],
) -> Vec<u8> {
    let mut payload: Vec<u8> = Vec::with_capacity(PACKET_HEADER_LEN + webm.len());
    payload.extend_from_slice(streamer_id_bytes);
    payload.extend_from_slice(session_id_bytes);
    payload.extend_from_slice(&session_start.to_le_bytes());
    payload.extend_from_slice(&session_seq.to_le_bytes());
    payload.extend_from_slice(&start_timestamp.to_le_bytes());
    payload.extend_from_slice(webm);
    payload
}

async fn send_audio_adc_loop(
    mut ws_sender: SplitSink<WebSocketStream<MaybeTlsStream<TcpStream>>, Message>,
    mut ws_receiver: SplitStream<WebSocketStream<MaybeTlsStream<TcpStream>>>,
    streamer_id_bytes: [u8; 16],
    streamer_id: &Uuid,
    session_id: Uuid,
    session_start: i64,

    pcm_buffer: &[f32],
    sample_rate: u32,
    num_channels: u16,
    chunk_duration_seconds: u64,
    opus_encoder: &mut OpusEncoder,
) {
    let mut interval = time::interval(Duration::from_secs(chunk_duration_seconds));
    
    let mut pcm_idx: usize = 0;
    let mut session_seq: u64 = 0;

    loop {
        tokio::select! {
            _ = interval.tick() => {
                let start_timestamp: i64 = Utc::now().timestamp();

                let pcm_chunk: Vec<f32> = audio_provision::yield_pcm_chunk(
                    &mut pcm_idx,
                    pcm_buffer,
                    sample_rate,
                    num_channels,
                    chunk_duration_seconds,
                );

                let opus_stream = audio_provision::encode_pcm_chunk_to_webm(
                    &pcm_chunk,
                    sample_rate,
                    num_channels,
                    opus_encoder,
                );

                let payload = build_packet(
                    &streamer_id_bytes,
                    session_id.as_bytes(),
                    session_start,
                    session_seq,
                    start_timestamp,
                    &opus_stream,
                );
                log::info!(
                    "Packet streamer_id={} session_id={} session_seq={}",
                    streamer_id,
                    session_id,
                    session_seq
                );

                if let Err(e) = ws_sender
                    .send(Message::Binary(payload.into()))
                    .await
                {
                    log::error!("Server interrupted WebSocket connection on send: {}", e);
                    panic!("Server interrupted WebSocket connection on send: {}", e);
                } else {
                    log::info!(
                        "audio_streamer='{}' published {} AUDIO ADC samples through websockets",
                        streamer_id,
                        pcm_chunk.len()
                    );
                    session_seq += 1;
                }
            }
            msg = ws_receiver.next() => {
                match msg {
                    Some(Ok(Message::Close(reason))) => {
                        log::error!("Server interrupted WebSocket connection: Close frame received: {:?}", reason);
                        panic!("Server interrupted WebSocket connection: Close frame received: {:?}", reason);
                    }
                    Some(Ok(Message::Ping(data))) => {
                        log::debug!("Received Ping from server, responding with Pong");
                        if let Err(e) = ws_sender.send(Message::Pong(data)).await {
                            log::error!("Server interrupted WebSocket connection on Pong response: {}", e);
                            panic!("Server interrupted WebSocket connection on Pong response: {}", e);
                        }
                    }
                    Some(Ok(Message::Pong(_))) => {
                        log::debug!("Received Pong from server");
                    }
                    Some(Ok(m)) => {
                        log::debug!("Received from server: {:?}", m);
                    }
                    Some(Err(e)) => {
                        log::error!("Server interrupted WebSocket connection with error: {}", e);
                        panic!("Server interrupted WebSocket connection with error: {}", e);
                    }
                    None => {
                        log::error!("Server interrupted WebSocket connection: connection closed by server");
                        panic!("Server interrupted WebSocket connection: connection closed by server");
                    }
                }
            }
        }
    }
}

pub async fn websocket_connection_handler(
    streamer_id_bytes: [u8; 16],
    streamer_id: Uuid,
    audio_gateway_url: String,
    
    pcm_buffer: Vec<f32>,
    sample_rate: u32,
    num_channels: u16,
    chunk_duration_seconds: u64,
    mut opus_encoder: OpusEncoder,
) {
    const RECONNECTION_BACKOFF_SECONDS: u64 = 3;

    let url = build_ingest_url(&audio_gateway_url);

    loop {
        log::info!(
            "Connecting to WebSocket audio server at: {:}",
            &url
        );
        match tokio_tungstenite::connect_async(&url).await {
            Ok((ws_stream, _)) => {
                // Each WebSocket connection is a new session: new session_id, session_seq from 0.
                let session_id = Uuid::new_v4();
                let session_start: i64 = Utc::now().timestamp();
                log::info!(
                    "WebSocket Connected! session_id={} session_start={}",
                    session_id,
                    session_start
                );

                let (write, read) = ws_stream.split();

                send_audio_adc_loop(
                    write,
                    read,
                    streamer_id_bytes,
                    &streamer_id,
                    session_id,
                    session_start,
                    &pcm_buffer,
                    sample_rate,
                    num_channels,
                    chunk_duration_seconds,
                    &mut opus_encoder,
                )
                .await;

                log::warn!("Audio loop exited, reconnecting...");
            }
            Err(e) => {
                log::error!(
                    "WebSocket connection failed: {}. Retrying in: {} seconds",
                    e,
                    RECONNECTION_BACKOFF_SECONDS
                );
                tokio::time::sleep(Duration::from_secs(RECONNECTION_BACKOFF_SECONDS)).await;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    #[tokio::test]
    #[should_panic(expected = "Server interrupted WebSocket connection")]
    async fn test_send_audio_adc_loop_panics_when_server_closes() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server_handle = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut ws_stream = tokio_tungstenite::accept_async(stream).await.unwrap();
            // Server abruptly closes connection
            ws_stream.close(None).await.unwrap();
        });

        let url = format!("ws://{}", addr);
        let (ws_stream, _) = tokio_tungstenite::connect_async(url).await.unwrap();
        let (write, read) = ws_stream.split();

        let streamer_id = Uuid::new_v4();
        let pcm_buffer = vec![0.0f32; 16000];
        let mut opus_encoder = audio_provision::create_opus_encoder(8000, 1);

        server_handle.await.unwrap();

        // This should panic because server closed the connection
        send_audio_adc_loop(
            write,
            read,
            *streamer_id.as_bytes(),
            &streamer_id,
            Uuid::new_v4(),
            Utc::now().timestamp(),
            &pcm_buffer,
            8000,
            1,
            1,
            &mut opus_encoder,
        )
        .await;
    }

    #[tokio::test]
    async fn test_send_audio_adc_packet_format() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let streamer_id = Uuid::new_v4();
        let session_id = Uuid::new_v4();
        let session_start: i64 = Utc::now().timestamp();

        let server_handle = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut ws_stream = tokio_tungstenite::accept_async(stream).await.unwrap();

            // Receive the first two audio packets
            for expected_seq in 0u64..2 {
                let Some(Ok(Message::Binary(bin))) = ws_stream.next().await else {
                    panic!("Expected binary message from client");
                };
                // Packet: [streamer_id 16 B][session_id 16 B][session_start i64 LE]
                //         [session_seq u64 LE][start_timestamp i64 LE][WebM bytes]
                assert!(bin.len() > PACKET_HEADER_LEN);
                assert_eq!(Uuid::from_slice(&bin[0..16]).unwrap(), streamer_id);
                assert_eq!(Uuid::from_slice(&bin[16..32]).unwrap(), session_id);
                assert_eq!(i64::from_le_bytes(bin[32..40].try_into().unwrap()), session_start);
                assert_eq!(u64::from_le_bytes(bin[40..48].try_into().unwrap()), expected_seq);
                assert!(i64::from_le_bytes(bin[48..56].try_into().unwrap()) >= session_start);

                let webm_data = &bin[PACKET_HEADER_LEN..];
                assert!(!webm_data.is_empty(), "WebM stream must not be empty");
                assert!(
                    webm_data.windows(8).any(|w| w == b"OpusHead"),
                    "WebM audio track must carry OpusHead CodecPrivate"
                );
            }
        });

        let url = format!("ws://{}", addr);
        let (ws_stream, _) = tokio_tungstenite::connect_async(url).await.unwrap();
        let (write, read) = ws_stream.split();

        let pcm_buffer = vec![0.1f32; 8000];
        let mut opus_encoder = audio_provision::create_opus_encoder(8000, 1);

        // Run send_audio_adc_loop in background and wait for server to receive
        let loop_handle = tokio::spawn(async move {
            send_audio_adc_loop(
                write,
                read,
                *streamer_id.as_bytes(),
                &streamer_id,
                session_id,
                session_start,
                &pcm_buffer,
                8000,
                1,
                1,
                &mut opus_encoder,
            )
            .await;
        });

        server_handle.await.unwrap();
        // Abort the client loop now that the packets were verified
        loop_handle.abort();
    }

    #[test]
    fn test_build_ingest_url_maps_scheme_and_path() {
        assert_eq!(
            build_ingest_url("http://host.docker.internal:4444"),
            "ws://host.docker.internal:4444/audio/ingest"
        );
        assert_eq!(
            build_ingest_url("https://gateway.example.com/"),
            "wss://gateway.example.com/audio/ingest"
        );
        assert_eq!(
            build_ingest_url("wss://gateway.example.com"),
            "wss://gateway.example.com/audio/ingest"
        );
        assert_eq!(
            build_ingest_url("ws://127.0.0.1:4444"),
            "ws://127.0.0.1:4444/audio/ingest"
        );
    }
}
