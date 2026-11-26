use bollard::Docker;
use bollard::errors::Error as BollardError;
use bollard::models::{
    ContainerCreateBody, ContainerStateStatusEnum, HostConfig,
};
use bollard::query_parameters::{
    CreateContainerOptions, ListContainersOptions, RemoveContainerOptions,
    StartContainerOptions,
};

use utoipa::{ToResponse, ToSchema};

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::str::FromStr;
use std::time::Duration;
use tokio::time::sleep;
use uuid::Uuid;
use crate::API_PORT;


#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToResponse, ToSchema)]
pub enum ContainerStatus {
    Created,
    Running,
    Paused,
    Restarting,
    Removing,
    Exited,
    Dead,
    Unknown(String),
}

pub type SwarmServiceStatus = ContainerStatus;

#[derive(Debug, Clone, Serialize, Deserialize, ToResponse, ToSchema)]
pub struct ListAudioStreamer {
    pub streamer_id: Uuid,
    pub status: String,
}

impl From<ContainerStateStatusEnum> for ContainerStatus {
    fn from(state: ContainerStateStatusEnum) -> Self {
        match state {
            ContainerStateStatusEnum::CREATED => ContainerStatus::Created,
            ContainerStateStatusEnum::RUNNING => ContainerStatus::Running,
            ContainerStateStatusEnum::PAUSED => ContainerStatus::Paused,
            ContainerStateStatusEnum::RESTARTING => ContainerStatus::Restarting,
            ContainerStateStatusEnum::REMOVING => ContainerStatus::Removing,
            ContainerStateStatusEnum::EXITED => ContainerStatus::Exited,
            ContainerStateStatusEnum::DEAD => ContainerStatus::Dead,
            other => ContainerStatus::Unknown(format!("{:?}", other)),
        }
    }
}

impl std::fmt::Display for ContainerStatus {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ContainerStatus::Created => write!(f, "CREATED"),
            ContainerStatus::Running => write!(f, "RUNNING"),
            ContainerStatus::Paused => write!(f, "PAUSED"),
            ContainerStatus::Restarting => write!(f, "RESTARTING"),
            ContainerStatus::Removing => write!(f, "REMOVING"),
            ContainerStatus::Exited => write!(f, "EXITED"),
            ContainerStatus::Dead => write!(f, "DEAD"),
            ContainerStatus::Unknown(s) => write!(f, "UNKNOWN({})", s),
        }
    }
}

pub async fn connect_docker() -> Docker {
    const RECONNECTION_BACKOFF_SECONDS: u64 = 3;

    loop {
        log::info!("Trying to connect to Docker API");

        match Docker::connect_with_local_defaults() {
            Ok(docker) => match docker.ping().await {
                Ok(_) => {
                    log::info!("Successfully connected to Docker API");
                    return docker;
                }
                Err(e) => {
                    log::error!(
                        "Couldn't ping Docker daemon: {}. Retrying in {} seconds",
                        e,
                        RECONNECTION_BACKOFF_SECONDS
                    );
                }
            },
            Err(e) => {
                log::error!(
                    "Couldn't initialize Docker client: {}. Retrying in {} seconds",
                    e,
                    RECONNECTION_BACKOFF_SECONDS
                );
            }
        }

        sleep(Duration::from_secs(RECONNECTION_BACKOFF_SECONDS)).await;
    }
}

pub async fn get_streamer_status(
    docker: &Docker,
    docker_container_prefix: &str,
    streamer_id: Uuid,
) -> Result<Option<ContainerStatus>, String> {
    let container_name = format!("{}-{}", docker_container_prefix, streamer_id);

    let inspect = match docker.inspect_container(&container_name, None).await {
        Ok(c) => c,
        Err(BollardError::DockerResponseServerError {
            status_code: 404, ..
        }) => return Ok(None),
        Err(e) => return Err(format!("Failed to inspect container {}: {}", container_name, e)),
    };

    let status = inspect
        .state
        .and_then(|s| s.status)
        .map(ContainerStatus::from)
        .unwrap_or(ContainerStatus::Unknown("UNKNOWN".to_string()));

    Ok(Some(status))
}

pub async fn list_streamer_ids(
    docker: &Docker,
    docker_container_prefix: &str,
) -> Result<Vec<Uuid>, String> {
    let name_prefix = format!("{}-", docker_container_prefix);

    let mut filters = HashMap::new();
    filters.insert("name".to_string(), vec![name_prefix.clone()]);

    let options = ListContainersOptions {
        all: true,
        filters: Some(filters),
        ..Default::default()
    };

    let containers = docker
        .list_containers(Some(options))
        .await
        .map_err(|e| format!("Failed to list Docker containers: {}", e))?;

    let mut streamer_ids = Vec::new();

    for container in containers {
        let names = match container.names {
            Some(names) => names,
            None => continue,
        };

        for name in names {
            let clean_name = name.strip_prefix('/').unwrap_or(&name);
            if let Some(raw_uuid) = clean_name.strip_prefix(&name_prefix) {
                if let Ok(streamer_id) = Uuid::from_str(raw_uuid) {
                    streamer_ids.push(streamer_id);
                    break;
                }
            }
        }
    }

    Ok(streamer_ids)
}

