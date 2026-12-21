// Train under the bridge: counts down to the next London Overground train
// passing the point on the line nearest to you, using TfL's open API.
{
const BUILD = '2026-12-21T18:43:02Z';   // set automatically by stamp.sh on every commit
const API = 'https://api.tfl.gov.uk';
const DEMO = { lat: 51.58300, lon: -0.01990 };     // Walthamstow Central
const COLOURS = { weaver: '#a05a85', suffragette: '#5ba763', mildmay: '#4a90c8', lioness: '#f2b33d', liberty: '#7a8a96', windrush: '#e0393e' };
const MAX_LINE_DIST = 600;   // metres: further than this and we warn
const REFRESH_MS = 20000;

const $ = id => document.getElementById(id);
let cosLat = Math.cos(51.58 * Math.PI / 180);
let here = null, spot = null, trains = [], lastFetch = 0, timer = null;

// ---------- geometry (local flat-earth metres) ----------
const xy = (lat, lon) => [lon * Math.PI / 180 * 6371000 * cosLat, lat * Math.PI / 180 * 6371000];

function buildPath(coords) {           // coords: [[lon,lat],...]
  const pts = coords.map(([lon, lat]) => xy(lat, lon));
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum };
}

function project(path, p) {            // -> {dist, chain}
  let best = { dist: Infinity, chain: 0 };
  const { pts, cum } = path;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    let t = L2 ? ((p[0] - ax) * dx + (p[1] - ay) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy));
    if (d < best.dist) best = { dist: d, chain: cum[i - 1] + t * Math.sqrt(L2), ang: (Math.atan2(dy, dx) * 180 / Math.PI + 180) % 180 };
  }
  return best;
}

// ---------- TfL data ----------
async function get(url) {
  const r = await fetch(API + url);
  if (!r.ok) throw new Error('TfL ' + r.status);
  return r.json();
}

function cached(key, maxAgeMs) {
  try { const v = JSON.parse(localStorage.getItem(key)); if (v && Date.now() - v.t < maxAgeMs) return v.d; } catch {}
  return null;
}
function store(key, d) { try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), d })); } catch {} }

async function nearbyLines(lat, lon) {
  const r = await get(`/StopPoint?lat=${lat}&lon=${lon}&stopTypes=NaptanRailStation&radius=2500&modes=overground`);
  const ids = new Set();
  for (const sp of r.stopPoints || [])
    for (const g of sp.lineModeGroups || [])
      if (g.modeName === 'overground') { g.lineIdentifier.forEach(id => ids.add(id)); rawArrivals(sp.naptanId); }
  return [...ids];
}

async function lineData(id) {
  const key = 'seq3:' + id;
  let raw = cached(key, 7 * 864e5);
  if (!raw) {
    const r = await get(`/Line/${id}/Route/Sequence/outbound`);
    raw = {
      name: (r.lineName || id),
      lineStrings: r.lineStrings || [],
      // Full end-to-end routes first (branch pieces alone miss e.g. Liverpool Street from the Chingford branch).
      seqs: (r.orderedLineRoutes || []).map(o => o.naptanIds).concat((r.stopPointSequences || []).map(s => s.stopPoint.map(p => p.id || p.stationId))),
      // Only the line's own station ids (910G…): TfL's interchange "HUB" ids have no train times.
      stations: Object.fromEntries((r.stopPointSequences || []).flatMap(s => s.stopPoint).map(p => [p.id || p.stationId, { name: (p.name || '').replace(/ Rail Station$/, ''), lat: p.lat, lon: p.lon }]))
    };
    store(key, raw);
  }
  const paths = raw.lineStrings.flatMap(s => { try { return JSON.parse(s); } catch { return []; } })
    .filter(c => c.length > 1).map(buildPath);
  // No track shape from TfL: fall back to straight lines between stations.
  if (!paths.length) for (const seq of raw.seqs) {
    const c = seq.map(id => raw.stations[id]).filter(s => s && s.lat != null).map(s => [s.lon, s.lat]);
    if (c.length > 1) paths.push(buildPath(c));
  }
  return { id, ...raw, paths };
}

// Work out the bridge point and the stations either side of it.
function findSpot(lines, p) {
  let best = null;
  for (const L of lines) for (const path of L.paths) {
    const pr = project(path, p);
    if (!best || pr.dist < best.dist) best = { ...pr, L, path };
  }
  if (!best) return null;
  const { L, path, chain } = best;
  const chainOf = {};
  for (const [id, s] of Object.entries(L.stations)) {
    if (s.lat == null) continue;
    const pr = project(path, xy(s.lat, s.lon));
    if (pr.dist < 300) chainOf[id] = pr.chain;
  }
  const on = Object.keys(chainOf).sort((a, b) => chainOf[a] - chainOf[b]);
  const A = [...on].reverse().find(id => chainOf[id] <= chain);
  const B = on.find(id => chainOf[id] > chain);
  return { L, path, chain, dist: best.dist, chainOf, A, B };
}

// +1 if a train at station S bound for D moves towards higher chainage, -1 lower, 0 unknown.
function heading(spot, S, D) {
  const { L, chainOf } = spot;
  for (const seq of L.seqs) {
    const i = seq.indexOf(S), j = seq.indexOf(D);
    if (i < 0 || j < 0) continue;
    let from, to;
    if (i !== j) { to = seq[j > i ? i + 1 : i - 1]; from = S; }
    else { from = seq[i === 0 ? 1 : i - 1]; to = S; } // terminating at S
    if (from in chainOf && to in chainOf && chainOf[from] !== chainOf[to]) return Math.sign(chainOf[to] - chainOf[from]);
  }
  return 0;
}

