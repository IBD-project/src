'use strict';

/*
 * Sound Analysis · Admin console (UI design mock).
 *
 * Everything here is generated in the browser. There is no backend, no WebSocket, no HLS
 * playback and no real feature extraction. Endpoint paths shown in the UI are placeholders.
 */

/* =====================================================================================
 * Utilities
 * ===================================================================================== */

const SEG_MS = 6000;                       // HLS segment length (PRD §5.3)
const RETENTION_MS = 24 * 3600 * 1000;     // how far back the mock DVR has data
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const now = () => Date.now();
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mod = (a, n) => ((a % n) + n) % n;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pad = n => String(n).padStart(2, '0');

/** Deterministic hash of (seed, i) to [0, 1). */
function hash(seed, i) {
  let h = Math.imul(seed | 0, 374761393) ^ Math.imul(i | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth 1-D value noise in [0, 1). */
function noise(seed, x) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return hash(seed, i) * (1 - u) + hash(seed, i + 1) * u;
}

function strSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Seeded PRNG (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fmtTime = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const fmtHM = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDate = ms => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const toLocalInput = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${fmtTime(ms)}`; };

function fmtAgo(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${pad(s % 60)} s`;
  return `${Math.floor(m / 60)} h ${pad(m % 60)} min`;
}

function fmtBytes(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 ** 2).toFixed(2)} MB`;
}

const fmtHz = hz => hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${hz.toFixed(0)} Hz`;
const toDb = rms => 20 * Math.log10(Math.max(rms, 1e-6));

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(msg, kind = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

const isAudioFile = f => f.type.startsWith('audio/') || /\.(wav|mp3|flac|ogg|m4a|aac)$/i.test(f.name);

/** Reads duration (seconds) using the browser's own decoder. Resolves null if it can't. */
function readDuration(file) {
  return new Promise(resolve => {
    const a = new Audio();
    const url = URL.createObjectURL(file);
    const done = v => { URL.revokeObjectURL(url); resolve(v); };
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(isFinite(a.duration) ? a.duration : null);
    a.onerror = () => done(null);
    a.src = url;
  });
}

/* =====================================================================================
 * Canvas helpers
 * ===================================================================================== */

const COLORS = {
  bar: '#3db8a8',
  barDim: 'rgba(61, 184, 168, 0.38)',
  hover: '#7fe0d3',
  cursor: '#f2c14e',
  gap: 'rgba(239, 91, 91, 0.7)',
  live: '#ef5b5b',
  grid: 'rgba(255, 255, 255, 0.06)',
  axis: '#8a93a2',
  noRetention: 'rgba(255, 255, 255, 0.025)',
};

function setupCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

/** Simple bar chart. `values` are mapped linearly from [min, max] to the canvas height. */
function drawBars(canvas, values, { min = 0, max = 1, color = COLORS.bar, highlight = -1, grid = true } = {}) {
  if (!canvas.clientWidth) return;
  const { ctx, w, h } = setupCanvas(canvas);
  if (grid) {
    ctx.strokeStyle = COLORS.grid;
    for (let g = 0.25; g < 1; g += 0.25) {
      const y = Math.round(h * g) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
  }
  const n = values.length;
  if (!n) return;
  const bw = w / n, gap = bw > 4 ? 1 : 0;
  values.forEach((v, i) => {
    const bh = Math.max(1, clamp((v - min) / (max - min), 0, 1) * (h - 1));
    ctx.fillStyle = i === highlight ? COLORS.cursor : color;
    ctx.fillRect(i * bw + gap / 2, h - bh, Math.max(1, bw - gap), bh);
  });
}

/** Mock spectrum in dB, with a fundamental and a few harmonics. */
function mockSpectrum(r, peakHz, bins, binHz) {
  return Array.from({ length: bins }, (_, k) => {
    const hz = (k + 0.5) * binHz;
    let lin = 0.0004 + 0.0015 * r();
    for (let harm = 1; harm <= 5; harm++) {
      const d = (hz - peakHz * harm) / (binHz * 1.4);
      lin += (1 / harm) * Math.exp(-d * d);
    }
    lin += 0.05 * Math.exp(-hz / 3000) * r();      // pink-ish noise floor
    return +clamp(toDb(lin), -90, 0).toFixed(1);
  });
}

/* =====================================================================================
 * Navigation
 * ===================================================================================== */

const VIEWS = ['streams', 'batch', 'library'];

function showView(name) {
  if (!VIEWS.includes(name)) name = 'streams';
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  // Canvases inside hidden views have zero size, so redraw when a view becomes visible.
  if (name === 'streams') { renderStreamList(); renderDvr(); }
  if (name === 'batch') renderBatchCharts();
}

$$('.nav-item').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));
window.addEventListener('hashchange', () => showView(location.hash.slice(1)));
window.addEventListener('resize', () => showView(location.hash.slice(1)));

/* =====================================================================================
 * Live streams + DVR (PRD §5)
 * ===================================================================================== */

