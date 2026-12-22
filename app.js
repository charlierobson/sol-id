'use strict';

/* ---------- time signature grids ---------- */
// 4 counts per bar in both. 4/4: 4 slots per count (16ths). 6/8: 3 slots per count (12 per bar).
const GRIDS = {
  '4/4': { perCount: 4, names: ['', 'e', 'and', 'a'] },
  '6/8': { perCount: 3, names: ['', 'and', 'a'] },
};
const COUNTS = 4;
// Swing is -10..10. Each whole step moves a hit by this % of one slot (so 10 = a quarter of a slot).
// Chosen from a measured samba recording, where the 4th 16th sits about 22% of a slot early.
const SWING_PERCENT_PER_STEP = 2.5;
const HITS = ['ghost', 'normal', 'accent'];
const slotsPerBar = ts => GRIDS[ts].perCount * COUNTS;

/* ---------- pattern parsing / validation ---------- */
function parsePosition(at, ts, bars) {
  const g = GRIDS[ts];
  const m = /^(\d+)\.(#?)([0-9a-z]+)$/i.exec(String(at).trim());
  if (!m) throw new Error('a position looks like "2.3and" (bar 2, the "and" of count 3) or "2.#7"');
  const bar = parseInt(m[1], 10);
  if (bar < 1 || bar > bars) throw new Error(`bar ${bar} is outside 1-${bars}`);
  const spb = slotsPerBar(ts);
  let slot;
  if (m[2] === '#') {
    if (!/^\d+$/.test(m[3])) throw new Error('there should be a number after the #');
    const o = parseInt(m[3], 10);
    if (o < 1 || o > spb) throw new Error(`the number after the # should be between 1 and ${spb} in ${ts}`);
    slot = o - 1;
  } else {
    const t = /^([1-4])([a-z]*)$/i.exec(m[3]);
    if (!t) throw new Error(`"${m[3]}" is not a position we recognise`);
    const sub = g.names.indexOf(t[2].toLowerCase());
    if (sub < 0) throw new Error(`${ts} has no "${t[2]}" position (use ${g.names.filter(Boolean).join(' or ')})`);
    slot = (parseInt(t[1], 10) - 1) * g.perCount + sub;
  }
  return (bar - 1) * spb + slot; // global step index
}

function validatePattern(d) {
  const errors = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { errors: ['The file should start with { and end with }.'] };
  const ts = d.timesig;
  if (!GRIDS[ts]) errors.push('"timesig" should be "4/4" or "6/8".');
  const bars = d.bars;
  if (!Number.isInteger(bars) || bars < 1 || bars > 32) errors.push('"bars" should be a whole number from 1 to 32.');
  if (d.instrument != null && typeof d.instrument !== 'string') errors.push('"instrument" should be a name in quotes, such as "Caixa".');
  if (!Array.isArray(d.notes)) errors.push('"notes" should be a list of hits.');
  if (errors.length) return { errors };

  const notes = new Map();
  d.notes.forEach((n, i) => {
    const label = `Note ${i + 1}${n && n.at != null ? ` (${n.at})` : ''}`;
    if (!n || typeof n !== 'object') return errors.push(`${label}: should look like { "at": "1.1", "hit": "normal" }.`);
    let step;
    try { step = parsePosition(n.at, ts, bars); } catch (e) { return errors.push(`${label}: ${e.message}.`); }
    const hit = n.hit == null ? 'normal' : n.hit;
    if (!HITS.includes(hit)) return errors.push(`${label}: "hit" should be "ghost", "normal" or "accent".`);
    const swing = n.swing == null ? 0 : n.swing;
    if (typeof swing !== 'number' || !isFinite(swing) || swing < -10 || swing > 10)
      return errors.push(`${label}: "swing" should be a number from -10 to 10.`);
    if (notes.has(step)) return errors.push(`${label}: there is already a hit at this position.`);
    notes.set(step, { hit, swing });
  });
  if (errors.length) return { errors };
  return { pattern: { title: d.title || '', bars, timesig: ts, instrument: d.instrument || '', notes } };
}

/* ---------- state ---------- */
const $ = id => document.getElementById(id);
const el = {
  play: $('play'), bpm: $('bpm'), bpmOut: $('bpmOut'), loop: $('loop'), countin: $('countin'),
  patternSel: $('patternSel'), instrSel: $('instrSel'), drumVol: $('drumVol'), metVol: $('metVol'),
  metMute: $('metMute'), clickSel: $('clickSel'), grid: $('grid'), errors: $('errors'), title: $('title'), meta: $('meta'), file: $('file'),
  help: $('help'), helpBtn: $('helpBtn'),
  view: $('view'), viewBtn: $('viewBtn'), viewText: $('viewText'), viewName: $('viewName'),
  copyBtn: $('copyBtn'), dlBtn: $('dlBtn'), viewMsg: $('viewMsg'),
};
let sampleIndex = null;
let pattern = null;
let currentData = null; // the pattern as parsed from JSON, kept as-is for viewing / downloading
let currentName = 'pattern.json';
let cellsByStep = [];
const buffers = {}; // instrument id -> {ghost:[buf], normal:[], accent:[]}; 'metronome' -> {bim, bom}
const lastVariant = {};

/* ---------- settings persistence (optional) ---------- */
const store = {
  get(k) { try { return localStorage.getItem('solid.' + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('solid.' + k, v); } catch (e) { /* ignore */ } },
};
function restoreSettings() {
  for (const [k, node] of [['bpm', el.bpm], ['drumVol', el.drumVol], ['metVol', el.metVol]]) {
    const v = store.get(k); if (v != null && !isNaN(+v)) node.value = v;
  }
  for (const [k, node] of [['loop', el.loop], ['countin', el.countin], ['metMute', el.metMute]]) {
    const v = store.get(k); if (v != null) node.checked = v === '1';
  }
  el.bpmOut.textContent = el.bpm.value;
}

/* ---------- audio ---------- */
let ctx = null, master = null, drumGain = null, metGain = null;

function ensureAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    master = ctx.createGain(); master.connect(ctx.destination);
    drumGain = ctx.createGain(); drumGain.connect(master);
    metGain = ctx.createGain(); metGain.connect(master);
    applyVolumes();
  }
  if (ctx.state !== 'running') return ctx.resume();
  return Promise.resolve();
}
function applyVolumes() {
  if (!ctx) return;
  drumGain.gain.value = el.drumVol.value / 100;
  metGain.gain.value = el.metMute.checked ? 0 : el.metVol.value / 100;
}
async function loadBuffer(url) {
  const data = await (await fetch(url)).arrayBuffer();
  return new Promise((res, rej) => ctx.decodeAudioData(data, res, rej));
}
async function loadMetronome() {
  const id = el.clickSel.value, key = 'metronome:' + id;
  if (buffers[key]) return;
  const m = sampleIndex.metronome[id];
  buffers[key] = { bim: await loadBuffer(m.bim), bom: await loadBuffer(m.bom) };
}
async function loadInstrument(id) {
  if (buffers[id]) return;
  const info = sampleIndex.instruments[id];
  const set = {};
  for (const hit of HITS) {
    set[hit] = [];
    for (let i = 1; i <= info.variants[hit]; i++) set[hit].push(await loadBuffer(`samples/${id}/${hit}_${i}.wav`));
  }
  buffers[id] = set;
}
function playBuffer(buf, when, dest) {
  const s = ctx.createBufferSource();
  s.buffer = buf; s.connect(dest); s.start(Math.max(when, ctx.currentTime));
}
function pickVariant(id, hit) {
  const list = buffers[id][hit];
  const key = id + hit;
  let i = Math.floor(Math.random() * list.length);
  if (list.length > 1 && i === lastVariant[key]) i = (i + 1) % list.length;
  lastVariant[key] = i;
  return list[i];
}

