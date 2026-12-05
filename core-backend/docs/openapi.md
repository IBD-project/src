# core-backend (0.1.0)

**Spec:** OpenAPI 3.1.0

## Table of contents

- [Health](#health)
  - [GET /health/check](#get-healthcheck)
- [Streamers](#streamers)
  - [GET /streamers](#get-streamers)
  - [POST /streamers](#post-streamers)
  - [GET /streamers/{id}](#get-streamersid)
  - [DELETE /streamers/{id}](#delete-streamersid)
  - [PATCH /streamers/{id}](#patch-streamersid)

## Health

Service health endpoints

### GET /health/check

`health_check`

**Health check**

#### Parameters

None.

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Service is healthy | `text/plain` | string |

##### 200 OK – string

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| *(body)* | string | no |  |  |

## Streamers

Streamer CRUD endpoints

### GET /streamers

`list_streamers`

**List streamers (paginated, ascending by created_at)**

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
| 200 | Page of streamers, oldest first | `application/json` | `PaginatedResponse_StreamerResponse` |
| 400 |  | `application/json` | `ErrResponse` |
| 500 |  | `application/json` | `ErrResponse` |

##### 200 OK – `PaginatedResponse_StreamerResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `items` | array of object | no |  |  |
| `items[].created_at` | string (date-time) | no |  |  |
| `items[].id` | string (uuid) | no |  |  |
| `items[].name` | string | no |  |  |
| `metadata` | object (`PageMetadata`) | no |  |  |
| `metadata.current_page` | integer (int64) | no | min: 0 |  |
| `metadata.page_size` | integer (int64) | no | min: 0 |  |
| `metadata.total_items` | integer (int64) | no | min: 0 |  |
| `metadata.total_pages` | integer (int64) | no | min: 0 |  |

##### 400 Bad Request – `ErrResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `err` | string | no |  |  |

##### 500 Internal Server Error – `ErrResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `err` | string | no |  |  |

### POST /streamers

`create_streamer`

**Create a streamer**

#### Parameters

None.

#### Request body

Required: yes

| Content-Type | Schema |
|---|---|
| `application/json` | `CreateStreamerRequest` |

##### `application/json` – `CreateStreamerRequest`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `name` | string | no |  |  |

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 201 | Streamer created | `application/json` | `StreamerResponse` |
| 409 | A streamer with this name already exists | – | – |
| 500 |  | `application/json` | `ErrResponse` |

##### 201 Created – `StreamerResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `created_at` | string (date-time) | no |  |  |
| `id` | string (uuid) | no |  |  |
| `name` | string | no |  |  |

##### 409 Conflict

No body.

##### 500 Internal Server Error – `ErrResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `err` | string | no |  |  |

### GET /streamers/{id}

`get_streamer`

**Get a streamer by id**

#### Parameters

| Name | In | Type | Required | Constraints | Description |
|---|---|---|---|---|---|
| `id` | path | string (uuid) | yes |  | Streamer id |

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 |  | `application/json` | `StreamerResponse` |
| 404 | No streamer with this id | – | – |
| 500 |  | `application/json` | `ErrResponse` |

##### 200 OK – `StreamerResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `created_at` | string (date-time) | no |  |  |
| `id` | string (uuid) | no |  |  |
| `name` | string | no |  |  |

##### 404 Not Found

No body.

##### 500 Internal Server Error – `ErrResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `err` | string | no |  |  |

### DELETE /streamers/{id}

`delete_streamer`

**Delete a streamer (hard delete)**

#### Parameters

| Name | In | Type | Required | Constraints | Description |
|---|---|---|---|---|---|
| `id` | path | string (uuid) | yes |  | Streamer id |

#### Request body

None.

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Streamer permanently deleted | `application/json` | `MsgResponse` |
| 404 |  | `application/json` | `MsgResponse` |
| 500 |  | `application/json` | `ErrResponse` |

##### 200 OK – `MsgResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `msg` | string | no |  |  |

##### 404 Not Found – `MsgResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `msg` | string | no |  |  |

##### 500 Internal Server Error – `ErrResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `err` | string | no |  |  |

### PATCH /streamers/{id}

`update_streamer`

**Update a streamer's name**

#### Parameters

| Name | In | Type | Required | Constraints | Description |
|---|---|---|---|---|---|
| `id` | path | string (uuid) | yes |  | Streamer id |

#### Request body

Required: yes

| Content-Type | Schema |
|---|---|
| `application/json` | `UpdateStreamerRequest` |

##### `application/json` – `UpdateStreamerRequest`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `name` | string | no |  |  |

#### Responses

| Status | Description | Content-Type | Schema |
|---|---|---|---|
| 200 | Streamer updated | `application/json` | `StreamerResponse` |
| 404 |  | `application/json` | `ErrResponse` |
| 409 | A streamer with this name already exists | – | – |
| 500 |  | `application/json` | `ErrResponse` |

##### 200 OK – `StreamerResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `created_at` | string (date-time) | no |  |  |
| `id` | string (uuid) | no |  |  |
| `name` | string | no |  |  |

##### 404 Not Found – `ErrResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `err` | string | no |  |  |

##### 409 Conflict

No body.

##### 500 Internal Server Error – `ErrResponse`

| Field | Type | Optional | Constraints | Description |
|---|---|---|---|---|
| `err` | string | no |  |  |