const STREAMS = [
  { id: 'streamer-01', name: 'Lab microphone A', sampleRate: 16000, channels: 1, live: true, base: 0.10, gain: 0.9, gapRate: 0.03 },
  { id: 'streamer-02', name: 'Street corner',    sampleRate: 44100, channels: 2, live: true, base: 0.25, gain: 1.0, gapRate: 0.08 },
  { id: 'streamer-03', name: 'Workshop floor',   sampleRate: 48000, channels: 1, live: true, base: 0.35, gain: 1.1, gapRate: 0.05 },
  { id: 'streamer-04', name: 'Rehearsal room',   sampleRate: 44100, channels: 2, live: true, base: 0.20, gain: 1.0, gapRate: 0.12 },
  { id: 'streamer-05', name: 'Parking garage',   sampleRate: 16000, channels: 1, live: false, offlineMin: 95,  base: 0.15, gain: 0.8, gapRate: 0.06 },
  { id: 'streamer-06', name: 'Rooftop sensor',   sampleRate: 22050, channels: 1, live: false, offlineMin: 610, base: 0.05, gain: 0.7, gapRate: 0.10 },
].map(s => ({ ...s, seed: strSeed(s.id), endMs: s.live ? null : now() - s.offlineMin * 60000 }));

const streamEnd = s => (s.live ? now() : s.endMs);
const liveCursor = () => now() - SEG_MS;   // newest complete segment

/** Is a complete, recorded segment available for this stream? */
function hasData(s, seg) {
  const t0 = seg * SEG_MS;
  if (t0 < now() - RETENTION_MS || t0 + SEG_MS > streamEnd(s)) return false;
  const block = Math.floor(seg / 100);   // 10-minute blocks may be missing (streamer dropped)
  if (s.live && block >= Math.floor(Math.floor(now() / SEG_MS) / 100) - 1) return true;
  return hash(s.seed + 101, block) >= s.gapRate;
}

/** Mock RMS energy (0–1) of one 6 s segment. */
function energyAt(s, seg) {
  let e = s.base + 0.30 * noise(s.seed, seg / 45) + 0.22 * noise(s.seed + 7, seg / 6) + 0.10 * hash(s.seed + 13, seg);
  if (hash(s.seed + 29, Math.floor(seg / 4)) > 0.94) e += 0.4 * hash(s.seed + 31, seg);   // short acoustic events
  return clamp(e * s.gain, 0.01, 1);
}

const dvr = {
  stream: STREAMS[0],
  windowMs: 30 * 60000,
  viewEnd: now(),
  cursor: liveCursor(),
  live: true,
  playing: true,
  follow: true,         // view follows the cursor while playing
  hoverMs: null,
  lastTick: performance.now(),
};

function selectStream(s) {
  dvr.stream = s;
  if (s.live) {
    goLive();
  } else {
    dvr.live = false;
    dvr.playing = false;
    dvr.follow = true;
    dvr.cursor = streamEnd(s) - SEG_MS;
    dvr.viewEnd = Math.min(now(), streamEnd(s) + dvr.windowMs * 0.1);
  }
  renderStreamList();
  renderDvr();
}

function goLive() {
  if (!dvr.stream.live) { toast(`${dvr.stream.name} is offline, so there is no live edge.`, 'warn'); return; }
  Object.assign(dvr, { live: true, playing: true, follow: true, cursor: liveCursor(), viewEnd: now() });
  renderDvr();
}

function ensureCursorVisible() {
  const start = dvr.viewEnd - dvr.windowMs;
  if (dvr.cursor < start || dvr.cursor > dvr.viewEnd) {
    dvr.viewEnd = Math.min(now(), dvr.cursor + dvr.windowMs / 2);
  }
}

function setCursor(ms) {
  const s = dvr.stream;
  const lo = now() - RETENTION_MS;
  const hi = Math.min(liveCursor(), streamEnd(s));
  if (ms < lo) toast(`No recordings older than ${fmtAgo(RETENTION_MS)} (mock retention).`, 'warn');
  ms = clamp(ms, lo, hi);
  if (s.live && ms >= liveCursor() - 1000) { goLive(); return; }
  dvr.live = false;
  dvr.cursor = ms;
  dvr.follow = true;
  ensureCursorVisible();
  renderDvr();
}

/** Next segment with audio at or after `seg`, or null. Used to skip gaps during playback. */
function nextDataSeg(s, seg) {
  const last = Math.floor(streamEnd(s) / SEG_MS);
  for (let k = seg; k <= last; k++) if (hasData(s, k)) return k;
  return null;
}

function tick() {
  const t = performance.now(), dt = t - dvr.lastTick;
  dvr.lastTick = t;
  const s = dvr.stream;

  if (dvr.live) {
    dvr.cursor = liveCursor();
    if (dvr.follow) dvr.viewEnd = now();
  } else if (dvr.playing) {
    dvr.cursor += dt;
    const seg = Math.floor(dvr.cursor / SEG_MS);
    if (!hasData(s, seg)) {
      const next = nextDataSeg(s, seg);
      if (next == null && s.live) { goLive(); }
      else if (next == null) { dvr.playing = false; dvr.cursor = streamEnd(s); toast('End of recording.'); }
      else dvr.cursor = next * SEG_MS;
    }
    if (s.live && dvr.cursor >= liveCursor()) dvr.live = true;
    if (dvr.follow && dvr.cursor > dvr.viewEnd - dvr.windowMs * 0.08) {
      dvr.viewEnd = Math.min(now(), dvr.cursor + dvr.windowMs * 0.5);
    }
  }

  if ($('#view-streams').classList.contains('active')) renderDvr();
}

/* ---------- Rendering ---------- */

