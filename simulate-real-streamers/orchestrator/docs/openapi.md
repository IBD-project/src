# orchestrator (0.1.0)

**Spec:** OpenAPI 3.1.0

## Table of contents

- [Health Check](#health-check)
  - [GET /health/check](#get-healthcheck)
  - [GET /health/check/stream-relay](#get-healthcheckstream-relay)
- [Settings](#settings)
  - [GET /audio/options](#get-audiooptions)
- [Audio Streamers](#audio-streamers)
  - [GET /audio-streamers](#get-audio-streamers)
  - [POST /audio-streamers](#post-audio-streamers)
  - [DELETE /audio-streamers](#delete-audio-streamers)
  - [DELETE /audio-streamers/{id}](#delete-audio-streamersid)
  - [GET /audio-streamers/{id}/config](#get-audio-streamersidconfig)
  - [GET /audio-streamers/{id}/logs](#get-audio-streamersidlogs)
- [Audio Storage](#audio-storage)
  - [GET /audio](#get-audio)
  - [POST /audio](#post-audio)
  - [GET /audio/list](#get-audiolist)

## Health Check

Service health check

### GET /health/check

`health_check`

**Health Check**

Health Check

#### Parameters

None.

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Return status of  | `application/json` | `MsgResponse` |

##### 200 OK – `MsgResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `msg` | string | no |  |  |

### GET /health/check/stream-relay

`stream_relay_health_check`

**Health Check**

Checks status flags updated by the background monitor worker for external services

#### Parameters

None.

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Get stream relay services health checks | `application/json` | `HealthStatusResponse` |

##### 200 OK – `HealthStatusResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `audio_gateway_ok` | boolean | no |  |  |
| `enc_keys_api_ok` | boolean | no |  |  |
| `message` | string | no |  |  |

## Settings

Application settings

### GET /audio/options

`get_audio_options`

**Get supported audio options**

#### Parameters

None.

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Get supported audio options | `application/json` | `AudioOptionsResponse` |

##### 200 OK – `AudioOptionsResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `allowed_num_channels` | array of integer (int32) | no | each min: 0 |  |
| `allowed_sample_rates` | array of integer (int32) | no | each min: 0 |  |

## Audio Streamers

Simulated audio streamers management

### GET /audio-streamers

`get_all_streamer_status`

**Get status of all audio streamers**

#### Parameters

None.

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Get all audio streamer status | `application/json` | array of `ListAudioStreamer` |
| 500 | An error occured | – | – |

##### 200 OK – array of `ListAudioStreamer`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| *(body)* | array of `ListAudioStreamer` | no |  |  |
| `[].status` | string | no |  |  |
| `[].streamer_id` | string (uuid) | no |  |  |

##### 500 Internal Server Error

No body.

### POST /audio-streamers

`create_simulated_streamer`

**Create a simulated audio streamer**

#### Parameters

None.

#### Request body

Required: yes

| Content-Type | Schema |
|---|---|
| `application/json` | `CreateAudioStreamerRequest` |

##### `application/json` – `CreateAudioStreamerRequest`

*No additional properties allowed.*

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `audio_config` | object (`AudioConfig`) \| null | yes |  |  |
| `audio_config.chunk_seconds` | integer (int64) | no | min: 0 |  |
| `audio_config.num_channels` | integer (int32, `u8`) | no | min: 0 |  |
| `audio_config.s3_audio_key` | string | no |  |  |
| `audio_config.sample_rate` | integer (int32, `u32`) | no | min: 0 |  |
| `streamer_id` | string (uuid) | no |  |  |

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 201 | Successfully created a simulated audio streamer | `application/json` | `MsgResponse` |
| 404 | No in-memory audio config was created for this audio streamer | `application/json` | `ErrResponse` |
| 500 | An error occured | – | – |

##### 201 Created – `MsgResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `msg` | string | no |  |  |

##### 404 Not Found – `ErrResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `err` | string | no |  |  |

##### 500 Internal Server Error

No body.

### DELETE /audio-streamers

`delete_all_simulated_streamers`

**Delete all simulated audio streamers**

#### Parameters

None.

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Successfully deleted all services (that simulate audio streamers) and return their UUID list | `application/json` | array of string (uuid) |
| 500 | An error occured | – | – |

##### 200 OK – array of string (uuid)

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| *(body)* | array of string (uuid) | no |  |  |

##### 500 Internal Server Error

No body.

### DELETE /audio-streamers/{id}

`delete_simulated_streamer`

**Delete a simulated audio streamer**

#### Parameters

| Name | In | Type | Required | Constraints | Description |
|---|---|---|---|---|---|
| `id` | path | string (uuid) | yes |  | Simulated audio streamer UUID |

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Successfully deleted target service | – | – |
| 404 | Target service not found | – | – |
| 500 | An error occured | – | – |

##### 200 OK

No body.

##### 404 Not Found

No body.

##### 500 Internal Server Error

No body.

### GET /audio-streamers/{id}/config

`get_streamer_audio_config`

**Retrieve audio streamer audio config**

#### Parameters

| Name | In | Type | Required | Constraints | Description |
|---|---|---|---|---|---|
| `id` | path | string (uuid) | yes |  |  |

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Successfully retrieved audio streamer audio config | – | – |
| 500 | An error occured | – | – |

##### 200 OK

No body.

##### 500 Internal Server Error

No body.

### GET /audio-streamers/{id}/logs

`stream_service_logs_sse`

**Stream service logs over SSE**

Streams Docker service logs for the simulated audio streamer as Server-Sent Events

#### Parameters

| Name | In | Type | Required | Constraints | Description |
|---|---|---|---|---|---|
| `id` | path | string (uuid) | yes |  | Simulated audio streamer UUID |

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Server-sent events stream of service logs | `text/event-stream` | – |
| 500 | An error occurred | – | – |

##### 200 OK

Content-Type `text/event-stream`, no schema.

##### 500 Internal Server Error

No body.

## Audio Storage

Audio File System

### GET /audio

`download_audio_handler`

**Download audio file**

#### Parameters

| Name | In | Type | Required | Constraints | Description |
|---|---|---|---|---|---|
| `file_name` | query | string | yes |  |  |

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Audio file retrieved successfully | `audio/*` | array of integer (int32) |
| 400 | Invalid requested file | – | – |

##### 200 OK – array of integer (int32)

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| *(body)* | array of integer (int32) | no | each min: 0 |  |

##### 400 Bad Request

No body.

### POST /audio

`upload_audio_handler`

**Upload audio file**

#### Parameters

None.

#### Request body

Required: yes

Audio file to upload

| Content-Type | Schema |
|---|---|
| `multipart/form-data` | `UploadAudioRequest` |

##### `multipart/form-data` – `UploadAudioRequest`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `file` | string (binary) | no |  |  |

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 201 | Audio file uploaded (created/replaced) successfully | `application/json` | `MsgResponse` |
| 400 | Invalid or missing audio file | `application/json` | `ErrResponse` |
| 409 | Cannot modify this file because one or more active audio streamers are currently using it | `application/json` | `AudioConflictResponse` |
| 500 | Internal server error occured | – | – |

##### 201 Created – `MsgResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `msg` | string | no |  |  |

##### 400 Bad Request – `ErrResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `err` | string | no |  |  |

##### 409 Conflict – `AudioConflictResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `msg` | string | no |  |  |
| `streamer_ids` | array of string (uuid) | no |  |  |

##### 500 Internal Server Error

No body.

### GET /audio/list

`list_audio_entries`

**List audio entries**

#### Parameters

| Name | In | Type | Required | Constraints | Description |
|---|---|---|---|---|---|
| `page` | query | integer (int64) | no | min: 0 |  |
| `page_size` | query | string (`PageSize`) | no |  | See below. |

**`page_size` allowed values:**
- `20`
- `25`
- `50`
- `100`

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Audio entries list retrieved successfully | `application/json` | `FileSystemEntriesPage` |
| 400 | Invalid queyr params | `application/json` | `ErrResponse` |
| 500 | Internal error occured | – | – |

##### 200 OK – `FileSystemEntriesPage`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `items` | array of `FileSystemEntry` | no |  |  |
| `items[].fs_type` | string (`FileSystemType`) | no |  | See below. |
| `items[].name` | string | no |  |  |
| `metadata` | object (`PageMetadata`) | no |  |  |
| `metadata.current_page` | integer (int64) | no | min: 0 |  |
| `metadata.page_size` | integer (int64) | no | min: 0 |  |
| `metadata.total_items` | integer (int64) | no | min: 0 |  |
| `metadata.total_pages` | integer (int64) | no | min: 0 |  |

**`items[].fs_type` allowed values:**
- `Folder`
- `File`

##### 400 Bad Request – `ErrResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `err` | string | no |  |  |

##### 500 Internal Server Error

No body.
