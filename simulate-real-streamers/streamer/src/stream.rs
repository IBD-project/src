use audiopus::coder::Encoder as OpusEncoder;
use chacha20poly1305::aead::Aead;
use chrono::Utc;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpStream;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, tungstenite::protocol::Message};
use uuid::Uuid;

use std::sync::Arc;
use std::time::Duration;
use tokio::time;

use crate::{SharedState, audio_provision, enc_keys_utils};

async fn send_audio_adc_loop(
    shared_state: SharedState,
    mut ws_sender: SplitSink<WebSocketStream<MaybeTlsStream<TcpStream>>, Message>,
    mut ws_receiver: SplitStream<WebSocketStream<MaybeTlsStream<TcpStream>>>,
    device_id_bytes: [u8; 16],
    device_id: &Uuid,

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

                // Binary format: [DeviceUUID 16b][Start Timestamp 8b][Samples audio_chunks[idx] b]
                let mut payload: Vec<u8> = Vec::with_capacity(16 + 8 + opus_stream.len());
                log::info!("Packet Device ID = {}", Uuid::from_bytes(device_id_bytes));
                payload.extend_from_slice(&device_id_bytes);
                payload.extend_from_slice(&start_timestamp.to_le_bytes());
                payload.extend_from_slice(&opus_stream);

                match encrypt_payload(&shared_state, payload) {
                    Ok(enc_payload) => {
                        if let Err(e) = ws_sender
                            .send(Message::Binary(enc_payload.into()))
                            .await
                        {
                            log::error!("Server interrupted WebSocket connection on send: {}", e);
                            panic!("Server interrupted WebSocket connection on send: {}", e);
                        } else {
                            log::info!(
                                "device='{}' published {} AUDIO ADC samples through websockets",
                                device_id,
                                pcm_chunk.len()
                            );
                        }
                    }
                    Err(_) => {
                        log::error!("Failed to encrypt audio payload");
                    }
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

fn encrypt_payload(shared_state: &SharedState, plaintext_payload: Vec<u8>) -> Result<Vec<u8>, ()> {
    let nonce_bytes = rand::random::<[u8; 12]>();

    let nonce = chacha20poly1305::Nonce::from(nonce_bytes);

    let Some(enc_key) = enc_keys_utils::get_curr_enc_key(shared_state) else {
        log::error!("No encryption key configured");
        return Err(());
    };

    match enc_key.cipher.encrypt(&nonce, plaintext_payload.as_ref()) {
        Ok(ciphertext) => {
            // Packet: [Key UUID (16 bytes)] + [Nonce (12 bytes)] + [Ciphertext + Tag (N + 16)]
            let mut enc_payload = Vec::with_capacity(16 + 12 + ciphertext.len());
            enc_payload.extend_from_slice(enc_key.key_id.as_bytes());
            enc_payload.extend_from_slice(&nonce_bytes);
            enc_payload.extend_from_slice(&ciphertext);
            Ok(enc_payload)
        }
        Err(e) => {
            log::error!("Encryption error: {:?}", e);
            Err(())
        }
    }
}

pub async fn websocket_connection_handler(
    shared_state: SharedState,
    device_id_bytes: [u8; 16],
    device_id: Uuid,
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

    let url = format!("{}/ws/audio/ingest/{}", ws_base_url, device_id);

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
                    Arc::clone(&shared_state),
                    write,
                    read,
                    device_id_bytes,
                    &device_id,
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
    use chacha20poly1305::{ChaCha20Poly1305, KeyInit};
    use chrono::Utc;
    use std::sync::RwLock;
    use tokio::net::TcpListener;
    use crate::AppState;
    use crate::enc_keys_utils::EncKey;

    fn create_test_state(device_id: Uuid) -> SharedState {
        let key_id = Uuid::new_v4();
        let cipher = ChaCha20Poly1305::new_from_slice(&[1u8; 32]).unwrap();
        let now = Utc::now().naive_utc();
        let enc_key = EncKey {
            device_id,
            key_id,
            cipher,
            created_at: now - chrono::Duration::hours(1),
            valid_until: now + chrono::Duration::hours(1),
            grace_period_until: now + chrono::Duration::hours(2),
        };
        Arc::new(RwLock::new(AppState::new(enc_key, device_id)))
    }

    #[test]
    fn test_encrypt_payload_success() {
        let device_id = Uuid::new_v4();
        let state = create_test_state(device_id);
        let plaintext = vec![1, 2, 3, 4];
        let encrypted = encrypt_payload(&state, plaintext).expect("Encryption failed");

        // key_id (16) + nonce (12) + ciphertext (4) + poly1305 tag (16) = 48
        assert_eq!(encrypted.len(), 16 + 12 + 4 + 16);
    }

    #[test]
    fn test_encrypt_payload_no_key_fails() {
        let device_id = Uuid::new_v4();
        let key_id = Uuid::new_v4();
        let cipher = ChaCha20Poly1305::new_from_slice(&[1u8; 32]).unwrap();
        let now = Utc::now().naive_utc();
        // Expired key
        let enc_key = EncKey {
            device_id,
            key_id,
            cipher,
            created_at: now - chrono::Duration::hours(5),
            valid_until: now - chrono::Duration::hours(4),
            grace_period_until: now - chrono::Duration::hours(3),
        };
        let state = Arc::new(RwLock::new(AppState::new(enc_key, device_id)));
        let plaintext = vec![1, 2, 3, 4];
        let res = encrypt_payload(&state, plaintext);
        assert!(res.is_err());
    }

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

        let device_id = Uuid::new_v4();
        let state = create_test_state(device_id);
        let pcm_buffer = vec![0.0f32; 16000];
        let mut opus_encoder = audio_provision::create_opus_encoder(8000, 1);

        server_handle.await.unwrap();

        // This should panic because server closed the connection
        send_audio_adc_loop(
            state,
            write,
            read,
            *device_id.as_bytes(),
            &device_id,
            &pcm_buffer,
            8000,
            1,
            1,
            &mut opus_encoder,
        )
        .await;
    }

    #[tokio::test]
    async fn test_send_audio_adc_packet_format_and_decryption() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let device_id = Uuid::new_v4();
        let key_id = Uuid::new_v4();
        let cipher_key = [7u8; 32];
        let cipher = ChaCha20Poly1305::new_from_slice(&cipher_key).unwrap();
        let now = Utc::now().naive_utc();
        let enc_key = EncKey {
            device_id,
            key_id,
            cipher,
            created_at: now - chrono::Duration::hours(1),
            valid_until: now + chrono::Duration::hours(1),
            grace_period_until: now + chrono::Duration::hours(2),
        };
        let state = Arc::new(RwLock::new(AppState::new(enc_key, device_id)));

        let server_handle = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut ws_stream = tokio_tungstenite::accept_async(stream).await.unwrap();
            
            // Receive first audio packet
            if let Some(Ok(Message::Binary(bin))) = ws_stream.next().await {
                assert!(bin.len() >= 16 + 12 + 16);
                let received_key_id = Uuid::from_slice(&bin[0..16]).unwrap();
                assert_eq!(received_key_id, key_id);
                let nonce = chacha20poly1305::Nonce::from_slice(&bin[16..28]);
                let ciphertext = &bin[28..];

                let server_cipher = ChaCha20Poly1305::new_from_slice(&cipher_key).unwrap();
                let decrypted = server_cipher.decrypt(nonce, ciphertext).expect("Decryption failed");

                // Decrypted: [device_id 16b][timestamp 8b][webm opus stream]
                assert!(decrypted.len() >= 24);
                let received_dev_id = Uuid::from_slice(&decrypted[0..16]).unwrap();
                assert_eq!(received_dev_id, device_id);

                let mut ts_bytes = [0u8; 8];
                ts_bytes.copy_from_slice(&decrypted[16..24]);
                let ts = i64::from_le_bytes(ts_bytes);
                assert!(ts > 0);

                let webm_data = &decrypted[24..];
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
                state,
                write,
                read,
                *device_id.as_bytes(),
                &device_id,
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