function renderStreamList() {
  const q = $('#stream-search').value.trim().toLowerCase();
  const list = $('#stream-list');
  const items = STREAMS.filter(s => !q || s.name.toLowerCase().includes(q) || s.id.includes(q));
  list.innerHTML = items.map(s => `
    <li class="stream-item ${s === dvr.stream ? 'active' : ''}" data-id="${s.id}">
      <span class="dot ${s.live ? 'live' : ''}"></span>
      <div>
        <div class="si-name">${escapeHtml(s.name)}</div>
        <div class="si-meta">${s.id} · ${s.sampleRate / 1000} kHz ${s.channels === 1 ? 'mono' : 'stereo'}</div>
        <div class="si-status ${s.live ? 'live' : ''}">${s.live ? 'Live' : `Offline · last chunk ${fmtAgo(now() - s.endMs)} ago`}</div>
      </div>
      <canvas class="spark" data-id="${s.id}"></canvas>
    </li>`).join('') || '<li class="stream-item"><span class="muted">No streamers match</span></li>';
  renderSparklines();
  renderStreamCounts();
}

function renderStreamCounts() {
  const live = STREAMS.filter(s => s.live).length;
  $('#stat-live').textContent = live;
  $('#stat-offline').textContent = STREAMS.length - live;
  $('#nav-live-count').textContent = live;
}

/** Last 5 minutes of energy before each stream's end. */
function renderSparklines() {
  $$('.spark').forEach(c => {
    const s = STREAMS.find(x => x.id === c.dataset.id);
    const last = Math.floor(streamEnd(s) / SEG_MS) - 1;
    const vals = [];
    for (let k = last - 49; k <= last; k++) vals.push(hasData(s, k) ? energyAt(s, k) : 0);
    drawBars(c, vals, { color: s.live ? COLORS.bar : COLORS.barDim, grid: false });
  });
}

function renderDvr() {
  const s = dvr.stream;
  $('#dvr-title').textContent = s.name;
  $('#dvr-meta').textContent = `${s.id} · ${s.sampleRate} Hz · ${s.channels === 1 ? 'mono' : 'stereo'} · PCM over WebSocket`;
  const status = $('#dvr-status');
  status.className = `badge ${s.live ? 'live' : ''}`;
  status.innerHTML = s.live ? '<span class="dot live"></span>Streaming' : 'Offline';

  // Transport
  $('#btn-play').classList.toggle('playing', dvr.playing);
  const liveBtn = $('#btn-live');
  liveBtn.classList.toggle('on', dvr.live);
  liveBtn.disabled = !s.live;
  $('#cursor-time').textContent = fmtTime(dvr.cursor);
  let sub = fmtDate(dvr.cursor);
  if (dvr.live) sub += ' · live';
  else if (s.live) sub += ` · ${fmtAgo(liveCursor() - dvr.cursor)} behind live`;
  else sub += ` · recording ended ${fmtTime(s.endMs)}`;
  $('#cursor-sub').textContent = sub;

  const gotoInput = $('#goto-input');
  gotoInput.min = toLocalInput(now() - RETENTION_MS);
  gotoInput.max = toLocalInput(now());

  renderHistogram();
  renderSegmentInfo();
}

function renderHistogram() {
  const canvas = $('#histogram');
  if (!canvas.clientWidth) return;
  const { ctx, w, h } = setupCanvas(canvas);
  const s = dvr.stream;
  const end = dvr.viewEnd, start = end - dvr.windowMs;
  const axisH = 22, top = 10, plotH = h - axisH - top;
  const pxPerMs = w / dvr.windowMs;
  const xOf = t => (t - start) * pxPerMs;

  // Area outside retention
  const retention = now() - RETENTION_MS;
  if (retention > start) { ctx.fillStyle = COLORS.noRetention; ctx.fillRect(0, top, xOf(retention), plotH); }

  // Horizontal grid
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  for (let g = 0.25; g <= 1; g += 0.25) {
    const y = Math.round(top + plotH * (1 - g)) + 0.5;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  // Time ticks, aligned to local time
  const stepMin = [1, 2, 5, 10, 15, 30, 60, 120, 180].find(m => m * 60000 * pxPerMs >= 80) || 360;
  const step = stepMin * 60000;
  const tz = new Date(start).getTimezoneOffset() * 60000;
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let t = Math.ceil((start + tz) / step) * step - tz; t <= end; t += step) {
    const x = Math.round(xOf(t)) + 0.5;
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + plotH + 4); ctx.stroke();
    ctx.fillStyle = COLORS.axis;
    ctx.fillText(fmtHM(t), clamp(x, 16, w - 16), h - 6);   // keep edge labels inside the canvas
  }

  // Bars: one per segment, or one per group of segments (peak) when zoomed out
  const segPx = SEG_MS * pxPerMs;
  const per = Math.max(1, Math.ceil(3 / segPx));
  const firstSeg = Math.floor(start / SEG_MS);
  const lastSeg = Math.ceil(end / SEG_MS);
  const cursorSeg = Math.floor(dvr.cursor / SEG_MS);
  const hoverSeg = dvr.hoverMs == null ? null : Math.floor(dvr.hoverMs / SEG_MS);
  const recEnd = streamEnd(s);
  const bw = per * segPx, inset = bw > 4 ? 1 : 0;

  for (let b = firstSeg - mod(firstSeg, per); b < lastSeg; b += per) {
    let peak = -1;
    for (let k = 0; k < per; k++) if (hasData(s, b + k)) peak = Math.max(peak, energyAt(s, b + k));
    const x = xOf(b * SEG_MS);
    const t0 = b * SEG_MS;
    if (peak < 0) {
      if (t0 >= retention && t0 + SEG_MS <= recEnd) {   // gap inside the recorded range
        ctx.fillStyle = COLORS.gap;
        ctx.fillRect(x, top + plotH - 2, bw, 2);
      }
      continue;
    }
    const inGroup = seg => seg != null && seg >= b && seg < b + per;
    const bh = Math.max(1, peak * plotH);
    ctx.fillStyle = inGroup(cursorSeg) ? COLORS.cursor
      : inGroup(hoverSeg) ? COLORS.hover
      : t0 < dvr.cursor ? COLORS.bar : COLORS.barDim;
    ctx.fillRect(x + inset, top + plotH - bh, Math.max(1, bw - inset), bh);
  }

  // Baseline
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(0, top + plotH, w, 1);

  // Live edge
  if (s.live && now() >= start && now() <= end + 1) {
    const x = Math.round(Math.min(xOf(now()), w - 1)) + 0.5;
    ctx.strokeStyle = COLORS.live;
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + plotH); ctx.stroke();
    ctx.setLineDash([]);
  }

  // Cursor
  if (dvr.cursor >= start && dvr.cursor <= end) {
    const x = Math.round(xOf(dvr.cursor));
    ctx.fillStyle = COLORS.cursor;
    ctx.fillRect(x - 1, top - 4, 2, plotH + 4);
    ctx.beginPath(); ctx.moveTo(x - 5, top - 8); ctx.lineTo(x + 5, top - 8); ctx.lineTo(x, top - 2); ctx.fill();
  }
}