/* ---------- transport ---------- */
const LOOKAHEAD = 0.12, TICK_MS = 25;
const tp = { playing: false, step: 0, nextTime: 0, timer: 0, raf: 0, queue: [], endTime: null, current: -1 };

async function startPlayback() {
  if (!pattern || tp.playing) return;
  try {
    await ensureAudio();
    await loadMetronome();
    await loadInstrument(el.instrSel.value);
  } catch (e) {
    showErrors(['The sounds could not be loaded. Check your connection and try again.']);
    return;
  }
  const spb = slotsPerBar(pattern.timesig);
  tp.playing = true;
  tp.step = el.countin.checked ? -spb : 0;
  tp.nextTime = ctx.currentTime + 0.1;
  tp.queue = []; tp.endTime = null; tp.current = -1;
  tp.timer = setInterval(schedule, TICK_MS);
  tp.raf = requestAnimationFrame(animate);
  el.play.innerHTML = '&#9632; Stop';
}

function stopPlayback() {
  clearInterval(tp.timer); cancelAnimationFrame(tp.raf);
  tp.playing = false; tp.queue = [];
  highlight(-1);
  el.play.innerHTML = '&#9654; Play';
}

function schedule() {
  const spb = slotsPerBar(pattern.timesig);
  const perCount = GRIDS[pattern.timesig].perCount;
  const total = pattern.bars * spb;
  const met = buffers['metronome:' + el.clickSel.value];
  while (tp.endTime == null && tp.nextTime < ctx.currentTime + LOOKAHEAD) {
    const slotDur = 60 / el.bpm.value / perCount;
    const t = tp.nextTime, step = tp.step;
    const inBar = ((step % spb) + spb) % spb;
    if (inBar % perCount === 0) {
      const countIdx = inBar / perCount; // 0..3 -> bim bom bim bom
      playBuffer(met[countIdx % 2 === 0 ? 'bim' : 'bom'], t, metGain);
    }
    if (step >= 0) {
      const n = pattern.notes.get(step);
      if (n) playBuffer(pickVariant(el.instrSel.value, n.hit), t + (n.swing * SWING_PERCENT_PER_STEP / 100) * slotDur, drumGain);
      tp.queue.push({ t, step });
    }
    tp.nextTime += slotDur;
    tp.step++;
    if (tp.step >= total) {
      if (el.loop.checked) tp.step = 0;
      else { tp.endTime = tp.nextTime; clearInterval(tp.timer); }
    }
  }
}

