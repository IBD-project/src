# Sound Analysis | Product Requirements


## 1. System Description (Non-Negotiable)

The project aims to design and implement a scalable software system for collecting, processing, analyzing and
automatically classifying audio signals.

The system will identify and classify various types of sounds, such as:
- human speech
- music
- ambient noise
- sounds produced by vehicles or industrial equipment
- other acoustic events

To do this, it will analyze characteristics of the audio signals, such as frequency, amplitude, frequency spectrum,
signal energy, and temporal and spectral features.

> These requirements are non-negotiable. Everything else in this PRD must align with this section.


## 2. Actors

- **Streamer**: a device that sends audio to the system.
- **User**: a person who views/listens to the audio streams.
- **Admin**: a person who uploads custom reference sounds (see 7.2).

Streamers and users are distinct.

How each actor interacts with the app:

| Actor | Interaction | Protocol | Section |
|---|---|---|---|
| Streamer | pushes audio chunks | WebSocket | 5.1, 5.2 |
| User | views/listens to real-time streams in the DVR UI | HLS | 5.3 |
| User | uploads an audio file for batch analysis | HTTP POST | 3, 4 |
| Admin | uploads custom reference sounds | HTTP POST | 7.2 |

Streamers and users never interact directly. A user is not linked to any streamer, so every user can view every
stream. User accounts, user authorization and device ownership are business logic and out of scope (see 8).


## 3. Audio Ingestion

The system collects audio in two ways:
- **Real-time processing**: short audio packets (chunks) flow continuously over a WebSocket connection.
- **Batch processing**: the user sends an audio file via HTTP POST, and the server responds with a classification.


## 4. Batch Audio Requests

> Side quest.

Given an uploaded audio file, the server responds with a JSON array containing:
- frequency
- amplitude
- frequency spectrum
- signal energy


## 5. Real-Time Audio Pipeline

> Application core.


### 5.1 Ingestion and Processing

Multiple streams arrive at the same time. A gateway receives them and places the chunks into a message queue
(e.g. Kafka).

The queue has two consumers:
1. **Disk saver**: groups chunks by stream source into 6-seconds chunks and writes them to MinIO (S3) storage.
2. **Processor**: feeds chunks into the ML Ops pipeline.

### 5.2 Streamer–Server Protocol

Streamers and the server must speak the same protocol.

Example: over a WebSocket connection, every N seconds the streamer sends an N-second audio chunk.

### 5.3 Viewing Real-Time Streams

- The application must serve real-time streams to users without noticeable delay.
- Audio compression is out of scope.
- Suggested server-to-user protocol: HLS, with 6-second segments.
- The UI must present the audio livestream as a DVR, with a bar-chart histogram and the option to place the cursor
  at a specific date.


## 6. Security

Encryption is not a mandatory requirement.

To evaluate: would adding an encryption layer over the real-time audio streams add real value in an academic
project, or would it later raise a "who asked?" reaction?

### Decision

`wss://` (WebSocket over TLS) is nice to have. No custom encryption layer.

- `wss://` encrypts every byte of every WebSocket frame, framing included. TLS splits the stream into records of
  up to 16 KB. Records do not map 1:1 to TCP packets or WebSocket messages.
- Cost is negligible. Measured with `openssl speed` on a dev laptop: AES-128-GCM ~8.6 GB/s, ChaCha20-Poly1305
  ~3.4 GB/s, single core.
- A 500 ms PCM chunk (16 KB at 16 kHz mono, ~88 KB at 44.1 kHz stereo) encrypts in ~2-10 µs.
- The TLS handshake costs 1 RTT (TLS 1.3), once per connection, not per chunk.
- Latency comes from chunk buffering, network RTT and the 6 s HLS segments, not from encryption.
- Custom or end-to-end chunk encryption is rejected. The processor needs plaintext audio, so the server must hold
  the keys. The result is TLS again, plus key management.
- Unverified: cost on low-power streamer hardware (e.g. microcontrollers). Laptop numbers assume hardware AES.


## 7. Reference Sound Library

The sounds that incoming audio is classified against.

### 7.1 Public Datasets

The project will probably use existing public datasets:
- [ESC-50](https://github.com/karolpiczak/ESC-50)
- [UrbanSound8K](https://github.com/ravising-h/Urbansound8k)

These datasets are only building blocks for the acoustic classification engine.

Tentative approach: iterate over their sounds and store each sound's metadata:
- frequency spectrum
- signal energy
- temporal and spectral features

### 7.2 Custom Sounds

The system must support custom sounds to classify against.

- The app admin uploads them via HTTP POST: one request per audio file, or multiple requests for an entire
  category of sounds.
- Once uploaded, the sounds are loaded and used for subsequent streams.

## 8. Out of Scope (Current Version)

The current version provides the infrastructure that sits below audio classification. The following are out of
scope:
- ML Ops
- actually performing classification
- supervised learning
- any business logic that is not required by Section 1 (e.g. user accounts, user authorization, device ownership)
