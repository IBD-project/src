# frontend

React SPA for listening to real-time audio streams and rewinding them (DVR), served by nginx.
It talks to `hls-server` (playlists, segment timeline, media) and `core-backend` (stream list, health).
UI rules: [DESIGN.md](DESIGN.md).

## Stack

Versions are pinned exactly in `package.json`, as published on npmjs.com on 2026-12-02.

- React 19.3.1, TypeScript 7.0.2, Vite 8.4.1 (`@vitejs/plugin-react` 6.3.1)
- `hls.js` 1.7.4: HLS over Media Source Extensions (Opus in fMP4)
- `@tanstack/react-query` 5.108.4 (server state), `@tanstack/react-router` 1.170.46 (routes)
- Docker: `node:26.14.0-alpine` (build), `nginx:1.30.8-alpine` (serve)

## Run

```sh
# Dev server with the backends on their published ports (8082, 8080)
npm install
npm run dev            # http://localhost:5173

# Other backend addresses
HLS_SERVER_URL=http://host:8082 CORE_BACKEND_URL=http://host:8080 npm run dev

npm run typecheck
npm run build          # typecheck + dist/

# Whole stack
docker compose up --build frontend   # http://localhost:3000
```

## Routing

| Browser path | Goes to | Prefix |
|---|---|---|
| `/hls/*` | `hls-server:8082` | stripped |
| `/api/*` | `core-backend:8080` | stripped |
| anything else | `dist/`, SPA fallback to `index.html` | — |

nginx does this in Docker (`nginx.conf`), and the Vite proxy does it in dev (`vite.config.ts`).
Because of `docker-compose.yml`, `hls-server` and `core-backend` also join `web-net`.

## Backend contract still missing

`GET /api/streams` (core-backend `GET /streams`) is **proposed**, not implemented:

```json
[{ "id": "uuid", "name": "string | null", "created_at": "RFC 3339" }]
```

It mirrors the `stream` table in `core-backend/migrations/001_init.sql`. Until it exists, the stream list shows an
error state. A stream can still be opened directly at `/streams/<uuid>`.

## Layout

```text
src/
├── api/          # hls-server and core-backend clients, response types
├── hooks/        # TanStack Query hooks, hls.js player, Web Audio graph, canvas helpers
├── state/        # rmsStore: RMS per (stream, segment) measured from played audio
├── lib/          # time, audio (dB), timeline, canvas token helpers
├── components/
│   ├── ui/       # reusable primitives (Button, Badge, Card, States, Popup, Toast…)
│   ├── charts/   # canvas charts (SegmentHistogram, Oscilloscope, Spectrum, LevelMeter, BarCanvas)
│   ├── player/   # DvrPlayer and its parts, useDvrController (live/DVR state machine)
│   ├── streams/  # stream list
│   └── layout/   # AppShell (sidebar)
├── pages/        # StreamsPage
└── styles/       # tokens.css, base.css, components.css, streams.css
public/worklets/rms-processor.js   # AudioWorklet: exact sum of squares per ~100 ms
```

## Notes

- RMS is computed in the browser, only for audio that was played, and kept in memory for the session.
  AudioWorklet needs a secure context (https or `localhost`). Over plain http on a LAN IP, RMS falls back to
  sampling the analyser, and the UI shows "approx.".
- The browser must support Media Source Extensions with Opus in fMP4. Safari is out of scope (ARCHITECTURE §05).