let fetchErrors = 0, rawCount = 0;
const tidy = n => n.replace(/ (Rail|Overground) Station$/, '').replace(/^London /, '');
// Raw arrivals per station, shared and kept for 15 s, so they can be fetched early (while the map loads).
const rawCache = {};
function rawArrivals(stationId) {
  const c = rawCache[stationId];
  if (c && Date.now() - c.t < 15000) return c.p;
  const p = get(`/StopPoint/${stationId}/Arrivals`);
  p.catch(() => delete rawCache[stationId]);
  rawCache[stationId] = { t: Date.now(), p };
  return p;
}

async function arrivals(stationId, lineId) {
  let list = [], ok = false;
  try {
    const r = await rawArrivals(stationId);
    list = r.filter(a => a.lineId === lineId).map(a => ({
      vid: a.vehicleId || '', dest: a.destinationNaptanId, destName: tidy(a.destinationName || a.towards || ''),
      t: Date.parse(a.expectedArrival)
    }));
    ok = true;
  } catch {}
  if (!list.length) {
    try {
      const r = await get(`/StopPoint/${stationId}/ArrivalDepartures?lineIds=${lineId}`);
      list = r.map(a => ({
        vid: '', dest: a.destinationNaptanId, destName: tidy(a.destinationName || ''),
        t: Date.parse(a.estimatedTimeOfArrival || a.scheduledTimeOfArrival || a.estimatedTimeOfDeparture || a.scheduledTimeOfDeparture)
      }));
      ok = true;
    } catch {}
  }
  if (!ok) fetchErrors++;
  // If TfL's destination id isn't one we know, match the destination by name.
  for (const a of list) {
    const L = spot?.L;
    if (L && !(a.dest in L.stations)) {
      const n = a.destName.replace(/ (Rail|Overground) Station$/, '').toLowerCase();
      const hit = Object.entries(L.stations).find(([, st]) => st.name.toLowerCase() === n || n.includes(st.name.toLowerCase()));
      if (hit) a.dest = hit[0];
    }
  }
  return list.filter(a => a.t && !isNaN(a.t));
}

async function refresh() {
  if (!spot) return;
  const { L, A, B, chain, chainOf } = spot;
  const segLen = A && B ? chainOf[B] - chainOf[A] : 0;
  fetchErrors = 0;
  const [aList, bList] = await Promise.all([A ? arrivals(A, L.id) : [], B ? arrivals(B, L.id) : []]);

  // Learn run time between A and B from trains that appear at both.
  let run = segLen ? segLen / 13 + 25 : 0, samples = [];
  for (const a of aList) for (const b of bList) if (a.vid && a.vid === b.vid) {
    const d = Math.abs(b.t - a.t) / 1000 - 30;
    if (d > 20 && d < 600) samples.push(d);
  }
  if (samples.length) run = samples.reduce((x, y) => x + y) / samples.length;

  const out = [];
  const add = (list, S, needSign) => {
    const gap = Math.abs(chainOf[S] - chain);
    const secs = segLen ? run * gap / segLen : gap / 12 + 10;
    for (const a of list) {
      if (heading(spot, S, a.dest) !== needSign) continue;
      out.push({ t: a.t - secs * 1000, destName: a.destName, from: L.stations[S === B ? A : B]?.name, at: S });
    }
  };
  if (B) add(bList, B, +1);   // heading up the line, reaches bridge before B
  if (A) add(aList, A, -1);   // heading down the line, reaches bridge before A
  out.sort((x, y) => x.t - y.t);
  rawCount = aList.length + bList.length;
  trains = out;
  lastFetch = Date.now();
  $('upd').textContent = ' Updated ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + '.';
  render();
}