function animate() {
  if (!tp.playing) return;
  const now = ctx.currentTime;
  let cur = null;
  while (tp.queue.length && tp.queue[0].t <= now) cur = tp.queue.shift();
  if (cur) { highlight(cur.step); }
  if (tp.endTime != null && now >= tp.endTime) return stopPlayback();
  tp.raf = requestAnimationFrame(animate);
}

function highlight(step) {
  if (tp.current >= 0 && cellsByStep[tp.current]) cellsByStep[tp.current].forEach(c => c.classList.remove('on'));
  tp.current = step;
  if (step >= 0 && cellsByStep[step]) {
    cellsByStep[step].forEach(c => c.classList.add('on'));
    const bar = cellsByStep[step][0].closest('.bar');
    const r = bar.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) bar.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

/* ---------- rendering ---------- */
function div(cls, text) {
  const d = document.createElement('div');
  d.className = cls; if (text != null) d.textContent = text; return d;
}

function render() {
  el.grid.textContent = '';
  cellsByStep = [];
  if (!pattern) return;
  const g = GRIDS[pattern.timesig];
  const spb = slotsPerBar(pattern.timesig);
  const instLabel = (sampleIndex.instruments[el.instrSel.value] || {}).label || 'Drum';
  const hasSwing = [...pattern.notes.values()].some(n => n.swing);
  $('swingLegend').hidden = !hasSwing;
  for (let b = 0; b < pattern.bars; b++) {
    const bar = div('bar');
    const h = document.createElement('h3'); h.textContent = `Bar ${b + 1}`; bar.appendChild(h);
    const grid = div('bar-grid'); grid.style.setProperty('--cols', spb);
    const rows = { lbl: [div('gut', '')], click: [div('gut', 'Click')], hit: [div('gut', instLabel)], sw: [div('gut', 'Swing')] };
    for (let s = 0; s < spb; s++) {
      const step = b * spb + s;
      const sub = s % g.perCount, count = Math.floor(s / g.perCount);
      const beat = sub === 0 ? ' beat' : '';
      const lbl = div('cell lbl' + beat, sub === 0 ? String(count + 1) : g.names[sub]);
      const clk = div('cell' + beat);
      if (sub === 0) {
        const mk = div('mk ' + (count % 2 === 0 ? 'bim' : 'bom'));
        mk.title = count % 2 === 0 ? 'bim' : 'bom'; clk.appendChild(mk);
      }
      const hit = div('cell' + beat);
      const n = pattern.notes.get(step);
      if (n) {
        const m = div('marker ' + n.hit);
        m.title = n.hit + (n.swing ? `, swing ${n.swing}` : '');
        if (n.swing) { m.style.position = 'relative'; m.style.left = `${n.swing * SWING_PERCENT_PER_STEP}%`; } // % of the slot width
        hit.appendChild(m);
      }
      // swing row: arrow points the way the hit is nudged (left = early, right = late), number = how much
      const sw = div('cell sw' + beat);
      if (n && n.swing) {
        const early = n.swing < 0, amt = Math.abs(n.swing);
        const num = document.createElement('span'); num.className = 'n'; num.textContent = String(+amt.toFixed(1));
        const arrow = document.createElement('span'); arrow.textContent = early ? '\u2190' : '\u2192';
        sw.append(...(early ? [arrow, num] : [num, arrow]));
        sw.title = `${early ? 'early' : 'late'} by ${+amt.toFixed(1)}`;
      }
      rows.lbl.push(lbl); rows.click.push(clk); rows.hit.push(hit); rows.sw.push(sw);
      cellsByStep[step] = [lbl, clk, hit, sw];
    }
    (hasSwing ? [rows.lbl, rows.click, rows.hit, rows.sw] : [rows.lbl, rows.click, rows.hit]).forEach(r => r.forEach(c => grid.appendChild(c)));
    bar.appendChild(grid); el.grid.appendChild(bar);
  }
}

function showErrors(list) {
  el.errors.hidden = !list.length;
  el.errors.textContent = '';
  if (!list.length) return;
  const p = document.createElement('div'); p.textContent = 'This pattern could not be loaded:';
  const ul = document.createElement('ul');
  list.slice(0, 12).forEach(e => { const li = document.createElement('li'); li.textContent = e; ul.appendChild(li); });
  if (list.length > 12) { const li = document.createElement('li'); li.textContent = `…and ${list.length - 12} more.`; ul.appendChild(li); }
  el.errors.append(p, ul);
}

function loadPatternData(data, name) {
  const res = validatePattern(data);
  if (res.errors) { showErrors(res.errors); return false; }
  showErrors([]);
  if (tp.playing) stopPlayback();
  pattern = res.pattern;
  currentData = data;
  currentName = name || 'pattern.json';
  el.viewBtn.disabled = false;
  const want = pattern.instrument.toLowerCase();
  const id = Object.keys(sampleIndex.instruments).find(k => k === want || sampleIndex.instruments[k].label.toLowerCase() === want);
  if (id) el.instrSel.value = id;
  else if (pattern.instrument) showErrors([`Instrument "${pattern.instrument}" has no samples; using ${el.instrSel.selectedOptions[0].textContent}.`]);
  el.title.textContent = pattern.title || 'Untitled pattern';
  el.meta.textContent = `${pattern.bars} bar${pattern.bars > 1 ? 's' : ''} · ${pattern.timesig} · ${pattern.notes.size} hits`;
  render();
  return true;
}

/* ---------- view / download ---------- */
// Pretty-print with one note per line so long patterns stay readable and diff-able.
function formatPattern(d) {
  const kv = (k, v) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`;
  const head = Object.entries(d).filter(([k]) => k !== 'notes').map(([k, v]) => '  ' + kv(k, v));
  const notes = d.notes.map(n => '    { ' + Object.entries(n).map(([k, v]) => kv(k, v)).join(', ') + ' }');
  return '{\n' + head.concat(['  "notes": [\n' + notes.join(',\n') + '\n  ]']).join(',\n') + '\n}\n';
}
function downloadName() {
  const base = currentName.replace(/\.json$/i, '').replace(/[^\w.-]+/g, '-') || 'pattern';
  return base + '.json';
}
function downloadPattern() {
  const blob = new Blob([formatPattern(currentData)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = downloadName();
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function flashMsg(text) {
  el.viewMsg.textContent = text;
  setTimeout(() => { el.viewMsg.textContent = ''; }, 2500);
}
async function copyPattern() {
  const text = formatPattern(currentData);
  try { await navigator.clipboard.writeText(text); flashMsg('Copied'); return; } catch (e) { /* fall through */ }
  el.viewText.focus(); el.viewText.select(); // fallback: user can copy manually
  flashMsg('Select all and copy it yourself (Ctrl or Cmd + C)');
}

/* ---------- slider fill ---------- */
function paintRange(r) {
  const pct = ((r.value - r.min) / (r.max - r.min)) * 100;
  r.style.setProperty('--fill', pct + '%');
}
document.addEventListener('input', e => { if (e.target.type === 'range') paintRange(e.target); });

/* ---------- wiring ---------- */
el.play.addEventListener('click', () => (tp.playing ? stopPlayback() : startPlayback()));
el.bpm.addEventListener('input', () => { el.bpmOut.textContent = el.bpm.value; store.set('bpm', el.bpm.value); });
el.drumVol.addEventListener('input', () => { applyVolumes(); store.set('drumVol', el.drumVol.value); });
el.metVol.addEventListener('input', () => { applyVolumes(); store.set('metVol', el.metVol.value); });
el.metMute.addEventListener('change', () => { applyVolumes(); store.set('metMute', el.metMute.checked ? '1' : '0'); });
el.loop.addEventListener('change', () => {
  store.set('loop', el.loop.checked ? '1' : '0');
  // turning loop back on while a final pass is pending isn't supported; stop cleanly instead
});
el.clickSel.addEventListener('change', async () => {
  store.set('clickSel', el.clickSel.value);
  if (tp.playing) { try { await loadMetronome(); } catch (e) { showErrors(['The bim bom sounds could not be loaded. Check your connection and try again.']); } }
});
el.countin.addEventListener('change', () => store.set('countin', el.countin.checked ? '1' : '0'));
el.instrSel.addEventListener('change', async () => {
  render();
  if (tp.playing) { try { await loadInstrument(el.instrSel.value); } catch (e) { showErrors(['The drum sounds could not be loaded. Check your connection and try again.']); } }
});
el.helpBtn.addEventListener('click', () => el.help.showModal());
el.viewBtn.addEventListener('click', () => {
  if (!currentData) return;
  el.viewName.textContent = downloadName();
  el.viewText.value = formatPattern(currentData);
  el.viewMsg.textContent = '';
  el.view.showModal();
});
el.copyBtn.addEventListener('click', copyPattern);
el.dlBtn.addEventListener('click', downloadPattern);
el.view.addEventListener('click', e => { if (e.target === el.view) el.view.close(); });
el.help.addEventListener('click', e => { if (e.target === el.help) el.help.close(); });

el.file.addEventListener('change', async () => {
  const f = el.file.files[0]; el.file.value = '';
  if (!f) return;
  try { loadPatternData(JSON.parse(await f.text()), f.name); }
  catch (e) { showErrors([`${f.name} could not be read. Look for a missing comma, bracket or quote mark.`]); }
});

el.patternSel.addEventListener('change', async () => {
  try {
    const r = await fetch('patterns/' + el.patternSel.value);
    loadPatternData(await r.json(), el.patternSel.value);
  } catch (e) { showErrors(['That pattern could not be loaded.']); }
});

async function init() {
  restoreSettings();
  document.querySelectorAll('input[type=range]').forEach(paintRange);
  try {
    sampleIndex = await (await fetch('samples/index.json')).json();
    for (const [id, info] of Object.entries(sampleIndex.instruments)) el.instrSel.add(new Option(info.label, id));
    for (const [id, info] of Object.entries(sampleIndex.metronome)) el.clickSel.add(new Option(info.label, id));
    const savedClick = store.get('clickSel');
    if (savedClick && sampleIndex.metronome[savedClick]) el.clickSel.value = savedClick;
    const list = await (await fetch('patterns/index.json')).json();
    list.forEach(p => el.patternSel.add(new Option(p.title, p.file)));
    if (list.length) { el.patternSel.value = list[0].file; el.patternSel.dispatchEvent(new Event('change')); }
  } catch (e) {
    showErrors(['Sol-id could not load its files. If you opened the file directly from your computer, open it from its web address instead.']);
  }
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
init();
