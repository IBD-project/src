# Rust Code Style Guide

> Standards and conventions for writing clean, consistent, and maintainable Rust code in this
> project.

## 01 Purpose

This document defines the coding standards, conventions, and best practices to keep our Rust
codebase clean, consistent, and easy to maintain. It applies to all contributors, including human
developers and AI coding agents.

## 02 General Principles

- Write clean, readable, and self-explanatory code
- Keep it simple and avoid premature optimization
- Follow consistency over personal preference
- Prefer clarity over cleverness
- Make code easy to maintain and scale
- Follow this guide and existing code patterns

## 03 Technology & Stack

- [ ] Use Rust (Edition 2024) for all backend services
- [ ] Tokio as the async runtime
- [ ] Axum for HTTP and WebSocket services
- [ ] `utoipa` for OpenAPI / Swagger UI documentation
- [ ] `tracing` / `tracing-subscriber` and `log` for structured logging
- [ ] `rustfmt` and `clippy` for formatting and linting

## 04 File & Folder Structure

- [ ] Use `kebab-case` for crate and service folders (e.g. `audio-gateway`)
- [ ] Use `snake_case` for Rust modules and files (e.g. `audio_ingest.rs`)
- [ ] Keep modules small and focused
- [ ] Group related handlers, models, and helpers together
- [ ] Follow the structure defined in `ARCHITECTURE.md`
- [ ] Avoid creating unnecessary files

## 05 Naming Conventions

- **Crates / Folders**: `kebab-case` (e.g. `audio-gateway`)
- **Modules / Files**: `snake_case` (e.g. `audio_ingest.rs`)
- **Functions / Variables**: `snake_case` (e.g. `get_env_var`, `core_db_url`)
- **Types / Structs / Enums / Traits**: `PascalCase` (e.g. `AppState`, `CreateUserRequest`)
- **Constants**: `UPPER_SNAKE_CASE` (e.g. `MAX_RETRIES`)
- **Environment Variable Constants**: `ENV_` prefix in `UPPER_SNAKE_CASE` (e.g. `ENV_KAFKA_BROKER`)

## 06 Code Formatting

- [ ] Use `rustfmt` (`cargo fmt`) for consistent formatting
- [ ] 4 spaces for indentation
- [ ] Trailing commas in multi-line blocks, structs, and function arguments
- [ ] Line length: 100 characters
- [ ] Organize imports consistently (`std`, external crates, internal `crate::` modules)
- [ ] Run `cargo fmt` and `cargo clippy` before committing

## 07 Application Entrypoint & Configuration

- [ ] Keep the `main` function signature identical across all projects (returns nothing / `()`)
- [ ] Initialize the `tracing_subscriber` logging system at the start of `main`
- [ ] Define environment variable keys as `ENV_*` constants in `main.rs` right after `mod` and
      `use` sections, placed immediately after application constants

```rust
const APP_CONST: ...;

const ENV_KAFKA_BROKER: &str = "KAFKA_BROKER";
const ENV_KAFKA_AUDIO_LIVESTREAMS_TOPIC: &str = "KAFKA_AUDIO_LIVESTREAMS_TOPIC";

const ENV_REDIS_HOST: &str = "REDIS_HOST";
const ENV_REDIS_PORT: &str = "REDIS_PORT";
const ENV_REDIS_PASSWORD: &str = "REDIS_PASSWORD";
const ENV_REDIS_DB: &str = "REDIS_DB";

fn get_env_var(key: &str) -> String {
    env::var(key)
        .expect(&format!("{} environment variable is not set", key))
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::from_default_env()
                .add_directive(tracing::Level::INFO.into()),
        )
        .init();

    let core_db_url = get_env_var(ENV_CORE_DB_URL);
    let core_db: DatabaseConnection = connect_db(&core_db_url).await;

    ...
}
```

## 08 Endpoint Handlers & OpenAPI

- [ ] Expose `/swagger-ui` with the generated OpenAPI spec at `/api-doc/openapi.json` in every REST
      API using `utoipa_swagger_ui::{Config, SwaggerUi}`
- [ ] Annotate all endpoint handlers with `#[utoipa::path(...)]` for Swagger UI documentation
- [ ] Follow the `utoipa::path` attribute order:
  1. HTTP method (`get`, `post`, etc.)
  2. `path`
  3. `params`
  4. `responses` (per entry: `status`, `body`, `description`)
  5. `tag`
  6. `summary`
  7. `description` (omit if `summary` already speaks for itself)
- [ ] Follow the handler argument order:
  1. `ConnectInfo`
  2. `Method`
  3. `MatchedPath`
  4. `State`
  5. `Path` (and protocol extractors such as `WebSocketUpgrade` when applicable)
  6. `Json`
- [ ] Log incoming requests with client address, HTTP method, matched path, and key parameters

```rust
    let swagger_config = Config::new(["/api-doc/openapi.json"])
        .use_base_layout()
        .deep_linking(true);

    let webserver = Router::new()
        .merge(
            SwaggerUi::new("/swagger-ui")
                .url("/api-doc/openapi.json", ApiDoc::openapi())
                .config(swagger_config),
        )
        .merge(routes::router())
        .with_state(state);
```

```rust
#[utoipa::path(
    get,
    path = "/ws/audio/ingest/{device_id}",
    params(
        ("device_id" = Uuid, Path, description = "Target device ID")
    ),
    responses(
        (status = StatusCode::SWITCHING_PROTOCOLS, description = "Switching Protocols to WebSocket")
    ),
    tag = "Ingest Audio",
    summary = "EP used to ingest audio traffic",
    description = "IoT devices will use this endpoint to send audio livestreams",
)]
pub async fn ws_audio_ingest_handler(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    ws: WebSocketUpgrade,
    Path(device_id): Path<Uuid>,

    State(state): State<Arc<AppState>>,
) -> impl axum::response::IntoResponse {
    log::info!(
        "Request from {}: {} {} | device_id='{}'",
        addr,
        method,
        matched_path.as_str(),
        device_id
    );
    ...
}
```

```rust
#[utoipa::path(
    post,
    path = "",
    responses(
        (status = StatusCode::CREATED, body = UserDto, description = "User created successfully"),
        (status = StatusCode::BAD_REQUEST, body = ErrResponse, description = "Invalid request payload or validation failed"),
        (status = StatusCode::INTERNAL_SERVER_ERROR, body = ErrResponse, description = "An internal error occurred"),
    ),
    tag = "Users",
    summary = "Create User",
    description = "Creates a new **user** with the provided configuration. \
        Returns the newly created record with its assigned ID."
)]
pub async fn create_user(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    method: Method,
    matched_path: axum::extract::MatchedPath,

    State(state): State<Arc<AppState>>,
    Json(payload): Json<CreateUserRequest>,
) -> impl IntoResponse {
    log::info!(
        "Request from {}: {} {} | Payload: {:?}",
        addr,
        method,
        matched_path.as_str(),
        payload
    );
    ...
}
```

## 09 Error Handling

- [ ] Map errors to `String` in helper functions returning `Result`, as callers typically log
      errors directly without pattern-matching specific error variants

```rust
-> Result<(), String>
-> Result<T, String>
```

## 10 Comments & Documentation

- [ ] Write meaningful comments explaining *why*, not *what*
- [ ] Use `///` doc comments for public functions, structs, and modules
- [ ] Document non-obvious logic and architectural decisions
- [ ] Keep `README.md`, `ARCHITECTURE.md`, and OpenAPI annotations up to date
- [ ] Remove unused or unnecessary comments
