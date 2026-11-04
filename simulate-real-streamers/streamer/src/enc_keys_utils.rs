use chacha20poly1305::{ChaCha20Poly1305, Key, KeyInit};
use chrono::{NaiveDateTime, Utc};
use serde::Deserialize;
use std::time::Duration;
use uuid::Uuid;

use crate::SharedState;

#[derive(Clone)]
pub struct EncKey {
    pub device_id: Uuid,
    pub key_id: Uuid,
    pub cipher: ChaCha20Poly1305,

    pub created_at: NaiveDateTime,
    pub valid_until: NaiveDateTime,
    pub grace_period_until: NaiveDateTime,
}

#[derive(Deserialize, Debug, Clone)]
struct RequestedEncKey {
    device_id: Uuid,
    key_id: Uuid,
    key_hex: String,

    created_at: NaiveDateTime,
    valid_until: NaiveDateTime,
    grace_period_until: NaiveDateTime,
}

impl EncKey {
    fn from(req_enc_key: RequestedEncKey, cipher: ChaCha20Poly1305) -> Self {
        Self {
            device_id: req_enc_key.device_id,
            key_id: req_enc_key.key_id,
            cipher: cipher,
            created_at: req_enc_key.created_at,
            valid_until: req_enc_key.valid_until,
            grace_period_until: req_enc_key.grace_period_until,
        }
    }
}

pub fn get_curr_enc_key(state: &SharedState) -> Option<EncKey> {
    let lock = state.read().expect("Poisoned lock");

    let now = Utc::now().naive_utc();

    lock.enc_keys
        .iter()
        .find(|enc_key| {
            enc_key.device_id == lock.device_id
                && enc_key.created_at < now
                && now < enc_key.grace_period_until
        })
        .map(|enc_key| enc_key.clone())
}

pub async fn request_enc_key(
    client: &reqwest::Client,
    device_id: &Uuid,
    enc_keys_api_url: &str,
) -> Result<EncKey, ()> {
    let url = format!("{}/enc/keys?device={}", enc_keys_api_url, device_id);

    log::info!("Send GET {}", &url);
    let req_enc_key: RequestedEncKey = match client
        .get(url)
        .send()
        .await
    {
        Ok(response) => {
            if response.status().is_success() || response.status() == 201 {
                log::info!("Responded with {}", response.status());
                response
                    .json::<RequestedEncKey>()
                    .await
                    .map_err(|err| log::error!("Couldn't deserialize response due to: {}", err))?
            } else {
                log::warn!("Responded with {}", response.status());
                return Err(());
            }
        }
        Err(err) => {
            log::error!("Couldn't request encryption key due to: {}", err);
            return Err(());
        }
    };

    log::info!(
        "New enc key was received. key_id='{}'\n\
        Valid until: {}\n\
        Grace Period until: {}\n",
        req_enc_key.key_id,
        req_enc_key.valid_until,
        req_enc_key.grace_period_until
    );

    let key_bytes = hex::decode(&req_enc_key.key_hex).map_err(|err| log::error!("{}", err))?;

    if key_bytes.len() != 32 {
        return Err(());
    }

    let key = Key::from_slice(&key_bytes);

    let cipher = ChaCha20Poly1305::new(key);

    Ok(EncKey::from(req_enc_key, cipher))
}

pub async fn enc_key_manager_worker(
    shared_state: SharedState,
    client: &reqwest::Client,

    device_id: &Uuid,
    enc_keys_api_url: &str,
) {
    let mut interval = tokio::time::interval(Duration::from_secs(30));

    loop {
        interval.tick().await;

        let now = chrono::Utc::now().naive_utc();

        let mut need_new_key = false;

        {
            let mut state = shared_state.write().unwrap();

            state.enc_keys.retain(|enc_key| {
                let is_graced = now <= enc_key.grace_period_until;
                if !is_graced {
                    log::warn!(
                        "Removing expired key id={}. Valid until: {:?}, Grace period until: {:?}",
                        enc_key.key_id,
                        enc_key.valid_until,
                        enc_key.grace_period_until
                    );
                }
                is_graced
            });

            let has_key_in_grace_period = state
                .enc_keys
                .iter()
                .any(|enc_key| enc_key.valid_until <= now && now <= enc_key.grace_period_until);

            let has_no_future_valid_key = !state
                .enc_keys
                .iter()
                .any(|enc_key| now < enc_key.valid_until);

            if has_key_in_grace_period && has_no_future_valid_key {
                need_new_key = true;
            }
        }

        if need_new_key {
            log::info!("No valid keys found. Fetching a new key");
            if let Ok(new_key) = request_enc_key(client, &device_id, enc_keys_api_url).await {
                let mut state_after_request = shared_state.write().unwrap();
                state_after_request.enc_keys.push(new_key);
            }
        }
    }
}
