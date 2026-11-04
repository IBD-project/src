import logging
import os
import uuid

import docker
import docker.errors
import pytest
import requests

BASE_URL = "http://127.0.0.1:8000"
TIMEOUT_SECONDS = 5

logger = logging.getLogger(__name__)

SOURCE_AUDIO_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bell.wav")
with open(SOURCE_AUDIO_PATH, "rb") as _source_audio:
    AUDIO_FILE_BYTES = _source_audio.read()

# unique per run, so the tests don't collide with files left on the server by earlier runs
AUDIO_FILE_NAME = f"bell-{uuid.uuid4()}.wav"

DEVICE_AUDIO_CONFIG = {
    "chunk_seconds": 60,
    "num_channels": 2,
    "s3_audio_key": AUDIO_FILE_NAME,
    "sample_rate": 48000,
}


def container_name(device_id):
    return f"opus-device-{device_id}"


def container_exists(docker_client, name):
    try:
        docker_client.containers.get(name)
        return True
    except docker.errors.NotFound:
        return False


def expect_status(response, expected_status):
    request = response.request
    logger.info(f"Check {request.method} {request.path_url} responds with status {expected_status}")
    assert response.status_code == expected_status, (
        f"{request.method} {request.url}: expected {expected_status}, "
        f"got {response.status_code}, body: {response.text}"
    )


def expect_json(response, expected_body):
    request = response.request
    logger.info(f"Check {request.method} {request.path_url} responds with body {expected_body}")
    try:
        actual_body = response.json()
        assert actual_body == expected_body, (
            f"{request.method} {request.url}: unexpected body\n"
            f"expected: {expected_body}\n"
            f"actual:   {actual_body}"
        )
    except:
        logger.info("Missing JSON response")
        assert False, "Missing JSON response"


def remove_all_device_containers(docker_client):
    for container in docker_client.containers.list(all=True, filters={"name": container_name("")}):
        if container.name.startswith(container_name("")):
            container.remove(force=True)


def create_device(docker_client, device_id):
    body = {"audio_config": DEVICE_AUDIO_CONFIG, "device_id": device_id}
    logger.info(f"Send POST {BASE_URL}/devices, {body}")
    response = requests.post(
        f"{BASE_URL}/devices",
        json=body,
        timeout=TIMEOUT_SECONDS,
    )
    expect_status(response, 201)
    expect_json(response, {"msg": f"container '{container_name(device_id)}' was successfully created"})
    logger.info(f"Check docker container '{container_name(device_id)}' exists")
    assert container_exists(docker_client, container_name(device_id)), (
        f"POST /devices: docker container '{container_name(device_id)}' was not created"
    )


@pytest.fixture(scope="module")
def docker_client():
    client = docker.from_env()
    yield client
    client.close()


@pytest.fixture
def created_device_ids():
    # tests append device IDs before creating them and remove them once deleted,
    # so anything left here is cleaned up even if the test failed midway
    device_ids = []
    yield device_ids
    for device_id in device_ids:
        try:
            requests.delete(f"{BASE_URL}/devices/{device_id}", timeout=TIMEOUT_SECONDS)
        except requests.RequestException:
            pass

@pytest.fixture(scope="session", autouse=True)
# Smoke test
def api_is_up():
    try:
        response = requests.get(f"{BASE_URL}/health/check", timeout=TIMEOUT_SECONDS)
        response.raise_for_status()
    except requests.RequestException as e:
        pytest.exit(f"API at {BASE_URL} is not reachable: {e}", returncode=1)



def test_device_audio_options():
    try:
        response = requests.get(f"{BASE_URL}/audio/options", timeout=TIMEOUT_SECONDS)
        expect_status(response, 200)
        expect_json(response, {
            "allowed_num_channels": [1, 2],
            "allowed_sample_rates": [8000, 12000, 16000, 24000, 48000],
        })
    except Exception as err:
        logger.info(f"[ERROR] {err}")
        raise err

@pytest.mark.dependency()
def test_upload_audio():
    try:
        logger.info(f"Send POST {BASE_URL}/audio, file:{AUDIO_FILE_NAME}")
        response = requests.post(f"{BASE_URL}/audio", files={"file": (AUDIO_FILE_NAME, AUDIO_FILE_BYTES)},
                                timeout=TIMEOUT_SECONDS)
        expect_status(response, 201)
        expect_json(response, {
            "msg": f"File {AUDIO_FILE_NAME} created successfully"
        })
        response = requests.get(f"{BASE_URL}/audio", params={"file_name": AUDIO_FILE_NAME},
                                timeout=TIMEOUT_SECONDS)
        expect_status(response, 200)

        logger.info(f"Check GET /audio Content-Length equals size of {AUDIO_FILE_NAME} ({len(AUDIO_FILE_BYTES)} bytes)")
        assert response.headers.get("Content-Length") == str(len(AUDIO_FILE_BYTES)), (
            f"GET /audio: Content-Length {response.headers.get('Content-Length')} "
            f"does not match size of {AUDIO_FILE_NAME} ({len(AUDIO_FILE_BYTES)})"
        )
        logger.info("Check GET /audio Content-Type is exactly 'audio/x-wav'")
        assert response.headers.get("Content-Type") == "audio/x-wav", (
            f"GET /audio: expected Content-Type 'audio/x-wav', got '{response.headers.get('Content-Type')}'"
        )

        logger.info(f"Check GET /audio/list contains {AUDIO_FILE_NAME} on some page")
        page = 1
        while True:
            response = requests.get(f"{BASE_URL}/audio/list", params={"page": page},
                                    timeout=TIMEOUT_SECONDS)
            expect_status(response, 200)
            body = response.json()
            if AUDIO_FILE_NAME in [item["name"] for item in body["items"]]:
                break
            assert page < body["metadata"]["total_pages"], (
                f"GET /audio/list: {AUDIO_FILE_NAME} not found in any of "
                f"{body['metadata']['total_pages']} page(s)"
            )
            page += 1
    except Exception as err:
        logger.error(f"{err}")
        raise err