// ---------- display ----------
const fmt = s => s < 60 ? `${Math.max(0, Math.round(s))}s` : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const KINDS = {
  over:    { tag: 'Bridge over the railway',     next: 'under', look: 'Look down!' },
  under:   { tag: 'Railway bridge overhead',     next: 'over',  look: 'Look up!' },
  level:   { tag: 'Level crossing',              next: 'across', look: 'Here it comes!' },
  station: { tag: 'Station platform (touch in)', next: 'into',  look: 'Here it comes!' },
  line:    { tag: 'Nearest point on the line',   next: 'past',  look: 'Here it comes!' },
};
const kindOf = b => KINDS[b?.kind] || KINDS.over;
const kids = () => document.documentElement.dataset.skin === 'kids';
const placeName = () => { const b = bridges[pick], k = kindOf(b); return `${k.next[0].toUpperCase() + k.next.slice(1)} ${b?.named ? b.name : 'this spot'}`; };
const heroLabel = () => { const b = bridges[pick], k = kindOf(b); return kids() ? 'The train is coming in…' : `Next train ${k.next} ` + (b?.named ? b.name : 'this spot'); };
function render() {
  if (!spot) return;
  const now = Date.now();
  const upcoming = trains.filter(t => t.t > now - 15000);
  const colour = COLOURS[spot.L.id] || '#ee7c0e';
  document.documentElement.style.setProperty('--line', colour);
  const hero = $('hero');
  $('kidtrain').toggleAttribute('hidden', loading || !spot); // SVG has no .hidden property
  if (loading) { hero.hidden = true; return; }
  if (!upcoming.length) {
    hero.hidden = false; hero.classList.remove('now');
    $('lbl').textContent = heroLabel();
    const h = new Date().getHours();
    const night = h < 6;
    $('count').textContent = !lastFetch ? '…' : fetchErrors ? '!' : night ? 'Zzz' : '…';
    $('dir').textContent = !lastFetch ? 'Loading trains…'
      : fetchErrors ? 'Couldn\'t get train times from TfL. Retrying…'
      : rawCount ? 'Trains are due at the stations either side, but none heading under this bridge yet'
      : night ? 'No trains due. The Overground has probably stopped for the night'
      : 'No trains due in the next half hour';
    $('sub').textContent = '';
    $('list').innerHTML = '';
    return;
  }
  const n = upcoming[0], secs = (n.t - now) / 1000;
  hero.hidden = false;
  const passing = secs < 8;
  hero.classList.toggle('now', passing);
  $('lbl').textContent = passing ? kindOf(bridges[pick]).look : heroLabel();
  $('count').textContent = passing ? 'NOW' : fmt(secs);
  $('dir').textContent = (kids() ? 'Going to ' : 'Towards ') + n.destName;
  $('sub').textContent = kids() ? placeName() : n.from ? `Coming from the ${n.from} side` : '';
  // Children's theme: five blocks fill up over the last five minutes; the train chugs off as it passes.
  const lit = passing ? 5 : Math.max(0, Math.min(5, Math.ceil((300 - secs) / 60)));
  [...$('blocks').children].forEach((el, i) => el.classList.toggle('on', i < lit));
  $('kidtrain').classList.toggle('go', passing);
  $('bar').style.width = Math.max(0, Math.min(100, 100 - secs / 3)) + '%';
  // Alerts: a chime about 30 s before, a horn as it passes. Cool-downs stop repeats when estimates shift.
  if (secs < 30 && secs > 8 && now - warnedAt > 60000) { warnedAt = now; chime(); navigator.vibrate?.([200, 100, 200]); }
  if (passing && secs > -5 && now - hornedAt > 45000) { hornedAt = now; horn(); }
  $('list').innerHTML = upcoming.slice(1, 7).map(t => `<li><b>${fmt((t.t - now) / 1000)}</b>
    <div><div class="d">Towards ${esc(t.destName)}</div><div class="s">${t.from ? 'from the ' + esc(t.from) + ' side' : ''}</div></div>
    <span class="dot" style="background:${colour}"></span></li>`).join('');
}

// ---------- sound ----------
let soundOn = false, ctx = null, warnedAt = 0, hornedAt = 0;
try { soundOn = localStorage.getItem('sound') === '1'; } catch {}

function audio() {
  if (!ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; ctx = new AC(); }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
function tone(freq, start, dur, type = 'sine', vol = 0.3) {
  const c = audio(); if (!c) return;
  const t = c.currentTime + start, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.03);
  g.gain.setValueAtTime(vol, t + dur - 0.08); g.gain.linearRampToValueAtTime(0, t + dur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.05);
}
function chime() { if (!soundOn) return; tone(784, 0, 0.35); tone(988, 0.38, 0.35); tone(1319, 0.76, 0.6); }
function horn() {
  if (!soundOn) return;
  const c = audio(); if (!c) return;
  // Two-note train horn: sawtooths through a low-pass filter.
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400; f.connect(c.destination);
  for (const [hz, at, dur] of [[311, 0, 0.9], [370, 0, 0.9], [311, 1.1, 1.4], [370, 1.1, 1.4]]) {
    const t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.value = hz;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.18, t + 0.05);
    g.gain.setValueAtTime(0.18, t + dur - 0.15); g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g).connect(f); o.start(t); o.stop(t + dur + 0.05);
  }
}
function renderSound() {
  $('sound').textContent = soundOn ? 'Sound on' : 'Sound off';
  $('sound').setAttribute('aria-pressed', soundOn);
}
$('sound').onclick = () => {
  soundOn = !soundOn;
  try { localStorage.setItem('sound', soundOn ? '1' : '0'); } catch {}
  renderSound();
  if (soundOn) chime();   // play once so you know it works (and so iPhone allows sound)
};
// iPhone only allows sound after a tap: wake the audio on the first touch.
addEventListener('pointerdown', () => { if (soundOn) audio(); }, { once: true });
renderSound();

function showMsg(html, buttons = true) {
  $('msg').hidden = false;
  $('msg').innerHTML = `<p>${html}</p>` + (buttons ? '<div class="row"><button id="go">Try again</button><button class="ghost" id="demo">Try Walthamstow Central</button></div>' : '');
  bindButtons();
}