function renderSegmentInfo() {
  const s = dvr.stream;
  const seg = Math.floor(dvr.cursor / SEG_MS);
  const t0 = seg * SEG_MS;
  $('#info-seg').textContent = `#${seg}`;
  $('#info-seg-range').textContent = `${fmtTime(t0)} – ${fmtTime(t0 + SEG_MS)}`;
  if (hasData(s, seg)) {
    const e = energyAt(s, seg);
    $('#info-energy').textContent = e.toFixed(3);
    $('#info-energy-db').textContent = `${toDb(e).toFixed(1)} dBFS`;
  } else {
    $('#info-energy').textContent = '—';
    $('#info-energy-db').textContent = 'No audio recorded here';
  }
  const m0 = Math.floor(dvr.cursor / 60000) * 60000;
  $('#info-chunk').textContent = `${fmtHM(m0)} – ${fmtHM(m0 + 60000)}`;

  const start = dvr.viewEnd - dvr.windowMs;
  let count = 0, total = 0, sum = 0, peak = 0;
  for (let k = Math.ceil(start / SEG_MS); k < Math.floor(dvr.viewEnd / SEG_MS); k++) {
    total++;
    if (hasData(s, k)) { const e = energyAt(s, k); count++; sum += e; peak = Math.max(peak, e); }
  }
  $('#info-window').textContent = `${fmtHM(start)} – ${fmtHM(dvr.viewEnd)}`;
  $('#info-window-sub').textContent = count
    ? `${count}/${total} segments · mean ${(sum / count).toFixed(2)} · peak ${peak.toFixed(2)}`
    : `${total} segments, none recorded`;
}

/* ---------- DVR events ---------- */

$('#stream-list').addEventListener('click', e => {
  const li = e.target.closest('.stream-item[data-id]');
  if (li) selectStream(STREAMS.find(s => s.id === li.dataset.id));
});
$('#stream-search').addEventListener('input', renderStreamList);

$('#btn-play').addEventListener('click', () => {
  if (dvr.playing) { dvr.playing = false; dvr.live = false; }
  else if (!dvr.stream.live && dvr.cursor >= streamEnd(dvr.stream) - 1000) { toast('End of recording. Place the cursor earlier.', 'warn'); }
  else { dvr.playing = true; dvr.follow = true; }
  renderDvr();
});
$('#btn-back').addEventListener('click', () => { const p = dvr.playing; setCursor(dvr.cursor - 30000); dvr.playing = p; });
$('#btn-fwd').addEventListener('click', () => { const p = dvr.playing; setCursor(dvr.cursor + 30000); if (!dvr.live) dvr.playing = p; });
$('#btn-live').addEventListener('click', goLive);

$('#btn-goto').addEventListener('click', () => {
  const v = $('#goto-input').value;
  if (!v) { toast('Pick a date and time first.', 'warn'); return; }
  const ms = new Date(v).getTime();     // datetime-local is parsed as local time
  if (ms > now()) { toast('That time is in the future.', 'warn'); return; }
  setCursor(ms);
});

$('#window-control').addEventListener('click', e => {
  const b = e.target.closest('button[data-min]');
  if (!b) return;
  $$('#window-control button').forEach(x => x.classList.toggle('active', x === b));
  dvr.windowMs = +b.dataset.min * 60000;
  dvr.viewEnd = dvr.live ? now() : Math.min(now(), dvr.cursor + dvr.windowMs / 2);
  dvr.follow = true;
  renderDvr();
});

