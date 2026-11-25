# STAGE 1: BASE (chef)
FROM rust:1.94-bookworm AS chef

RUN cargo install cargo-chef

WORKDIR /app


# 2. PLAN (dependency graph)
FROM chef AS planner

COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY migrations ./migrations

RUN cargo chef prepare --recipe-path recipe.json


# 3. BUILD DEPS (heavy cache layer)
FROM chef AS builder

COPY --from=planner /app/recipe.json recipe.json

RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/target \
    cargo chef cook --release --recipe-path recipe.json


# 4. FINAL BUILD
COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY migrations ./migrations

RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/target \
    cargo build --release && \
    cp target/release/core-backend /app/core-backend


# 5. RUNTIME (on glibc)
FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=builder /app/core-backend .

EXPOSE 8080
CMD ["./core-backend"]