// ---------- bridges from OpenStreetMap ----------
// Public servers are often busy: each is tried twice, with a time limit. (Others tested were broken.)
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
// Built-in map for the area around Walthamstow (places.json), so it loads instantly there.
const BUILTIN = { s: 51.552, w: -0.075, n: 51.628, e: 0.035 };
let forceLive = false;
async function builtinPlaces(lat, lon) {
  if (forceLive || lat < BUILTIN.s || lat > BUILTIN.n || lon < BUILTIN.w || lon > BUILTIN.e) return null;
  try {
    const d = await (await fetch('places.json?v=' + encodeURIComponent(BUILD))).json();
    mapInfo = `Map: built-in Walthamstow map, ${d.places.length} places by any railway (OpenStreetMap, ${d.date}).`;
    return d.places;
  } catch { return null; }
}
// Saved live maps, reused anywhere within 300 m of where they were fetched.
function savedMap(lat, lon, maxAge) {
  try {
    const p = xy(lat, lon);
    return (JSON.parse(localStorage.getItem('maps6')) || []).find(m => Date.now() - m.t < maxAge &&
      Math.hypot(...[0, 1].map(k => xy(m.lat, m.lon)[k] - p[k])) < 300);
  } catch { return null; }
}
function saveMap(lat, lon, list, info) {
  try {
    const all = (JSON.parse(localStorage.getItem('maps6')) || []).slice(0, 5);
    localStorage.setItem('maps6', JSON.stringify([{ lat, lon, t: Date.now(), list, info }, ...all]));
  } catch {}
}
let mapInfo = '';   // shown under the bridge list, to help spot map problems

async function osmBridges(lat, lon, progress = () => {}) {
  const live = forceLive;   // set by Reload bridge map, for this one load only
  const built = await builtinPlaces(lat, lon);
  forceLive = false;
  if (built) return built;
  const hit = !live && savedMap(lat, lon, 7 * 864e5);
  if (hit) { mapInfo = hit.info + ' (saved copy)'; return hit.list; }
  // 1300 m covers the largest list range (1000 m) plus walking slack.
  // Roads over a railway are mapped two ways: the road as a bridge, or the railway as a short
  // "tunnel" under a wide road (e.g. Orford Road, Walthamstow). Fetch roads near rail tunnels too.
  // Also roads and paths under railway bridges (the train goes over you), and level crossings.
  const q = `[out:json][timeout:40];way(around:1300,${lat},${lon})[railway=rail]->.r;way.r[tunnel=yes]->.t;way.r[bridge][bridge!=no]->.rb;` +
            `(way.r;way(around:1300,${lat},${lon})[highway][bridge][bridge!=no];way(around.t:25)[highway][tunnel!~"yes"];` +
            `way(around.rb:25)[highway][tunnel!~"yes"];node(around:1300,${lat},${lon})[railway~"^(level_crossing|crossing)$"];);out geom;`;
  let data = null, server = '';
  for (const [n, url] of OVERPASS.entries()) {
    if (n) progress(`Server busy, trying another (${n + 1} of ${OVERPASS.length})…`);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout?.(30000) });
      if (!r.ok) continue;
      const d = await r.json();
      // A busy server can answer "200 OK" with a timeout remark and only part of the data: try the next one.
      if (d.remark && /error|timed out|timeout/i.test(d.remark)) continue;
      if (!(d.elements || []).some(w => w.tags?.railway === 'rail')) continue;
      data = d; server = new URL(url).hostname; break;
    } catch {}
  }
  if (!data) {
    // All servers failed: an old saved map is far better than none.
    const old = savedMap(lat, lon, Infinity);
    if (old) { mapInfo = old.info + ' (older saved copy; servers busy)'; return old.list; }
    mapInfo = 'Bridge map unavailable right now (OpenStreetMap servers busy). Tap Reload bridge map to try again.';
    return null;
  }
  const SHORT_TUNNEL = 120;   // metres: shorter "tunnels" are really wide road bridges
  const len = g => g.reduce((s, p, i) => i ? s + Math.hypot(...[0, 1].map(k => xy(p[1], p[0])[k] - xy(g[i - 1][1], g[i - 1][0])[k])) : 0, 0);
  const rails = [], decks = [], levels = [];
  for (const w of data.elements || []) {
    const t = w.tags || {};
    if (w.type === 'node') { if (w.lat != null) levels.push({ lat: w.lat, lon: w.lon, foot: t.railway === 'crossing' }); continue; }
    if (!w.geometry) continue;
    const g = w.geometry.map(n => [n.lon, n.lat]);
    // Layers decide who is on top: bridges count as 1, tunnels as -1 unless a layer is given.
    if (t.railway === 'rail') {
      const tunnel = t.tunnel === 'yes' || t.tunnel === 'building_passage' || t.covered === 'yes';
      const raised = !!t.bridge && t.bridge !== 'no';
      if (tunnel && len(g) > SHORT_TUNNEL) continue;             // a real tunnel: nothing to see
      rails.push({ g, cover: tunnel, layer: isFinite(+t.layer) && t.layer != null ? +t.layer : tunnel ? -1 : raised ? 1 : 0 });
    } else if (t.highway && t.tunnel !== 'yes') {
      const bridge = !!t.bridge && t.bridge !== 'no';
      decks.push({ g, tags: t, bridge, layer: isFinite(+t.layer) && t.layer != null ? +t.layer : bridge ? 1 : 0 });
    }
  }
  // Places where a road or path crosses the railway, above or below it.
  const found = [];
  const cross = (a, b, c, d) => {
    const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
    if (!den) return null;
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + t * r[0], a[1] + t * r[1]] : null;
  };
  const railAngAt = (a, b) => { const [p, q] = [xy(a[1], a[0]), xy(b[1], b[0])]; return (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI + 180) % 180; };
  for (const { g, tags, bridge, layer } of decks) for (const { g: rg, cover, layer: rl } of rails) {
    // Road above the railway (a bridge, or a road over a short railway "tunnel"): you look down on the train.
    // Road below the railway (under a railway bridge): the train goes over you.
    // Same level: a level crossing, which comes from the crossing nodes instead.
    const kind = cover || layer > rl ? 'over' : layer < rl ? 'under' : null;
    if (!kind) continue;
    for (let i = 1; i < g.length; i++) for (let j = 1; j < rg.length; j++) {
      const x = cross(g[i - 1], g[i], rg[j - 1], rg[j]);
      if (!x) continue;
      const foot = /footway|path|cycleway|pedestrian|steps|bridleway/.test(tags.highway);
      const railAng = railAngAt(rg[j - 1], rg[j]);
      const name = tags.name || (kind === 'over' && tags['bridge:name']);
      const fallback = kind === 'over' ? (foot ? 'Footbridge' : 'Road bridge') : (foot ? 'Path under the railway' : 'Road under the railway');
      found.push({ lon: x[0], lat: x[1], railAng, kind, name: name || fallback, named: !!name, foot });
    }
  }
  // Level crossings: take the railway's direction from the nearest track.
  for (const c of levels) {
    let best = null;
    const p = xy(c.lat, c.lon);
    for (const { g: rg } of rails) for (let j = 1; j < rg.length; j++) {
      const a = xy(rg[j - 1][1], rg[j - 1][0]), b = xy(rg[j][1], rg[j][0]);
      const d = Math.min(Math.hypot(p[0] - a[0], p[1] - a[1]), Math.hypot(p[0] - b[0], p[1] - b[1]));
      if (!best || d < best.d) best = { d, ang: railAngAt(rg[j - 1], rg[j]) };
    }
    if (best && best.d < 300) found.push({ lat: c.lat, lon: c.lon, railAng: best.ang, kind: 'level', name: c.foot ? 'Foot crossing' : 'Level crossing', named: false });
  }
  // One entry per place: pavements and carriageways often cross side by side.
  const out = [];
  for (const b of found.sort((a, b) => b.named - a.named)) {
    const p = xy(b.lat, b.lon);
    if (!out.some(o => { const q = xy(o.lat, o.lon); return o.kind === b.kind && Math.hypot(p[0] - q[0], p[1] - q[1]) < 45; })) out.push(b);
  }
  const info = `Map: ${rails.length} railway pieces (${rails.filter(r => r.cover).length} short tunnels), ${decks.filter(d => d.bridge).length} bridges of any kind, ${levels.length} level crossings, ${out.length} places by the railway (from ${server}).`;
  mapInfo = info;
  saveMap(lat, lon, out, info);
  return out;
}