function pan(dir) {
  dvr.follow = false;
  dvr.viewEnd = clamp(dvr.viewEnd + dir * dvr.windowMs / 2, now() - RETENTION_MS + dvr.windowMs * 0.5, now());
  renderDvr();
}
$('#pan-left').addEventListener('click', () => pan(-1));
$('#pan-right').addEventListener('click', () => pan(1));

const histCanvas = $('#histogram');
const histTip = $('#hist-tip');

function msAtEvent(e) {
  const r = histCanvas.getBoundingClientRect();
  return dvr.viewEnd - dvr.windowMs + ((e.clientX - r.left) / r.width) * dvr.windowMs;
}

histCanvas.addEventListener('mousemove', e => {
  const ms = msAtEvent(e);
  dvr.hoverMs = ms;
  const seg = Math.floor(ms / SEG_MS);
  const s = dvr.stream;
  const body = hasData(s, seg)
    ? `RMS <b>${energyAt(s, seg).toFixed(3)}</b> · ${toDb(energyAt(s, seg)).toFixed(1)} dBFS`
    : '<span class="muted">No recording</span>';
  histTip.innerHTML = `${fmtTime(seg * SEG_MS)} · seg #${seg}<br>${body}`;
  histTip.hidden = false;
  const wrap = $('#histogram-wrap').getBoundingClientRect();
  const x = e.clientX - wrap.left;
  histTip.style.left = `${Math.min(x + 12, wrap.width - histTip.offsetWidth - 4)}px`;
  histTip.style.top = '6px';
  renderHistogram();
});
histCanvas.addEventListener('mouseleave', () => { dvr.hoverMs = null; histTip.hidden = true; renderHistogram(); });
histCanvas.addEventListener('click', e => setCursor(msAtEvent(e)));

setInterval(tick, 250);
setInterval(() => { if ($('#view-streams').classList.contains('active')) renderSparklines(); }, SEG_MS);

/* =====================================================================================
 * Batch analysis (PRD §4)
 * ===================================================================================== */

const BATCH_BINS = 64;
const BATCH_NYQUIST = 22050;   // mock assumes 44.1 kHz input

const batch = { file: null, duration: null, response: null, frame: 0, history: [], audioUrl: null };

/**
 * Mock server response. The PRD only says "a JSON array containing frequency, amplitude,
 * frequency spectrum, signal energy"; the per-frame shape below is a placeholder.
 */
function mockAnalysis(file, duration) {
  const r = rng(strSeed(file.name + file.size));
  const frames = clamp(Math.ceil(duration || 10), 1, 120);
  const fundamental = 90 + r() * 1400;
  const binHz = BATCH_NYQUIST / BATCH_BINS;
  return Array.from({ length: frames }, (_, i) => {
    const f = fundamental * (0.9 + 0.2 * r());
    const amplitude = clamp(0.15 + 0.6 * noise(7, i / 4) + 0.2 * r(), 0, 1);
    return {
      t_start_s: i,
      t_end_s: +Math.min(i + 1, duration || frames).toFixed(3),
      frequency_hz: +f.toFixed(1),
      amplitude: +amplitude.toFixed(3),
      energy: +(amplitude * amplitude * (0.35 + 0.3 * r())).toFixed(4),
      spectrum: { bin_hz: +binHz.toFixed(2), magnitude_db: mockSpectrum(r, f, BATCH_BINS, binHz) },
    };
  });
}

async function setBatchFile(file) {
  if (!file) return;
  if (!isAudioFile(file)) { toast(`${file.name} is not an audio file.`, 'error'); return; }
  batch.file = file;
  batch.duration = null;
  if (batch.audioUrl) URL.revokeObjectURL(batch.audioUrl);
  batch.audioUrl = URL.createObjectURL(file);
  $('#batch-file-info').hidden = false;
  $('#bf-name').textContent = file.name;
  $('#bf-size').textContent = fmtBytes(file.size);
  $('#bf-type').textContent = file.type || 'unknown';
  $('#bf-dur').textContent = 'reading…';
  $('#bf-audio').src = batch.audioUrl;
  $('#batch-analyze').disabled = false;
  batch.duration = await readDuration(file);
  $('#bf-dur').textContent = batch.duration == null ? 'unknown (browser cannot decode)' : `${batch.duration.toFixed(2)} s`;
}

const drop = $('#batch-drop');
$('#batch-file').addEventListener('change', e => setBatchFile(e.target.files[0]));
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('drag'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('drag'); }));
drop.addEventListener('drop', e => setBatchFile(e.dataTransfer.files[0]));

$('#batch-analyze').addEventListener('click', async () => {
  const btn = $('#batch-analyze');
  const file = batch.file;
  btn.disabled = true;
  btn.textContent = 'Analyzing…';
  const entry = { at: now(), name: file.name, frames: null, status: 'pending', response: null };
  batch.history.unshift(entry);
  renderBatchHistory();

  const t0 = performance.now();
  await sleep(600 + Math.random() * 700);       // simulated round trip
  const response = mockAnalysis(file, batch.duration);
  const elapsed = Math.round(performance.now() - t0);

  Object.assign(entry, { frames: response.length, status: 'ok', response, elapsed });
  showBatchResponse(entry);
  renderBatchHistory();
  btn.disabled = false;
  btn.textContent = 'Analyze';
});

