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

async fn send_audio_adc_loop(
    mut ws_sender: SplitSink<WebSocketStream<MaybeTlsStream<TcpStream>>, Message>,
    mut ws_receiver: SplitStream<WebSocketStream<MaybeTlsStream<TcpStream>>>,
    streamer_id_bytes: [u8; 16],
    streamer_id: &Uuid,

    pcm_buffer: &[f32],
    sample_rate: u32,
    num_channels: u16,
    chunk_duration_seconds: u64,
    opus_encoder: &mut OpusEncoder,
) {
    let mut interval = time::interval(Duration::from_secs(chunk_duration_seconds));
    
    let mut pcm_idx: usize = 0;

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

                // Binary format: [StreamerUUID 16b][Start Timestamp 8b][Samples audio_chunks[idx] b]
                let mut payload: Vec<u8> = Vec::with_capacity(16 + 8 + opus_stream.len());
                log::info!("Packet Streamer ID = {}", Uuid::from_bytes(streamer_id_bytes));
                payload.extend_from_slice(&streamer_id_bytes);
                payload.extend_from_slice(&start_timestamp.to_le_bytes());
                payload.extend_from_slice(&opus_stream);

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

    let ws_base_url = if let Some(stripped) = audio_gateway_url.strip_prefix("http://") {
        format!("ws://{stripped}")
    } else if let Some(stripped) = audio_gateway_url.strip_prefix("https://") {
        format!("wss://{stripped}")
    } else {
        audio_gateway_url.clone()
    };

    let url = format!("{}/ws/audio/ingest/{}", ws_base_url, streamer_id);

    loop {
        log::info!(
            "Connecting to WebSocket audio server at: {:}",
            &url
        );
        match tokio_tungstenite::connect_async(&url).await {
            Ok((ws_stream, _)) => {
                log::info!("WebSocket Connected!");

                let (write, read) = ws_stream.split();

                send_audio_adc_loop(
                    write,
                    read,
                    streamer_id_bytes,
                    &streamer_id,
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

        let server_handle = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut ws_stream = tokio_tungstenite::accept_async(stream).await.unwrap();
            
            // Receive first audio packet
            if let Some(Ok(Message::Binary(bin))) = ws_stream.next().await {
                // Packet: [streamer_id 16b][timestamp 8b][webm opus stream]
                assert!(bin.len() >= 24);
                let received_streamer_id = Uuid::from_slice(&bin[0..16]).unwrap();
                assert_eq!(received_streamer_id, streamer_id);

                let mut ts_bytes = [0u8; 8];
                ts_bytes.copy_from_slice(&bin[16..24]);
                let ts = i64::from_le_bytes(ts_bytes);
                assert!(ts > 0);

                let webm_data = &bin[24..];
                assert!(!webm_data.is_empty(), "WebM stream must not be empty");
            } else {
                panic!("Expected binary message from client");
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
                &pcm_buffer,
                8000,
                1,
                1,
                &mut opus_encoder,
            )
            .await;
        });

        server_handle.await.unwrap();
        // Abort the client loop now that the packet was verified
        loop_handle.abort();
    }
}