// ---------- where am I, which bridge ----------
let lines = [], bridges = [], pick = 0, watchId = null, compass = null;
const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

function measure(b) {
  const p = xy(here.lat, here.lon), q = xy(b.lat, b.lon);
  return { dist: Math.hypot(q[0] - p[0], q[1] - p[1]), bearing: (Math.atan2(q[0] - p[0], q[1] - p[1]) * 180 / Math.PI + 360) % 360 };
}

function renderBridge() {
  const b = bridges[pick];
  if (!b || !here) return;
  const { dist, bearing } = measure(b);
  $('bridge').hidden = false;
  $('bname').textContent = b.label || b.name;
  $('bkind').textContent = (isFav(b) ? '★ Favourite · ' : 'Selected · ') + kindOf(b).tag;
  $('favb').textContent = isFav(b) ? '★ Favourite' : '☆ Add to favourites';
  $('favb').setAttribute('aria-pressed', isFav(b));
  $('walk').href = walkUrl(b);
  const onIt = dist < 35;
  $('arrow').style.display = onIt ? 'none' : '';
  $('tick').style.display = onIt ? '' : 'none';
  $('arrow').style.transform = `rotate(${bearing - (compass ?? 0)}deg)`;
  const walk = Math.max(1, Math.round(dist * 1.3 / 80));
  $('bdist').textContent = onIt ? 'You\'re on it!' : dist < 1000 ? `${Math.round(dist / 10) * 10} m away` : `${(dist / 1000).toFixed(1)} km away`;
  $('bdir').textContent = onIt ? 'Stand at the side and watch the tracks' :
    `${DIRS[Math.round(bearing / 45) % 8]} · about ${walk} min walk` + (compass == null ? ' · arrow points with north at the top' : '');
  $('compass').hidden = compass != null || typeof DeviceOrientationEvent?.requestPermission !== 'function';
  $('nextb').hidden = bridges.length < 2;
  $('nextb').textContent = `Next nearest (${pick + 1} of ${bridges.length})`;
  renderPicker();
}

// Unnamed bridges get a label from the nearest station, e.g. "Footbridge, 250 m north of Wood Street".
function labelBridges() {
  for (const b of bridges) {
    b.label = b.name;
    if (b.named || !b.L) continue;
    const p = xy(b.lat, b.lon);
    let best = null;
    for (const st of Object.values(b.L.stations)) {
      if (st.lat == null) continue;
      const q = xy(st.lat, st.lon), d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (!best || d < best.d) best = { d, st, brg: (Math.atan2(p[0] - q[0], p[1] - q[1]) * 180 / Math.PI + 360) % 360 };
    }
    if (best) b.label = best.d < 120 ? `${b.name} at ${best.st.name} station`
      : `${b.name}, ${Math.round(best.d / 50) * 50} m ${DIRS[Math.round(best.brg / 45) % 8]} of ${best.st.name}`;
  }
}

// Map links: Apple Maps on iPhone/iPad, Google Maps elsewhere.
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const mapUrl = b => IOS ? `https://maps.apple.com/?ll=${b.lat},${b.lon}&q=${encodeURIComponent(b.label || b.name)}`
  : `https://www.google.com/maps/search/?api=1&query=${b.lat},${b.lon}`;