function showBatchResponse(entry) {
  batch.response = entry.response;
  batch.frame = 0;
  const res = entry.response;
  const freqs = res.map(f => f.frequency_hz).sort((a, b) => a - b);
  $('#batch-empty').hidden = true;
  $('#batch-results').hidden = false;
  $('#br-meta').textContent = `${entry.name} · ${entry.elapsed} ms · ${res.length} frames of 1 s · mock response`;
  $('#br-freq').textContent = fmtHz(freqs[Math.floor(freqs.length / 2)]);
  $('#br-amp').textContent = Math.max(...res.map(f => f.amplitude)).toFixed(3);
  $('#br-energy').textContent = (res.reduce((a, f) => a + f.energy, 0) / res.length).toFixed(4);
  $('#br-frames').textContent = res.length;
  $('#br-t1').textContent = `${res[res.length - 1].t_end_s} s`;
  $('#br-nyquist').textContent = fmtHz(BATCH_NYQUIST);
  $('#br-json').innerHTML = highlightJson(compactJson(res));
  renderBatchCharts();
}

function renderBatchCharts() {
  const res = batch.response;
  if (!res) return;
  const f = res[batch.frame];
  drawBars($('#br-energy-chart'), res.map(x => x.energy), { max: Math.max(...res.map(x => x.energy)) * 1.1, highlight: batch.frame });
  drawBars($('#br-spectrum-chart'), f.spectrum.magnitude_db, { min: -90, max: 0, color: '#6aa8ff' });
  $('#br-frame-label').textContent = `frame ${batch.frame}`;
  $('#br-frame-detail').textContent =
    `${f.t_start_s}–${f.t_end_s} s · ${fmtHz(f.frequency_hz)} · amplitude ${f.amplitude} · energy ${f.energy} · ${f.spectrum.bin_hz} Hz/bin · scale −90…0 dB`;
}

$('#br-energy-chart').addEventListener('click', e => {
  if (!batch.response) return;
  const r = e.currentTarget.getBoundingClientRect();
  batch.frame = clamp(Math.floor(((e.clientX - r.left) / r.width) * batch.response.length), 0, batch.response.length - 1);
  renderBatchCharts();
});

/** Pretty-print JSON but keep numeric arrays on one line. */
function compactJson(obj) {
  return JSON.stringify(obj, null, 2).replace(/\[\s+([-\d.,\s]+?)\s+\]/g, (_, inner) => `[${inner.replace(/\s+/g, ' ')}]`);
}

function highlightJson(text) {
  return escapeHtml(text)
    .replace(/(&quot;[^&]*?&quot;)(\s*:)/g, '<span class="k">$1</span>$2')
    .replace(/(:\s*)(&quot;[^&]*?&quot;)/g, '$1<span class="s">$2</span>')
    .replace(/(-?\b\d+(?:\.\d+)?\b)/g, '<span class="n">$1</span>');
}