@pytest.mark.dependency(depends=["test_upload_audio"])
def test_simulated_device_lifecycle(docker_client, created_device_ids):
    try:
        device_id = str(uuid.uuid4())

        # STEP 1: create device
        created_device_ids.append(device_id)
        create_device(docker_client, device_id)

        # STEP 2: get device audio config
        response = requests.get(f"{BASE_URL}/devices/{device_id}/config", timeout=TIMEOUT_SECONDS)
        expect_status(response, 200)
        expect_json(response, DEVICE_AUDIO_CONFIG)

        # STEP 3: stop device
        response = requests.delete(f"{BASE_URL}/devices/{device_id}", timeout=TIMEOUT_SECONDS)
        expect_status(response, 200)
        created_device_ids.remove(device_id)
        logger.info(f"Check docker container '{container_name(device_id)}' no longer exists")
        assert not container_exists(docker_client, container_name(device_id)), (
            f"DELETE /devices/{device_id}: docker container '{container_name(device_id)}' still exists"
        )
    except Exception as err:
        logger.info(f"[ERROR] {err}")
        raise err



@pytest.mark.dependency(depends=["test_simulated_device_lifecycle"])
def test_stop_all_devices(docker_client, created_device_ids):
    try:
        # PRECONDITION 1: no device containers exist
        remove_all_device_containers(docker_client)

        # PRECONDITION 2: create 5 devices
        device_ids = [str(uuid.uuid4()) for _ in range(5)]
        for device_id in device_ids:
            created_device_ids.append(device_id)
            create_device(docker_client, device_id)

        # STEP 1: stop all devices
        response = requests.delete(f"{BASE_URL}/devices", timeout=TIMEOUT_SECONDS)
        expect_status(response, 200)
        created_device_ids.clear()
        logger.info(f"Check DELETE /devices responds with the IDs of the {len(device_ids)} created devices (order ignored)")
        assert sorted(response.json()) == sorted(device_ids), (
            f"DELETE /devices: unexpected list of stopped devices\n"
            f"expected: {sorted(device_ids)}\n"
            f"actual:   {sorted(response.json())}"
        )
        for device_id in device_ids:
            logger.info(f"Check docker container '{container_name(device_id)}' no longer exists")
            assert not container_exists(docker_client, container_name(device_id)), (
                f"DELETE /devices: docker container '{container_name(device_id)}' still exists"
            )
    except Exception as err:
        logger.info(f"[ERROR] {err}")
        raise err

def upload_audio():
    try:
        return requests.post(f"{BASE_URL}/audio", files={"file": (AUDIO_FILE_NAME, AUDIO_FILE_BYTES)},
                            timeout=TIMEOUT_SECONDS)
    except Exception as err:
        logger.info(f"[ERROR] {err}")
        raise err

@pytest.mark.dependency(depends=["test_stop_all_devices"])
def test_conflict_replace_audio_file(docker_client, created_device_ids):
    try:
        # PRECONDITION 1: create 5 devices with the same DEVICE_AUDIO_CONFIG
        device_ids = [str(uuid.uuid4()) for _ in range(5)]
        for device_id in device_ids:
            created_device_ids.append(device_id)
            create_device(docker_client, device_id)

        # STEP 1: replacing the audio file used by running devices is rejected
        response = upload_audio()
        expect_status(response, 409)
        body = response.json()
        logger.info("Check POST /audio conflict message")
        assert body.get("msg") == f"Cannot updated file {AUDIO_FILE_NAME} because one or more active devices are currently using it", (
            f"POST /audio: unexpected msg: {body.get('msg')}"
        )
        logger.info("Verify that every running device using the config was identified")
        assert sorted(body.get("device_ids", [])) == sorted(device_ids), (
            f"POST /audio: unexpected device_ids\n"
            f"expected: {sorted(device_ids)}\n"
            f"actual:   {sorted(body.get('device_ids', []))}"
        )

        # POSTCONDITION: stop all devices
        response = requests.delete(f"{BASE_URL}/devices", timeout=TIMEOUT_SECONDS)
        expect_status(response, 200)
        created_device_ids.clear()
    except Exception as err:
        logger.info(f"[ERROR] {err}")
        raise err

@pytest.mark.dependency(depends=["test_conflict_replace_audio_file"])
def test_successful_replace_audio_file():
    try:
        # PRECONDITION 1: no devices are running
        response = requests.delete(f"{BASE_URL}/devices", timeout=TIMEOUT_SECONDS)
        expect_status(response, 200)

        # STEP 1: replacing the file succeeds now that no device uses it
        response = upload_audio()
        expect_status(response, 201)
        expect_json(response, {"msg": f"File {AUDIO_FILE_NAME} replaced successfully"})
    except Exception as err:
        logger.info(f"[ERROR] {err}")
        raise err