const walkUrl = b => IOS ? `https://maps.apple.com/?daddr=${b.lat},${b.lon}&dirflg=w`
  : `https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lon}&travelmode=walking`;

function choose(i, first) {
  pick = i;
  const b = bridges[pick];
  spot = findSpot(lines, xy(b.lat, b.lon));
  trains = []; lastFetch = 0;
  if (!spot || !(spot.A || spot.B)) { $('where').textContent = 'Couldn\'t place that bridge on a line'; return; }
  const nm = id => spot.L.stations[id]?.name;
  const between = spot.A && spot.B ? `between ${nm(spot.A)} and ${nm(spot.B)}` : `near ${nm(spot.A || spot.B)}`;
  $('where').textContent = `${spot.L.name} line, ${between}`;
  renderBridge(); render();
  refresh().catch(fail).finally(() => { if (first && loading) { step('trains', 'done'); loading = false; renderSteps(); render(); } });
}

// ---------- loading progress ----------
const steps = {
  loc:    { label: 'Finding your location', state: 'wait' },
  lines:  { label: 'Getting train lines and times from TfL', state: 'wait' },
  map:    { label: 'Getting the bridge map from OpenStreetMap', state: 'wait' },
  trains: { label: 'Working out trains under the bridge', state: 'wait' },
};
let loading = true;
function step(k, state, note) {
  steps[k].state = state;
  if (note !== undefined) steps[k].note = note;
  renderSteps();
}
function renderSteps() {
  $('steps').hidden = !loading;
  if (!loading) return;
  const icon = { wait: '', busy: '<i class="spin"></i>', done: '✓', fail: '!' };
  $('steps').innerHTML = '<h2>Getting ready</h2><ol>' + Object.values(steps).map(s =>
    `<li class="${s.state}"><span class="ic">${icon[s.state]}</span><span>${esc(s.label)}${s.note ? `<small>${esc(s.note)}</small>` : ''}</span></li>`).join('') + '</ol>';
}

async function start(lat, lon) {
  $('msg').hidden = true;
  if (!spot) $('where').textContent = 'Looking for railway bridges…';
  cosLat = Math.cos(lat * Math.PI / 180);
  const prev = bridges[pick];
  here = { lat, lon };
  try {
    step('loc', 'done');
    step('lines', 'busy', '');
    step('map', 'busy', 'Usually a few seconds, sometimes up to 30');
    // TfL (lines and train times) and the bridge map load at the same time.
    const mapP = osmBridges(lat, lon, note => step('map', 'busy', note))
      .then(r => { step('map', r ? 'done' : 'fail', r ? '' : 'Unavailable, using the nearest point on the line'); return r; });
    const ids = await nearbyLines(lat, lon);
    if (!ids.length) { step('lines', 'fail', 'No Overground station within 2.5 km'); $('where').textContent = 'No Overground line nearby'; showMsg('There\'s no London Overground station within 2.5 km of you.'); return; }
    lines = await Promise.all(ids.map(lineData));
    step('lines', 'done', '');
    const osm = await mapP;
    step('trains', 'busy');
    // Keep only bridges over lines TfL has trains for.
    bridges = (osm || []).filter(b => {
      // TfL's track shapes are rough straight lines between stations, so allow some distance,
      // but the railway the bridge crosses must run roughly the same way as the TfL line there.
      let L = null, bestD = Infinity;
      for (const line of lines) for (const pa of line.paths) {
        const pr = project(pa, xy(b.lat, b.lon));
        const turn = b.railAng == null ? 0 : Math.abs(((pr.ang - b.railAng) % 180 + 270) % 180 - 90);
        // Close to the line always counts; further away only if the railway runs the same way.
        if ((pr.dist < 60 || (pr.dist < 250 && turn < 45)) && pr.dist < bestD) { bestD = pr.dist; L = line; }
      }
      if (L) { b.line = L.name; b.L = L; }
      return !!L;
    });
    if (osm) mapInfo += ` ${bridges.length} on Overground lines.`;
    // Station platforms are good places to watch too (you'll need to touch in).
    const seen = new Set();
    for (const L of lines) for (const [id, st] of Object.entries(L.stations)) {
      if (st.lat == null || seen.has(id)) continue;
      seen.add(id);
      const b = { lat: st.lat, lon: st.lon, kind: 'station', name: `${st.name} station`, named: true, line: L.name, L };
      if (measure(b).dist <= 1300) bridges.push(b);
    }
    if (!bridges.some(b => b.kind !== 'station')) {
      const s = findSpot(lines, xy(lat, lon));
      if (!s) { showMsg('Couldn\'t match your position to a railway line.'); return; }
      const pt = pointAt(s.path, s.chain);
      bridges.unshift({ ...pt, kind: 'line', name: osm ? 'Nearest point on the line' : 'Nearest point on the line (bridge map unavailable)' });
    }
    bridges.sort((a, b) => measure(a).dist - measure(b).dist);
    const keep = bridges.filter(isFav);   // favourites stay even if far down the list
    bridges = bridges.slice(0, 60);
    for (const b of keep) if (!bridges.includes(b)) bridges.push(b);
    labelBridges();
    const same = prev && bridges.findIndex(b => b.name === prev.name && Math.abs(b.lat - prev.lat) < 1e-4);
    choose(same > 0 ? same : 0, true);
    clearInterval(timer);
    timer = setInterval(() => { render(); if (spot && Date.now() - lastFetch > REFRESH_MS) refresh().catch(fail); }, 1000);
    follow();
  } catch (e) { fail(e); }
}

