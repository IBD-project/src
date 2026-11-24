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


## 2. Audio Ingestion

The system collects audio in two ways:
- **Real-time processing**: short audio packets (chunks) flow continuously over a WebSocket connection.
- **Batch processing**: the user sends an audio file via HTTP POST, and the server responds with a classification.


## 3. Batch Audio Requests

> Side quest.

Given an uploaded audio file, the server responds with a JSON array containing:
- frequency
- amplitude
- frequency spectrum
- signal energy


## 4. Real-Time Audio Pipeline

> Application core.

### 4.1 Terminology

- **Streamer**: a device that sends audio to the system.
- **User**: a person who views/listens to the audio streams.

Streamers and users are distinct.

### 4.2 Ingestion and Processing

Multiple streams arrive at the same time. A gateway receives them and places the chunks into a message queue
(e.g. Kafka).

The queue has two consumers:
1. **Disk saver**: groups chunks by stream source into 1-minute chunks and writes them to MinIO (S3) storage.
2. **Processor**: feeds chunks into the ML Ops pipeline.

### 4.3 Streamer–Server Protocol

Streamers and the server must speak the same protocol.

Example: over a WebSocket connection, every N seconds the streamer sends an N-second audio chunk.

### 4.4 Viewing Real-Time Streams

- The application must serve real-time streams to users without noticeable delay.
- Audio compression is out of scope.
- Suggested server-to-user protocol: HLS, with 6-second segments.
- The UI must present the audio livestream as a DVR, with a bar-chart histogram and the option to place the cursor
  at a specific date.


## 5. Security (Open Question)

Encryption is not a mandatory requirement.

To evaluate: would adding an encryption layer over the real-time audio streams add real value in an academic
project, or would it later raise a "who asked?" reaction?


## 6. Out of Scope (Current Version)

The current version provides the infrastructure that sits below audio classification. The following are out of
scope:
- ML Ops
- actually performing classification
- supervised learning
