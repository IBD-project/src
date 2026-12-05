# Design System Guide

> Visual tokens, UI components and UX rules for the Sound Analysis frontend.
> Source of the visual language: `ui-design/` (static prototype). Implementation: `frontend/src/`.

## 01 Purpose

This document describes how screens in the Sound Analysis frontend are built: tokens, components, layout, states,
and the behaviour of the one screen that exists today, **Live streams / DVR** (PRD #5.3).

A new screen or component should be buildable from this document plus the code it points to, without guessing
colours, spacing or interaction patterns.

Scope of the current version:

- One view: live streams and DVR playback. The prototype's *Batch analysis* and *Reference library* views are not
  built yet; their prototypes stay in `ui-design/` as the reference for when they are.
- Dark theme only. All colours are tokens, so a light theme is a token override, not a component change.
- Desktop first (the prototype is desktop-only), with a working layout down to 375 px wide.

## 02 Design Principles

- **The timeline is the product.** The user's main questions are "is it live?", "where was there audio?" and "what
  did it sound like at time T?". The cursor, the histogram and the clock answer them; everything else is secondary.
- **Show only real data.** Nothing is simulated. A value the system does not have is shown as missing
  (`—`, "Not played yet", "No recording"), never estimated. Proposed or unimplemented backend features are labelled
  as such in the UI.
- **One time axis, wall-clock time.** Every time on screen is local wall-clock time from
  `EXT-X-PROGRAM-DATE-TIME` or `start_ts`, never media time (seconds into a playlist).
- **Dense but scannable.** Monospace, tabular numbers for times and measurements, so they do not jitter.
- **Tokens over values.** Components and canvas drawing read CSS custom properties; no raw hex, px font sizes or
  one-off spacing in components.
- **Every data view has four states:** content, loading (skeleton), empty, error.

## 03 Color Palette & Tokens

Defined in `src/styles/tokens.css`. Canvas code reads the same tokens through `token('--name')`
(`src/lib/canvas.ts`), so charts and CSS never diverge.

| Role | Token | Value | Use |
|---|---|---|---|
| Page background | `--bg` | `#0e1115` | Page, input fields, inset areas |
| Surface | `--panel` | `#151a20` | Cards, sidebar |
| Raised surface | `--panel-2` | `#1b2129` | Buttons, hovered rows |
| Overlay | `--overlay` | `#0b0e12` | Tooltip, pop-up, toast |
| Border | `--border` / `--border-strong` | `#252c36` / `#323b47` | Card edges / controls |
| Text | `--text` | `#e5e9ef` | Body |
| Muted text | `--muted` | `#8a93a2` | Captions, axis labels, secondary lines |
| Brand / primary | `--accent` | `#3db8a8` | Primary button, RMS bars, active nav, waveform |
| Primary text on brand | `--accent-fg` | `#062420` | Text on `--accent` |
| Brand, faded | `--accent-dim` / `--accent-soft` | 38 % / 12 % alpha | Bars after cursor / selected row |
| Cursor | `--cursor` | `#f2c14e` | DVR cursor, peak hold |
| Live | `--live` / `--live-fg` | `#ef5b5b` / `#ff8d8d` | Live dot, live edge, LIVE button |
| Success | `--ok` | `#4cc27f` | Service up, exact RMS |
| Warning | `--warn` | `#e5a83b` | Pop-up, approximate RMS |
| Danger | `--danger` | `#ef5b5b` | Errors, failed toasts |
| Info | `--info` | `#8fc1ff` | Informational badges |
| Spectrum | `--spectrum` | `#6aa8ff` | Frequency bars (distinct from time-domain teal) |
| Presence lane | `--lane` | teal, 55 % alpha | Recorded audio strip |
| Gap | `--gap` | red, 70 % alpha | No recording inside the recorded range |
| Chart grid | `--chart-grid` / `--chart-baseline` | white 6 % / 12 % | Grid lines, baseline |

Semantic badge tones (`ok`, `warn`, `live`, `danger`, `info`) each use a foreground, a `*-soft` background and a
`*-line` border token. `live` and `danger` share a palette on purpose: both mean "attention, red".

Colour is never the only signal: live status also has text ("Live", "Streaming"), gaps are explained in the
tooltip, and badges carry words.

## 04 Typography

- **Families:** `--font` is the system UI stack; `--mono` is `ui-monospace`, JetBrains Mono, Fira Code and fallbacks.
  No web fonts are loaded.
- **Scale** (tokens `--fs-*`):

| Token | Size | Use |
|---|---|---|
| `--fs-h1` | 22 px, 600 | Page title |
| `--fs-kpi` | 26 px, mono 600 | Cursor clock |
| `--fs-lg` | 18 px | Player title, stat values, info values (mono) |
| `--fs-h2` | 15 px, 600 | Card titles |
| `--fs-md` | 14 px | Body (base, line-height 1.45) |
| `--fs-sm` | 12 px | Captions, badges, legends, toolbar controls |
| `--fs-xs` | 11 px | Axis labels, stream ids, `ref` tags |

- `h3` is a section label: 12 px, uppercase, `0.06em` tracking, muted.
- Times, dBFS values, ids and object keys use `--mono` with `font-variant-numeric: tabular-nums`.
- Base size is 14 px rather than 16 px: this is a dense monitoring console. Do not go below 11 px.

## 05 Spacing, Radius & Layout

- **Spacing:** 4 px grid, tokens `--s-1` … `--s-8` (4, 8, 12, 16, 20, 24, 28, 32). The gap between stacked cards is
  14 px, inherited from the prototype.
- **Radius:** `--radius-xs` 4 px (segmented buttons, tags), `--radius-sm` 6 px (buttons, inputs, segmented control,
  tooltips, pop-ups), `--radius` 10 px (cards), `--radius-full` (badges, pills, play button).
- **Control heights:** `--control-h` 34 px, `--control-h-sm` 28 px. Touch-critical controls (play button, stream rows)
  are at least `--touch` 44 px.
- **App shell:** sidebar (`--sidebar-w` 232 px, sticky, full height) + main area (24/28 px padding).
- **Breakpoints:**

| Width | Change |
|---|---|
| ≤ 1560 px | Transport wraps: "Go to date" drops to its own row |
| < 1280 px | Info grid 4 → 2 columns |
| < 1024 px | Sidebar becomes a top bar; stream list stacks above the player |
| < 640 px | Info grid and signal charts 1 column; sparklines hidden; date form wraps |

- Verify every new screen at 375 px width: no horizontal scroll.

## 06 Core UI Components & States

Reusable primitives live in `src/components/ui/`. Check there before writing a new one; extend a primitive with a
variant rather than copying its markup.

| Component | File | Notes |
|---|---|---|
| `Button` | `ui/Button.tsx` | Variants `default`, `primary`, `ghost`; sizes `md`, `sm`; `block`. One `primary` per section. Icon-only buttons need `aria-label`. |
| `Badge`, `LiveDot` | `ui/Badge.tsx` | Tones `neutral`, `ok`, `warn`, `live`, `info`, `danger`. |
| `Card`, `CardHead` | `ui/Card.tsx` | Every content block is a card; `CardHead` holds title plus right-aligned actions. |
| `SegmentedControl` | `ui/SegmentedControl.tsx` | 2–6 exclusive options (zoom levels). Exposed as a `radiogroup`. |
| `Input`, `FieldInline` | `ui/Input.tsx` | Always a visible label, or `aria-label` when the context labels it (search box). |
| `StatMini`, `InfoCard` | `ui/Stat.tsx` | Header metrics; 4-up info grid (caption, mono value, muted sub-line). |
| `EmptyState`, `ErrorState`, `Skeleton` | `ui/States.tsx` | The non-content states. `ErrorState` shows the server's error text and a Retry. |
| `Popup` | `ui/Popup.tsx` | Small non-modal notice inside its card, auto-hides after 4 s, Escape closes. |
| `ToastProvider`, `useToast` | `ui/Toast.tsx` | Transient bottom-right notices (`info`, `warn`, `error`). |
| Icons | `ui/icons.tsx` | 24×24 stroke icons, `currentColor`, `aria-hidden`. |

Charts (`src/components/charts/`) are canvas-based and draw with tokens:

| Component | Data | Notes |
|---|---|---|
| `BarCanvas` | `values[0..1]` | Generic bars; used for stream-list sparklines. |
| `SegmentHistogram` | segments + RMS | The DVR chart (see 07). Owns its hover tooltip. |
| `Oscilloscope`, `Spectrum`, `LevelMeter` | `AnalyserNode` | Live signal; animate only while playing. |

**Required states for data views:**

| State | Rendering |
|---|---|
| Loading | `Skeleton` blocks shaped like the content (rows, chart area). Never a blank card. |
| Empty | `EmptyState` with a title saying what is missing and a sentence saying what makes it appear. |
| Error | `ErrorState` with the HTTP status and service message, a hint when the cause is known (for example the proposed endpoint), and Retry. |
| Content | The view itself. On refetch, keep showing the previous data (`keepPreviousData`); no flashing to skeleton. |

**Choosing a notice:**

- `Popup`: the user asked for something the data does not allow, and the UI keeps its previous state. The only use
  today is **"Selected time slot not available"**.
- Toast: playback or network problems, end of a DVR range, input validation ("That time is in the future").
- `ErrorState`: a whole data view cannot render.

## 07 Screen Blueprint: Live streams / DVR

Route `/` (nothing selected) and `/streams/<uuid>` (a stream selected). The URL is the selection, so a stream can be
opened, bookmarked or shared by link.

### 07.1 Layout (top to bottom)

1. **Header:** title, one-line description with a `PRD #5` reference tag, then four `StatMini`: live count,
   not-live count, HLS segment length, maximum DVR range.
2. **Two columns:** stream list (320 px, sticky) | player column.
3. **Player column**, in order:
   1. *Player card*: stream name, UUID (mono), status badge; transport row; pop-up anchor.
   2. *Histogram card*: title with units, toolbar (pan ◀, zoom levels, pan ▶), histogram, legend.
   3. *Info grid*: segment at cursor, RMS at cursor, S3 object, visible window.
   4. *Audio signal card*: RMS-mode badge, volume, level meter, waveform | spectrum.

With no stream selected, the player column is one card with an `EmptyState`.

### 07.2 Stream list

- Each row: live dot, name (or "Unnamed stream"), UUID (mono, ellipsis), status line, and a 5-minute sparkline of
  recorded audio per 6 s slot.
- Status is **derived**, not reported: a stream is *live* when its newest segment ended less than 18 s ago
  (`LIVE_THRESHOLD_MS`); otherwise *offline* with "last audio X ago", or *no audio in the last 5 min*.
- A filter box matches name or id. The selected row has the accent left border and `aria-current="page"`.

### 07.3 Transport

`−30 s` · play/pause (44 px round primary) · `+30 s` · clock · `LIVE` · spacer · "Go to date" + "Place cursor".

- Clock: cursor time `HH:MM:SS` (mono, 26 px) and a sub-line with the date plus one of "live", "N behind now",
  "recording ended HH:MM:SS", and "buffering…" while waiting for data.
- `LIVE` is disabled when the stream is not live, and highlighted while playing at the live edge.

### 07.4 Playback model

| Mode | Source | Cursor |
|---|---|---|
| idle | nothing loaded | On a live stream it follows the live edge until the user moves it; on an offline stream it starts at the last segment. |
| live | `GET /hls/streams/{id}/live.m3u8` | `hls.playingDate` (about 3 segments behind now). |
| dvr | `GET /hls/streams/{id}/dvr.m3u8?from=<segment start>&to=<now, max 24 h>` | `hls.playingDate`. |

Every cursor placement (histogram click, ±30 s, Go to date) works the same way:

1. Closer than 12 s to now on a live stream: go live.
2. Otherwise ask `GET /hls/streams/{id}/segments?from=T&to=T+1` whether audio exists at second T.
3. No audio: show the pop-up **"Selected time slot not available"**. The cursor and playback stay unchanged.
4. Audio: load the DVR playlist starting at that segment and play from the offset of T inside it. Playing or paused
   stays as it was.

Play/pause only pauses or resumes. Pressing play when idle loads live (if the cursor is at the live edge) or DVR
at the cursor.

### 07.5 Histogram encoding

| Element | Meaning | Source |
|---|---|---|
| Bar height | RMS in dBFS, −60 dB at the baseline to 0 dB at the top | Measured in the browser from played audio |
| Bar colour | teal before cursor, faded teal after, yellow at cursor, light teal on hover | Cursor position |
| Presence lane (strip below the bars) | teal = recorded; red = no recording between recorded segments | `/segments` |
| White tick on the lane | Discontinuity (new session or after a gap) | `/segments.discontinuity` |
| Dashed red line | Live edge (now) | Only for live streams |
| Yellow line with triangle | Cursor | — |

- One bar per 6 s slot. When zoomed out so a slot is narrower than 3 px, a bar groups several slots and shows the
  **peak** RMS of the group.
- **Bars exist only for segments played in this browser session.** This follows the decision that the frontend
  computes RMS from played audio only. Unplayed recorded segments show the presence lane and no bar. The legend says
  so.
- Zoom: 10 min, 30 min, 1 h, 3 h, 12 h. Pan moves half a window and stops following the cursor; changing the zoom
  level resumes following.
- Tooltip: slot start time; recorded duration and discontinuity, then RMS or "Not played yet"; or "No recording".
- The timeline refetches every 6 s while the window includes now.

### 07.6 Audio signal card

- Graph: `<audio>` → `MediaElementSource` → gain (volume) → speakers; the source also feeds an `AnalyserNode`
  and the `rms-processor` AudioWorklet. Measurements tap **before** the volume, so the volume slider never changes them.
- Level meter: momentary RMS (one 2048-sample window) in dBFS from −60 to 0, teal → amber → red, with a 1.5 s
  yellow peak hold.
- Waveform: time-domain samples, teal. Spectrum: 64 log-spaced bands from 20 Hz to Nyquist, blue,
  `minDecibels…maxDecibels` of the analyser.
- RMS badge: **exact (AudioWorklet)**, green, sums every sample; **approx.**, amber, samples the analyser when
  AudioWorklet is unavailable (insecure origin, i.e. not https or localhost).
- Empty state before the first play: "No audio yet: press play".

### 07.7 Sidebar

Brand, navigation (one item, "Live streams", with a red live-count pill), and a **Services** panel showing
`hls-server` and `core-backend` health (`/health/check`, every 30 s) as up/down badges.

## 08 Data Contracts the UI Depends On

All requests are same-origin; nginx (Docker) or the Vite proxy (dev) strips the prefix.

| UI need | Request | Status |
|---|---|---|
| Stream list | `GET /api/streams` → `[{ id, name, created_at }]` | **Proposed.** Not in core-backend yet; the list shows its error state. |
| Status, sparklines, histogram | `GET /hls/streams/{id}/segments?from&to` | Implemented (hls-server) |
| Live playback | `GET /hls/streams/{id}/live.m3u8` | Implemented |
| DVR playback | `GET /hls/streams/{id}/dvr.m3u8?from&to` (≤ 24 h) | Implemented |
| Media | `GET /hls/streams/{id}/init-<ts>.mp4`, `<ts>.m4s` | Implemented |
| Service health | `GET /hls/health/check`, `GET /api/health/check` | Implemented |

RMS is not part of any backend contract (decision: frontend computes it, played audio only, until further notice).
If a backend later adds an `rms` field to `/segments`, only `SegmentHistogram`'s `rmsOf` source changes; the
encoding in 07.5 stays.

## 09 Motion & Accessibility

- Transitions 120–180 ms `ease-out` (`--t-fast`, `--t-base`); hover colour changes, toast and pop-up slide-in only.
  The live dot pulses; the skeleton shimmers.
- `prefers-reduced-motion: reduce` disables all animations and transitions.
- `:focus-visible` shows a 2 px accent outline on every interactive element.
- Canvases have `role="img"` and an `aria-label` describing what they show; the level meter is a `role="meter"`
  with value attributes. Exact values are also given as text (info grid, tooltip, meter value).
- Toasts are in an `aria-live="polite"` region; the pop-up and error states use `role="alert"`.
- Contrast: text tokens on `--panel` are intended to meet WCAG AA (4.5:1). **Not measured yet**; check `--muted`
  on `--panel-2` before relying on it for small text.
- Keyboard: everything is reachable by Tab. The histogram itself is mouse-only today. Keyboard cursor placement uses
  ±30 s and Go to date. Arrow-key control on the histogram is a known gap.

## 10 Rules for Contributors and AI Agents

- [ ] No hex colours, px font sizes or ad-hoc spacing in components: add or reuse a token in `tokens.css`.
- [ ] Canvas colours come from `token('--name')`, never literals.
- [ ] Check `src/components/ui/` before creating a primitive; add a variant instead of a near-copy.
- [ ] Every data view implements loading, empty, error and content (06).
- [ ] Never show invented or simulated values. Missing data is `—` with a reason.
- [ ] Label unimplemented backend features as proposed, in the UI and in `src/api/*`.
- [ ] Wall-clock time everywhere; never show media time to users.
- [ ] Verify at 375 px and at 1440 px wide; no horizontal scroll.
- [ ] New view: a route in `src/router.tsx`, a page in `src/pages/`, a nav item in `AppShell`.

## 11 Open Decisions

- End of a DVR range: playback currently stops with a toast ("Press LIVE or place the cursor"). Switching to live
  automatically, or a DVR playlist that continues to the live edge, is undecided (ARCHITECTURE #05).
- Live/offline status is a frontend heuristic (18 s); no service reports it.
- Light theme: tokens allow it; not designed.
- Batch analysis and reference library screens: prototypes only (`ui-design/`), backends not implemented.