// Convert a chainage on a path back to lat/lon.
function pointAt(path, c) {
  const { pts, cum } = path;
  let i = cum.findIndex(v => v >= c); if (i < 1) i = 1;
  const t = (c - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
  const x = pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), y = pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1]);
  return { lat: y / 6371000 * 180 / Math.PI, lon: x / (6371000 * cosLat) * 180 / Math.PI };
}

// Keep the distance and arrow live as you walk.
function follow() {
  if (watchId != null || !navigator.geolocation || !here?.live) return;
  watchId = navigator.geolocation.watchPosition(p => {
    here = { lat: p.coords.latitude, lon: p.coords.longitude, live: true };
    renderBridge();
  }, () => {}, { enableHighAccuracy: true, maximumAge: 5000 });
}

function onTurn(e) {
  let h = e.webkitCompassHeading != null ? e.webkitCompassHeading : (e.absolute && e.alpha != null ? 360 - e.alpha : null);
  if (h == null) return;
  compass = (h + (screen.orientation?.angle || 0)) % 360;
  renderBridge();
}
addEventListener('deviceorientationabsolute', onTurn);
addEventListener('deviceorientation', onTurn);
async function askCompass() {
  try { if ((await DeviceOrientationEvent.requestPermission()) === 'granted') addEventListener('deviceorientation', onTurn); } catch {}
}

function fail(e) {
  console.error(e);
  if (loading) step('lines', 'fail', 'Couldn\'t reach TfL');
  $('where').textContent = 'Couldn\'t reach TfL';
  showMsg('Couldn\'t get train data from TfL. Check your signal and try again.');
}

function locate() {
  if (!navigator.geolocation) { showMsg('This browser can\'t share your location.'); return; }
  if (!spot) { $('where').textContent = 'Finding you…'; step('loc', 'busy'); }
  navigator.geolocation.getCurrentPosition(
    p => { start(p.coords.latitude, p.coords.longitude).then(() => { here.live = true; follow(); }); },
    () => { if (!spot) { step('loc', 'fail', 'Location not allowed'); $('where').textContent = 'Location not available'; showMsg('Location is turned off for this app. Allow it in your phone\'s settings, or try a sample spot.'); } },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
}

function bindButtons() {
  $('go') && ($('go').onclick = locate);
  $('demo') && ($('demo').onclick = () => start(DEMO.lat, DEMO.lon));
}
$('compass').onclick = askCompass;
$('nextb').onclick = () => choose((pick + 1) % bridges.length);

// ---------- list of bridges within a chosen range ----------
const RANGES = [400, 600, 800, 1000];
let LIST_RANGE = 600;
try { const v = +localStorage.getItem('range'); if (RANGES.includes(v)) LIST_RANGE = v; } catch {}
function renderRanges() {
  $('ranges').innerHTML = RANGES.map(r => `<button data-r="${r}" aria-pressed="${r === LIST_RANGE}">${r} m</button>`).join('');
}
$('ranges').onclick = e => {
  const b = e.target.closest('button[data-r]');
  if (!b) return;
  LIST_RANGE = +b.dataset.r;
  try { localStorage.setItem('range', LIST_RANGE); } catch {}
  renderPicker();
};
let pickerKey = '';
// ---------- favourites (up to 3, kept on this phone) ----------
const MAX_FAVS = 3;
let favs = [];
try { favs = JSON.parse(localStorage.getItem('favs')) || []; } catch {}
const sameSpot = (a, b) => (a.kind || 'over') === (b.kind || 'over') &&
  Math.hypot(...[0, 1].map(k => xy(a.lat, a.lon)[k] - xy(b.lat, b.lon)[k])) < 30;
const favIndex = b => b ? favs.findIndex(f => sameSpot(f, b)) : -1;
const isFav = b => favIndex(b) >= 0;
function toggleFav(b) {
  const i = favIndex(b);
  if (i >= 0) favs.splice(i, 1);
  else if (favs.length >= MAX_FAVS) { toast(`You can have up to ${MAX_FAVS} favourites. Tap ★ on one to remove it first.`); return; }
  else { favs.push({ lat: b.lat, lon: b.lon, kind: b.kind || 'over', name: b.name, label: b.label || b.name, line: b.line || '' }); toast('Added to favourites'); }
  try { localStorage.setItem('favs', JSON.stringify(favs)); } catch {}
  pickerKey = ''; renderPicker(); renderBridge();
}
let toastTimer;
function toast(text) {
  $('toast').textContent = text; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 3000);
}