pub async fn list_status_simulated_streamers(
    docker: &Docker,
    docker_container_prefix: &str,
) -> Result<Vec<ListAudioStreamer>, String> {
    let name_prefix = format!("{}-", docker_container_prefix);

    let mut filters = HashMap::new();
    filters.insert("name".to_string(), vec![name_prefix.clone()]);

    let options = ListContainersOptions {
        all: true,
        filters: Some(filters),
        ..Default::default()
    };

    let containers = docker
        .list_containers(Some(options))
        .await
        .map_err(|e| format!("Failed to list Docker containers: {}", e))?;

    let mut streamers = Vec::new();

    for container in containers {
        let names = match container.names {
            Some(names) => names,
            None => continue,
        };

        for name in names {
            let clean_name = name.strip_prefix('/').unwrap_or(&name);
            if let Some(raw_uuid) = clean_name.strip_prefix(&name_prefix) {
                if let Ok(streamer_id) = Uuid::from_str(raw_uuid) {
                    let status = container
                        .state
                        .map(|s| format!("{:?}", s).to_uppercase())
                        .unwrap_or_else(|| "UNKNOWN".to_string());

                    streamers.push(ListAudioStreamer { streamer_id, status });
                    break;
                }
            }
        }
    }

    Ok(streamers)
}

pub async fn launch_container(
    docker: &Docker,
    docker_image_name: &str,
    docker_container_prefix: &str,

    // container environment variables:
    streamer_id: Uuid,
    sample_rate: u32,
    num_channels: u8,
    chunk_duration_seconds: u64,
    enc_keys_api_url: &str,
    audio_gateway_url: &str,
    s3_audio_key: &str,
) -> Result<String, String> {
    let container_name = format!("{}-{}", docker_container_prefix, streamer_id);

    let env_vars = vec![
        format!("STREAMER_ID={}", streamer_id),
        format!("SAMPLE_RATE={}", sample_rate),
        format!("NUM_CHANNELS={}", num_channels),
        format!("CHUNK_DURATION_SECONDS={}", chunk_duration_seconds),
        format!("ENC_KEYS_API_URL={}", enc_keys_api_url),
        format!("AUDIO_GATEWAY_URL={}", audio_gateway_url),

        format!("GET_AUDIO_FILE_EP_URL=http://host.docker.internal:{}/audio", API_PORT),
        format!("S3_AUDIO_KEY={}", s3_audio_key),
    ];

    let host_config = HostConfig {
        auto_remove: Some(true),
        extra_hosts: Some(vec!["host.docker.internal:host-gateway".to_string()]),
        ..Default::default()
    };

    let body = ContainerCreateBody {
        image: Some(docker_image_name.to_string()),
        env: Some(env_vars),
        host_config: Some(host_config),
        ..Default::default()
    };

    let options = CreateContainerOptions {
        name: Some(container_name.clone()),
        ..Default::default()
    };

    docker
        .create_container(Some(options), body)
        .await
        .map_err(|e| format!("Failed to create Docker container: {}", e))?;

    docker
        .start_container(&container_name, None::<StartContainerOptions>)
        .await
        .map_err(|e| format!("Failed to start Docker container: {}", e))?;

    Ok(container_name)
}

pub async fn delete_container(
    docker: &Docker,
    docker_container_prefix: &str,
    streamer_id: Uuid,
) -> Result<(), BollardError> {
    let container_name = format!("{}-{}", docker_container_prefix, streamer_id);
    let remove_options = RemoveContainerOptions {
        force: true,
        ..Default::default()
    };

    match docker.remove_container(&container_name, Some(remove_options)).await {
        Ok(_) => Ok(()),
        Err(BollardError::DockerResponseServerError { status_code: 404, .. }) => {
            Err(BollardError::DockerResponseServerError {
                status_code: 404,
                message: format!("Container '{}' not found", container_name),
            })
        }
        Err(BollardError::DockerResponseServerError {
            status_code: 409,
            ref message,
        }) if message.contains("removal of container") && message.contains("already in progress") => {
            for _ in 0..20 {
                tokio::time::sleep(Duration::from_millis(50)).await;
                if docker.inspect_container(&container_name, None).await.is_err() {
                    return Ok(());
                }
            }
            Ok(())
        }
        Err(e) => Err(e),
    }
}

pub async fn delete_all_containers(
    docker: &Docker,
    docker_container_prefix: &str,
) -> Result<Vec<Uuid>, String> {
    let streamer_ids: Vec<Uuid> = list_streamer_ids(docker, docker_container_prefix).await?;
    log::info!("Simulated audio streamers to delete: {:?}", streamer_ids);
    let mut deleted_uuids = Vec::new();

    for streamer_id in streamer_ids {
        let container_name = format!("{}-{}", docker_container_prefix, streamer_id);
        let remove_options = RemoveContainerOptions {
            force: true,
            ..Default::default()
        };
        match docker.remove_container(&container_name, Some(remove_options)).await {
            Ok(_) => {
                log::info!("Deleted container: {}", container_name);
                deleted_uuids.push(streamer_id);
            }
            Err(BollardError::DockerResponseServerError {
                status_code: 404, ..
            }) => {
                log::info!("Container '{}' NOT FOUND", container_name);
                deleted_uuids.push(streamer_id);
            }
            Err(BollardError::DockerResponseServerError {
                status_code: 409,
                ref message,
            }) if message.contains("removal of container") && message.contains("already in progress") => {
                log::info!("Container '{}' removal already in progress", container_name);
                deleted_uuids.push(streamer_id);
            }
            Err(e) => {
                return Err(format!(
                    "Failed to delete container {} ({}): {}",
                    container_name, streamer_id, e
                ));
            }
        }
    }

    Ok(deleted_uuids)
}
