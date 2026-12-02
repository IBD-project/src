# ETAPA 1: Build Rust
FROM rust:alpine AS builder

# Toolchain pentru C/C++, CMake, pkgconf si clang/bindgen
RUN apk add --no-cache \
    musl-dev \
    cmake \
    make \
    g++ \
    gcc \
    clang \
    clang-dev \
    llvm-dev \
    pkgconf \
    autoconf \
    automake \
    libtool \
    git

# Setare cale explicita pentru bindgen (necesara pentru crate-uri sys precum audiopus)
ENV LIBCLANG_PATH=/usr/lib

WORKDIR /usr/src/app

# Optimizare cache pentru dependintele Cargo
COPY Cargo.toml Cargo.lock* ./
RUN mkdir src && echo "fn main() {}" > src/main.rs

RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/usr/src/app/target \
    cargo build --release

COPY src/ ./src

RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/usr/src/app/target \
    touch src/main.rs && \
    cargo build --release && \
    cp target/release/sim-audio-opus-streamer /usr/src/app/sim-audio-opus-streamer


# ETAPA 2: Runtime (foloseste aceeasi versiune de Alpine)
FROM alpine:latest

# ca-certificates: root CAs for wss:// (rustls native roots)
RUN apk add --no-cache libgcc libstdc++ ca-certificates
WORKDIR /app

# Binarul din ETAPA 1
COPY --from=builder /usr/src/app/sim-audio-opus-streamer .

CMD ["sh", "-c", "./sim-audio-opus-streamer; echo 'The executable has stopped. Keeping the container running....'; tail -f /dev/null"]