function rowHtml(r) {
  const fav = isFav(r.b), sel = r.i === pick && r.i >= 0, away = r.i < 0;
  const where = away ? `${(r.dist / 1000).toFixed(1)} km away · open the app nearby to see its trains`
    : r.dist < 35 ? 'You\'re on it' : `${r.dist < 1000 ? Math.round(r.dist / 10) * 10 + ' m' : (r.dist / 1000).toFixed(1) + ' km'} ${DIRS[Math.round(r.bearing / 45) % 8]}`;
  return `<li class="${[sel && 'sel', fav && 'fav', away && 'away'].filter(Boolean).join(' ')}">
    <button class="pick" ${away ? 'disabled' : `data-i="${r.i}"`}${sel ? ' aria-current="true"' : ''}>
      <span class="tags">${fav ? '<span class="tag ftag">★ Favourite</span>' : ''}${sel ? '<span class="tag">Selected</span>' : ''}</span>
      <span class="bn">${esc(r.b.label || r.b.name)}</span>
      <span class="bm">${where}${r.b.line ? ' · ' + esc(r.b.line) + ' line' : ''}</span>
      <span class="bk k-${esc(r.b.kind || 'over')}">${esc(kindOf(r.b).tag)}</span>
    </button>
    <button class="star" data-fav="${away ? 'f' + favIndex(r.b) : r.i}" aria-pressed="${fav}" aria-label="${fav ? 'Remove from favourites' : 'Add to favourites'}">${fav ? '★' : '☆'}</button>
    <a class="map" href="${esc(mapUrl(r.b))}" target="_blank" rel="noopener">Map</a>
  </li>`;
}

function renderPicker() {
  if (!bridges.length || !here) return;
  $('picker').hidden = false;
  const rows = bridges.map((b, i) => ({ b, i, ...measure(b) }));
  // Favourites first: from this area's list where possible, otherwise as saved (too far to load trains).
  const favRows = favs.map(f => rows.find(r => sameSpot(r.b, f)) || { b: f, i: -1, ...measure(f) });
  let near = rows.filter(r => r.dist <= LIST_RANGE && !isFav(r.b));
  const note = near.length ? `${near.length} more place${near.length > 1 ? 's' : ''} to watch trains within ${LIST_RANGE} m: bridges, railway bridges overhead, level crossings and stations. Tap one to see its trains.`
    : `Nothing else within ${LIST_RANGE} m. The nearest places are below.`;
  if (!near.length) near = rows.filter(r => !isFav(r.b)).slice(0, 3);
  const favHtml = favRows.map(rowHtml).join('');
  const html = near.map(rowHtml).join('');
  const fnote = favs.length ? `${favs.length} of ${MAX_FAVS}. Tap ★ to remove.` : `Tap ☆ on any place to keep it here (up to ${MAX_FAVS}).`;
  // Only redraw when something visible changed, so taps aren't lost mid-redraw.
  const key = LIST_RANGE + note + html + favHtml + mapInfo;
  if (key === pickerKey) return;
  pickerKey = key;
  renderRanges();
  $('fnote').textContent = fnote;
  $('flist').innerHTML = favHtml;
  $('pnote').textContent = note;
  $('mapinfo').textContent = mapInfo;
  $('ptitle').textContent = `Places to watch within ${LIST_RANGE} m`;
  $('blist').innerHTML = html;
}
$('remap').onclick = () => {
  // Fetch a fresh live map (skipping the built-in one and saved copies).
  forceLive = true;
  try { Object.keys(localStorage).filter(k => k.startsWith('br')).forEach(k => localStorage.removeItem(k)); } catch {}
  mapInfo = 'Reloading bridge map…'; pickerKey = ''; renderPicker();
  if (TEST.length === 2 && TEST.every(n => isFinite(n) && n !== 0)) start(TEST[0], TEST[1]); else locate();
};
$('favb').onclick = () => bridges[pick] && toggleFav(bridges[pick]);
$('tolist').onclick = () => $('picker').scrollIntoView({ behavior: 'smooth', block: 'start' });
$('picker').onclick = e => {
  const star = e.target.closest('button[data-fav]');
  if (star) {
    const v = star.dataset.fav;
    toggleFav(v[0] === 'f' ? favs[+v.slice(1)] : bridges[+v]);
    return;
  }
  const btn = e.target.closest('button[data-i]');
  if (!btn) return;
  choose(+btn.dataset.i);
  scrollTo({ top: 0, behavior: 'smooth' });
};

bindButtons();
// Find you as soon as the app opens, and again whenever it comes back to the front.
// Test mode: add ?at=LAT,LON to the address to pretend you're standing there.
const TEST = (new URLSearchParams(location.search).get('at') || '').split(',').map(Number);
if (TEST.length === 2 && TEST.every(n => isFinite(n) && n !== 0)) {
  $('testbar').hidden = false;
  $('testbar').textContent = `Test mode: pretending you're at ${TEST[0].toFixed(5)}, ${TEST[1].toFixed(5)}. Remove ?at=… from the address to use your real location.`;
  start(TEST[0], TEST[1]);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && spot) refresh().catch(fail); });
} else {
  locate();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) locate(); });
}
// ---------- theme switch (remembered on this phone) ----------
function applySkin(name) {
  document.documentElement.dataset.skin = name;
  try { localStorage.setItem('skin', name); } catch {}
  document.querySelectorAll('#skins button').forEach(b => b.setAttribute('aria-pressed', b.dataset.skin === name));
  document.querySelector('h1').textContent = name === 'kids' ? 'Choo-choo!' : 'Train under the bridge';
  document.querySelector('meta[name=theme-color]').content = name === 'kids' ? '#8fd8ff' : '#14161a';
  $('blocks').querySelectorAll('i').forEach(i => i.classList.remove('on'));
  pickerKey = ''; render(); renderBridge(); renderPicker();
}
$('skins').onclick = e => { const b = e.target.closest('button[data-skin]'); if (b) applySkin(b.dataset.skin); };
applySkin(document.documentElement.dataset.skin === 'classic' ? 'classic' : 'kids');

// Show which version is running.
$('ver').textContent = 'Version ' + new Date(BUILD).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