$('#br-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(batch.response, null, 2)); toast('Response copied.'); }
  catch { toast('Clipboard is not available here.', 'error'); }
});
$('#br-download').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(batch.response, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'analysis.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

function renderBatchHistory() {
  const tb = $('#batch-history');
  if (!batch.history.length) { tb.innerHTML = '<tr class="empty"><td colspan="4">No requests yet</td></tr>'; return; }
  tb.innerHTML = batch.history.map((h, i) => `
    <tr data-i="${i}">
      <td>${fmtTime(h.at)}</td>
      <td class="file-cell" title="${escapeHtml(h.name)}">${escapeHtml(h.name)}</td>
      <td class="num">${h.frames ?? '—'}</td>
      <td>${h.status === 'ok' ? '<span class="badge ok">200</span>' : '<span class="badge warn">pending</span>'}</td>
    </tr>`).join('');
}

$('#batch-history').addEventListener('click', e => {
  const tr = e.target.closest('tr[data-i]');
  const h = tr && batch.history[+tr.dataset.i];
  if (h && h.response) showBatchResponse(h);
});

/* =====================================================================================
 * Reference library (PRD §7)
 * ===================================================================================== */

// Category names are an illustrative subset typed from memory, NOT checked against the
// datasets. Replace with the real class lists when the datasets are ingested.
const ESC50_CATS = ['dog', 'rooster', 'rain', 'sea_waves', 'crackling_fire', 'crying_baby', 'clapping',
  'keyboard_typing', 'vacuum_cleaner', 'chainsaw', 'siren', 'car_horn', 'engine', 'train', 'helicopter'];
const US8K_CATS = ['air_conditioner', 'car_horn', 'children_playing', 'dog_bark', 'drilling',
  'engine_idling', 'gun_shot', 'jackhammer', 'siren', 'street_music'];

let soundSeq = 0;

function makeSound({ file, category, source, duration, sampleRate, channels = 1, status = 'ready', addedAt = null }) {
  const r = rng(strSeed(file + category));
  const centroid = 300 + r() * 5200;
  return {
    id: ++soundSeq,
    file, category, source, duration, sampleRate, channels, status, addedAt,
    features: {
      rms: +(0.05 + r() * 0.5).toFixed(3),
      zcr: +(0.01 + r() * 0.25).toFixed(3),
      centroid: +centroid.toFixed(0),
      bandwidth: +(400 + r() * 3000).toFixed(0),
      rolloff: +(centroid * (1.6 + r())).toFixed(0),
      spectrum: mockSpectrum(r, 80 + r() * 1200, 64, sampleRate / 2 / 64),
    },
  };
}

const library = [];
ESC50_CATS.forEach(cat => {
  for (let i = 1; i <= 4; i++) {
    library.push(makeSound({ file: `esc50_${cat}_${pad(i)}.wav`, category: cat, source: 'ESC-50', duration: 5, sampleRate: 44100 }));
  }
});
US8K_CATS.forEach(cat => {
  for (let i = 1; i <= 4; i++) {
    const r = rng(strSeed(cat + i));
    library.push(makeSound({
      file: `us8k_${cat}_${pad(i)}.wav`, category: cat, source: 'UrbanSound8K',
      duration: +(1 + r() * 3).toFixed(2), sampleRate: [22050, 44100, 48000][Math.floor(r() * 3)],
      channels: r() > 0.5 ? 2 : 1,
    }));
  }
});
[['compressor_hum', 3], ['forklift_beep', 2]].forEach(([cat, n]) => {
  for (let i = 1; i <= n; i++) {
    library.push(makeSound({
      file: `${cat}_${pad(i)}.wav`, category: cat, source: 'Custom', duration: 3 + i,
      sampleRate: 48000, addedAt: now() - (i + 2) * 86400000,
    }));
  }
});

const srcClass = { 'ESC-50': 'esc', UrbanSound8K: 'us8k', Custom: 'custom' };

function allCategories() {
  return [...new Set(library.map(s => s.category))].sort();
}

function renderLibrary() {
  const src = $('#lib-source').value;
  const cat = $('#lib-category').value;
  const q = $('#lib-search').value.trim().toLowerCase();
  const rows = library.filter(s => (!src || s.source === src) && (!cat || s.category === cat) && (!q || s.file.toLowerCase().includes(q)));

  $('#lib-rows').innerHTML = rows.length ? rows.map(s => `
    <tr data-id="${s.id}">
      <td class="file-cell" title="${escapeHtml(s.file)}">${escapeHtml(s.file)}</td>
      <td>${escapeHtml(s.category)}</td>
      <td><span class="src ${srcClass[s.source]}">${s.source}</span></td>
      <td class="num">${s.duration == null ? '—' : `${s.duration} s`}</td>
      <td class="num">${+(s.sampleRate / 1000).toFixed(2)} kHz</td>
      <td class="num">${s.status === 'ready' ? s.features.rms.toFixed(3) : '—'}</td>
      <td class="num">${s.status === 'ready' ? fmtHz(s.features.centroid) : '—'}</td>
      <td>${s.status === 'ready' ? '<span class="status">Ready</span>' : '<span class="status processing">Extracting features</span>'}</td>
    </tr>`).join('') : '<tr class="empty"><td colspan="8">No sounds match the filters</td></tr>';

  $('#lib-foot').textContent = `Showing ${rows.length} of ${library.length} sounds. Mock subset, not the full datasets.`;
  $('#lib-total').textContent = library.length;
  $('#lib-cats').textContent = allCategories().length;
  $('#lib-custom').textContent = library.filter(s => s.source === 'Custom').length;
  $('#lib-processing').textContent = library.filter(s => s.status !== 'ready').length;
}

function renderCategoryOptions() {
  const cats = allCategories();
  const sel = $('#lib-category');
  const cur = sel.value;
  sel.innerHTML = '<option value="">All categories</option>' + cats.map(c => `<option>${escapeHtml(c)}</option>`).join('');
  sel.value = cats.includes(cur) ? cur : '';
  $('#category-list').innerHTML = cats.map(c => `<option value="${escapeHtml(c)}">`).join('');
}

['#lib-source', '#lib-category'].forEach(id => $(id).addEventListener('change', renderLibrary));
$('#lib-search').addEventListener('input', renderLibrary);

/* ---------- Detail drawer ---------- */

function openDrawer(s) {
  $('#dr-name').textContent = s.file;
  $('#dr-sub').innerHTML = `<span class="src ${srcClass[s.source]}">${s.source}</span> · ${escapeHtml(s.category)}`;
  const kv = (label, value) => `<div><small>${label}</small><b>${value}</b></div>`;
  $('#dr-meta').innerHTML = [
    kv('Duration', s.duration == null ? '—' : `${s.duration} s`),
    kv('Sample rate', `${s.sampleRate} Hz`),
    kv('Channels', s.channels === 1 ? 'mono' : 'stereo'),
    kv('Added', s.addedAt ? new Date(s.addedAt).toLocaleString() : 'dataset import'),
  ].join('');
  const f = s.features;
  $('#dr-features').innerHTML = s.status !== 'ready'
    ? '<div><small>Status</small><b>Extracting features…</b></div>'
    : [
      kv('RMS energy', `${f.rms} (${toDb(f.rms).toFixed(1)} dBFS)`),
      kv('Zero-crossing rate', f.zcr),
      kv('Spectral centroid', fmtHz(f.centroid)),
      kv('Spectral bandwidth', fmtHz(f.bandwidth)),
      kv('Spectral roll-off (85%)', fmtHz(f.rolloff)),
      kv('Spectrum bins', `${f.spectrum.length} × ${(s.sampleRate / 2 / f.spectrum.length).toFixed(1)} Hz`),
    ].join('');
  $('#dr-nyquist').textContent = fmtHz(s.sampleRate / 2);
  $('#drawer').hidden = false;
  $('#drawer-backdrop').hidden = false;
  drawBars($('#dr-spectrum'), s.status === 'ready' ? f.spectrum : [], { min: -90, max: 0, color: '#6aa8ff' });
}

function closeDrawer() { $('#drawer').hidden = true; $('#drawer-backdrop').hidden = true; }

$('#lib-rows').addEventListener('click', e => {
  const tr = e.target.closest('tr[data-id]');
  if (tr) openDrawer(library.find(s => s.id === +tr.dataset.id));
});
$('#dr-close').addEventListener('click', closeDrawer);
$('#drawer-backdrop').addEventListener('click', closeDrawer);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });

/* ---------- Upload (PRD §7.2): one HTTP POST per file ---------- */

const upload = { mode: 'single', queue: [], running: false, seq: 0 };

$('#upload-mode').addEventListener('click', e => {
  const b = e.target.closest('button[data-mode]');
  if (!b) return;
  upload.mode = b.dataset.mode;
  $$('#upload-mode button').forEach(x => x.classList.toggle('active', x === b));
  const multi = upload.mode === 'category';
  const input = $('#upload-files');
  input.multiple = multi;
  input.value = '';
  $('#upload-file-label').textContent = multi ? 'Audio files (all in this category)' : 'Audio file';
  $('#upload-mode-hint').textContent = multi
    ? 'One HTTP POST per file, sent one after another.'
    : 'One HTTP POST for one audio file.';
});

$('#upload-form').addEventListener('submit', e => {
  e.preventDefault();
  const err = $('#upload-error');
  const category = $('#upload-category').value.trim().toLowerCase().replace(/\s+/g, '_');
  const files = [...$('#upload-files').files];
  const problems = [];
  if (!category) problems.push('Category is required.');
  else if (!/^[a-z0-9][a-z0-9_-]{1,47}$/.test(category)) problems.push('Category may use letters, digits, "_" and "-" (2–48 characters).');
  if (!files.length) problems.push('Choose at least one audio file.');
  const bad = files.filter(f => !isAudioFile(f));
  if (bad.length) problems.push(`Not audio: ${bad.map(f => f.name).join(', ')}`);
  if (problems.length) { err.innerHTML = problems.map(escapeHtml).join('<br>'); err.hidden = false; return; }
  err.hidden = true;

  files.forEach(file => upload.queue.push({ id: ++upload.seq, file, category, progress: 0, state: 'queued' }));
  $('#upload-files').value = '';
  renderQueue();
  runQueue();
});

async function runQueue() {
  if (upload.running) return;
  upload.running = true;
  let item;
  while ((item = upload.queue.find(q => q.state === 'queued'))) {
    item.state = 'uploading';
    // Simulated transfer; speed is arbitrary.
    const steps = clamp(Math.round(item.file.size / 200000), 8, 40);
    for (let i = 1; i <= steps; i++) { item.progress = i / steps; renderQueue(); await sleep(60); }
    item.state = 'processing';
    renderQueue();

    const duration = await readDuration(item.file);
    const sound = makeSound({
      file: item.file.name, category: item.category, source: 'Custom',
      duration: duration == null ? null : +duration.toFixed(2), sampleRate: 48000, status: 'processing', addedAt: now(),
    });
    library.unshift(sound);
    renderCategoryOptions();
    renderLibrary();
    finishProcessing(item, sound);
  }
  upload.running = false;
}

/** Simulated feature extraction after upload. */
function finishProcessing(item, sound) {
  setTimeout(() => {
    sound.status = 'ready';
    item.state = 'ready';
    renderQueue();
    renderLibrary();
    toast(`${sound.file} is ready and will be used for new streams.`);
  }, 1500 + Math.random() * 2000);
}

const Q_LABEL = { queued: 'Queued', uploading: 'Uploading', processing: 'Extracting features', ready: 'Ready', failed: 'Failed' };
const Q_CLASS = { ready: 'done', failed: 'failed', processing: 'processing' };

function renderQueue() {
  const ul = $('#upload-queue');
  if (!upload.queue.length) { ul.innerHTML = '<li class="empty">Nothing uploaded yet</li>'; return; }
  ul.innerHTML = upload.queue.slice().reverse().map(q => `
    <li>
      <div class="q-row">
        <span class="q-name" title="${escapeHtml(q.file.name)}">${escapeHtml(q.file.name)}</span>
        <span class="q-state ${Q_CLASS[q.state] || ''}">${Q_LABEL[q.state]}${q.state === 'uploading' ? ` ${Math.round(q.progress * 100)}%` : ''}</span>
      </div>
      <div class="muted">${escapeHtml(q.category)} · ${fmtBytes(q.file.size)}</div>
      <div class="progress ${q.state === 'failed' ? 'failed' : ''}"><i style="width:${Math.round(q.progress * 100)}%"></i></div>
    </li>`).join('');
}

$('#queue-clear').addEventListener('click', () => {
  upload.queue = upload.queue.filter(q => q.state !== 'ready' && q.state !== 'failed');
  renderQueue();
});

/* =====================================================================================
 * Boot
 * ===================================================================================== */

renderStreamCounts();
renderCategoryOptions();
renderLibrary();
showView(location.hash.slice(1) || 'streams');
