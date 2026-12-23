'use strict';

/* ---------- time signature grids ---------- */
// 4 counts per bar in both. "resolution" is the number of slots in a bar, so slots per count = resolution / 4.
// 4/4 normally has 16 (4 per count: 16ths); 32 gives 32nds, 48 gives triplets as well as 16ths.
// 6/8 normally has 12 (3 per count); 24 and 48 are finer.
const GRIDS = {
  '4/4': { basePer: 4, names: ['', 'e', 'and', 'a'], resolutions: [16, 32, 48] },
  '6/8': { basePer: 3, names: ['', 'and', 'a'], resolutions: [12, 24, 48] },
};
const RES_NAMES = {
  '4/4': { 16: 'Normal (16 per bar)', 32: 'Fine, 32nds (32 per bar)', 48: 'Triplets (48 per bar)' },
  '6/8': { 12: 'Normal (12 per bar)', 24: 'Fine (24 per bar)', 48: 'Extra fine (48 per bar)' },
};
const COUNTS = 4;
const MAX_BARS = 32;
// Swing is -10..10. Each whole step moves a hit by this % of a standard slot (4/4: a 16th note; 6/8: a third of a count),
// whatever the resolution, so the same number sounds the same at every resolution.
// Chosen from a measured samba recording, where the 4th 16th sits about 22% of a slot early.
const SWING_PERCENT_PER_STEP = 2.5;
const HITS = ['ghost', 'normal', 'accent'];
const NO_CLICK = 'none'; // the "None" choice in the Bim bom list: no sound, no samples to load
const baseRes = ts => GRIDS[ts].basePer * COUNTS;
// the label to show over slot `sub` (0-based) inside a count, or '' for an unlabelled slot
function slotLabel(ts, res, sub) {
  const per = res / COUNTS, g = GRIDS[ts], f = per / g.basePer;
  if (Number.isInteger(f) && sub % f === 0) return g.names[sub / f];
  if (ts === '4/4' && per === 12) { if (sub === 4) return 'trip'; if (sub === 8) return 'let'; }
  return '';
}
const isTripLabel = s => s === 'trip' || s === 'let';

/* ---------- pattern parsing / validation ---------- */
// Current format: "bar.slot", both counted from 1; the slot counts across the whole bar.
function parsePosition(at, bars, res) {
  const m = /^(\d+)\.(\d+)$/.exec(String(at).trim());
  if (!m) throw new Error('a position looks like "2.7" (bar 2, slot 7)');
  const bar = parseInt(m[1], 10), slot = parseInt(m[2], 10);
  if (bar < 1 || bar > bars) throw new Error(`bar ${bar} is outside 1-${bars}`);
  if (slot < 1 || slot > res) throw new Error(`the slot should be between 1 and ${res}`);
  return (bar - 1) * res + slot - 1; // global step index
}
// Older files have no "resolution" and name positions like "2.3and". They still load.
function parseLegacyPosition(at, ts, bars) {
  const g = { perCount: GRIDS[ts].basePer, names: GRIDS[ts].names };
  const m = /^(\d+)\.(#?)([0-9a-z]+)$/i.exec(String(at).trim());
  if (!m) throw new Error('a position looks like "2.3and" (bar 2, the "and" of count 3) or "2.#7"');
  const bar = parseInt(m[1], 10);
  if (bar < 1 || bar > bars) throw new Error(`bar ${bar} is outside 1-${bars}`);
  const spb = baseRes(ts);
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
  if (!Number.isInteger(bars) || bars < 1 || bars > MAX_BARS) errors.push(`"bars" should be a whole number from 1 to ${MAX_BARS}.`);
  if (d.instrument != null && typeof d.instrument !== 'string') errors.push('"instrument" should be a name in quotes, such as "Caixa".');
  if (!Array.isArray(d.notes)) errors.push('"notes" should be a list of hits.');
  const legacy = d.resolution == null;
  const res = legacy || !GRIDS[ts] ? (GRIDS[ts] ? baseRes(ts) : 16) : d.resolution;
  if (!legacy && GRIDS[ts] && !GRIDS[ts].resolutions.includes(res))
    errors.push(`"resolution" should be ${GRIDS[ts].resolutions.join(', ')} for ${ts}.`);
  if (errors.length) return { errors };

  const notes = new Map();
  d.notes.forEach((n, i) => {
    const label = `Note ${i + 1}${n && n.at != null ? ` (${n.at})` : ''}`;
    if (!n || typeof n !== 'object') return errors.push(`${label}: should look like { "at": "1.1", "hit": "normal" }.`);
    let step;
    try { step = legacy ? parseLegacyPosition(n.at, ts, bars) : parsePosition(n.at, bars, res); } catch (e) { return errors.push(`${label}: ${e.message}.`); }
    const hit = n.hit == null ? 'normal' : n.hit;
    if (!HITS.includes(hit)) return errors.push(`${label}: "hit" should be "ghost", "normal" or "accent".`);
    const swing = n.swing == null ? 0 : n.swing;
    if (typeof swing !== 'number' || !isFinite(swing) || swing < -10 || swing > 10)
      return errors.push(`${label}: "swing" should be a number from -10 to 10.`);
    if (notes.has(step)) return errors.push(`${label}: there is already a hit at this position.`);
    notes.set(step, { hit, swing });
  });
  if (errors.length) return { errors };
  return { pattern: { title: d.title || '', bars, timesig: ts, res, instrument: d.instrument || '', notes } };
}

/* ---------- state ---------- */
const $ = id => document.getElementById(id);
const el = {
  play: $('play'), bpm: $('bpm'), bpmOut: $('bpmOut'),
  patternSel: $('patternSel'), instrSel: $('instrSel'), drumVol: $('drumVol'), metVol: $('metVol'),
  clickSel: $('clickSel'), showClick: $('showClick'), grid: $('grid'), errors: $('errors'), file: $('file'),
  help: $('help'), helpBtn: $('helpBtn'),
  editBtn: $('editBtn'), newBtn: $('newBtn'), tools: $('tools'), nameIn: $('nameIn'), saveMine: $('saveMine'), delMine: $('delMine'), saveMsg: $('saveMsg'),
  editbar: $('editbar'), ebDone: $('ebDone'), undoBtn: $('undoBtn'), redoBtn: $('redoBtn'), selInfo: $('selInfo'), hitSeg: $('hitSeg'),
  swRange: $('swRange'), swMinus: $('swMinus'), swPlus: $('swPlus'), swZero: $('swZero'), swOut: $('swOut'),
  newDlg: $('newDlg'), newName: $('newName'), newCreate: $('newCreate'), newRes: $('newRes'), resSel: $('resSel'),
  view: $('view'), viewBtn: $('viewBtn'), viewText: $('viewText'), viewName: $('viewName'),
  copyBtn: $('copyBtn'), dlBtn: $('dlBtn'), viewMsg: $('viewMsg'),
};
let sampleIndex = null;
let pattern = null;
let currentData = null; // the pattern as parsed from JSON, kept as-is for viewing / downloading
let currentName = 'pattern.json';
let cellsByStep = [];
let editing = false, selStep = -1, dirty = false;
let layout = { mode: 'strip', rows: 1 }; // how the bars are drawn right now
let source = { kind: 'example', id: '' }; // example | mine | file | new
let loadedTitle = '';
let exampleList = [];
const undoStack = [], redoStack = [];
const buffers = {}; // instrument id -> {ghost:[buf], normal:[], accent:[]}; 'metronome' -> {bim, bom}
const lastVariant = {};

/* ---------- settings persistence (optional) ---------- */
const store = {
  get(k) { try { return localStorage.getItem('solid.' + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('solid.' + k, v); return true; } catch (e) { return false; } },
};
function restoreSettings() {
  for (const [k, node] of [['bpm', el.bpm], ['drumVol', el.drumVol], ['metVol', el.metVol]]) {
    const v = store.get(k); if (v != null && !isNaN(+v)) node.value = v;
  }
  el.bpmOut.textContent = el.bpm.value;
  el.showClick.checked = store.get('showClick') === '1'; // hidden unless the person asked for it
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
  metGain.gain.value = el.metVol.value / 100;
}
async function loadBuffer(url) {
  const data = await (await fetch(url)).arrayBuffer();
  return new Promise((res, rej) => ctx.decodeAudioData(data, res, rej));
}
async function loadMetronome() {
  const id = el.clickSel.value, key = 'metronome:' + id;
  if (id === NO_CLICK) return;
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
const tp = { playing: false, step: 0, nextTime: 0, timer: 0, raf: 0, queue: [], current: -1 };

function setPlayLabel(html) { el.play.innerHTML = html; }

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
  tp.playing = true;
  tp.step = 0;
  tp.nextTime = ctx.currentTime + 0.1;
  tp.queue = []; tp.current = -1;
  tp.timer = setInterval(schedule, TICK_MS);
  tp.raf = requestAnimationFrame(animate);
  setPlayLabel('&#9632; Stop');
}

function stopPlayback() {
  clearInterval(tp.timer); cancelAnimationFrame(tp.raf);
  tp.playing = false; tp.queue = [];
  highlight(-1);
  setPlayLabel('&#9654; Play');
}

function schedule() {
  const spb = pattern.res, perCount = spb / COUNTS;
  const basePer = GRIDS[pattern.timesig].basePer;
  const total = pattern.bars * spb;
  const met = buffers['metronome:' + el.clickSel.value];
  while (tp.nextTime < ctx.currentTime + LOOKAHEAD) {
    const slotDur = 60 / el.bpm.value / perCount;
    const baseSlotDur = 60 / el.bpm.value / basePer; // swing is measured against a standard slot
    const t = tp.nextTime, step = tp.step;
    const inBar = step % spb;
    if (met && inBar % perCount === 0) { // met is empty when the bim bom is set to None
      const countIdx = inBar / perCount; // 0..3 -> bim bom bim bom
      playBuffer(met[countIdx % 2 === 0 ? 'bim' : 'bom'], t, metGain);
    }
    const n = pattern.notes.get(step);
    if (n) playBuffer(pickVariant(el.instrSel.value, n.hit), t + (n.swing * SWING_PERCENT_PER_STEP / 100) * baseSlotDur, drumGain);
    tp.queue.push({ t, step });
    tp.nextTime += slotDur;
    tp.step = (step + 1) % total; // always loops
  }
}

function animate() {
  if (!tp.playing) return;
  const now = ctx.currentTime;
  let cur = null;
  while (tp.queue.length && tp.queue[0].t <= now) cur = tp.queue.shift();
  if (cur) { highlight(cur.step); }
  tp.raf = requestAnimationFrame(animate);
}

function highlight(step) {
  if (tp.current >= 0 && cellsByStep[tp.current]) cellsByStep[tp.current].forEach(c => c.classList.remove('on'));
  tp.current = step;
  if (step >= 0 && cellsByStep[step]) {
    cellsByStep[step].forEach(c => c.classList.add('on'));
    const bar = cellsByStep[step][0].closest('.bar');
    const r = bar.getBoundingClientRect();
    // follow the playhead down the page, but never while editing: the person is working somewhere on the page and must not be moved
    if (!editing && (r.top < 0 || r.bottom > window.innerHeight)) bar.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

/* ---------- rendering ---------- */
function div(cls, text) {
  const d = document.createElement('div');
  d.className = cls; if (text != null) d.textContent = text; return d;
}

/* ---- small builders shared by both layouts ---- */
function makeMarker(n) {
  const m = div('marker ' + n.hit);
  m.title = n.hit + (n.swing ? `, swing ${n.swing}` : '');
  // % of this slot's width (a finer grid has narrower slots, so the same swing is a bigger share of one)
  if (n.swing) { m.style.position = 'relative'; m.style.left = `${n.swing * SWING_PERCENT_PER_STEP * (pattern.res / COUNTS / GRIDS[pattern.timesig].basePer)}%`; }
  return m;
}
// arrow points the way the hit is nudged (left = early, right = late), number = how much
function swingNodes(n) {
  const early = n.swing < 0, amt = +Math.abs(n.swing).toFixed(1);
  const num = document.createElement('span'); num.className = 'n'; num.textContent = String(amt);
  const arrow = document.createElement('span'); arrow.textContent = early ? '\u2190' : '\u2192';
  return { nodes: early ? [arrow, num] : [num, arrow], title: `${early ? 'early' : 'late'} by ${amt}` };
}
function slotName(step) {
  const spb = pattern.res, per = spb / COUNTS;
  const bar = Math.floor(step / spb) + 1, slot = step % spb;
  const count = Math.floor(slot / per) + 1, sub = slot % per;
  const name = slotLabel(pattern.timesig, spb, sub);
  return `bar ${bar}, count ${count}` + (name ? ` "${name}"` : sub ? `, position ${sub + 1} of ${per}` : '');
}
function makeEditable(hitEl, step) {
  hitEl.dataset.step = step;
  if (!editing) return;
  const n = pattern.notes.get(step);
  hitEl.setAttribute('role', 'button'); hitEl.tabIndex = 0;
  hitEl.setAttribute('aria-label', `${slotName(step)}: ${n ? n.hit : 'empty'}`);
}

/* ---- layout choice ----
   Strip: one long row per bar. Stacked: each count on its own row, or split over several rows when the slots are still too narrow.
   While editing a slot must be at least MIN_TAP_SLOT_PX wide to tap; when only viewing, a much smaller slot is fine. */
const MIN_TAP_SLOT_PX = 40, MIN_VIEW_SLOT_PX = 14;
function chooseLayout() {
  if (!pattern) return { mode: 'strip', rows: 1 };
  const w = el.grid.clientWidth; if (!w) return { mode: 'strip', rows: 1 };
  const res = pattern.res, per = res / COUNTS;
  const usable = w - 18 - (w <= 520 ? 37 : 42); // grid width minus padding and the label column (2.3rem / 2.6rem)
  const min = editing ? MIN_TAP_SLOT_PX : MIN_VIEW_SLOT_PX;
  if (usable / res >= min) return { mode: 'strip', rows: 1 };
  let rows = per; // worst case: one slot per row
  for (let r = 1; r <= per; r++) if (per % r === 0 && usable / (per / r) >= min) { rows = r; break; }
  return { mode: 'stacked', rows };
}
const layoutKey = l => l.mode + l.rows;

function render() {
  // Rebuilding the grid empties it for a moment, which would shrink the page and throw the scroll position to the top.
  // So hold the grid's height while rebuilding, then put the page back where it was.
  const y = window.scrollY;
  el.grid.style.minHeight = el.grid.offsetHeight + 'px';
  el.grid.textContent = '';
  cellsByStep = [];
  if (!pattern) { el.grid.style.minHeight = ''; return; }
  layout = chooseLayout();
  document.querySelectorAll('.clk-leg').forEach(li => { li.hidden = !el.showClick.checked; });
  const hasSwing = [...pattern.notes.values()].some(n => n.swing);
  $('swingLegend').hidden = !hasSwing;
  if (layout.mode === 'stacked') renderStacked(layout.rows); else renderStrip(hasSwing || editing);
  el.grid.style.minHeight = '';
  if (Math.abs(window.scrollY - y) > 1) window.scrollTo({ top: y, behavior: 'instant' });
  if (tp.playing && tp.current >= 0 && cellsByStep[tp.current]) cellsByStep[tp.current].forEach(c => c.classList.add('on'));
}

// Bar heading. While editing it carries Duplicate and Remove for that bar.
function barHead(b) {
  const head = div('bar-head');
  const h = document.createElement('h3'); h.textContent = `Bar ${b + 1}`; head.appendChild(h);
  if (editing) {
    const dup = document.createElement('button');
    dup.type = 'button'; dup.className = 'btn bar-btn'; dup.textContent = 'Duplicate'; dup.dataset.barAct = 'dup'; dup.dataset.bar = b;
    dup.setAttribute('aria-label', `Duplicate bar ${b + 1}`);
    if (pattern.bars >= MAX_BARS) { dup.disabled = true; dup.title = `A pattern can have up to ${MAX_BARS} bars`; }
    head.appendChild(dup);
    if (pattern.bars > 1) {
      const rm = document.createElement('button');
      rm.type = 'button'; rm.className = 'btn bar-btn'; rm.textContent = 'Remove'; rm.dataset.barAct = 'rm'; rm.dataset.bar = b;
      rm.setAttribute('aria-label', `Remove bar ${b + 1}`);
      head.appendChild(rm);
    }
  }
  return head;
}

// One long strip per bar: labels / click / drums / swing
function renderStrip(showSwing) {
  const ts = pattern.timesig, spb = pattern.res, per = spb / COUNTS;
  const roomy = (el.grid.clientWidth - 60) / spb >= 26; // narrow slots cannot fit the triplet labels beside the 16th ones
  const instLabel = (sampleIndex.instruments[el.instrSel.value] || {}).label || 'Drum';
  for (let b = 0; b < pattern.bars; b++) {
    const bar = div('bar');
    bar.appendChild(barHead(b));
    const grid = div('bar-grid'); grid.style.setProperty('--cols', spb);
    const showClick = el.showClick.checked;
    const rows = { lbl: [div('gut', '')], click: [div('gut wrap', 'Bim bom')], hit: [div('gut', instLabel)], sw: [div('gut', 'Swing')] };
    for (let s = 0; s < spb; s++) {
      const step = b * spb + s;
      const sub = s % per, count = Math.floor(s / per);
      const beat = sub === 0 ? ' beat' : '';
      let text = sub === 0 ? String(count + 1) : slotLabel(ts, spb, sub);
      if (isTripLabel(text) && !roomy) text = '';
      const lbl = div('cell lbl' + beat + (isTripLabel(text) ? ' trip' : ''), text);
      const clk = div('cell' + beat);
      if (sub === 0) {
        const mk = div('mk ' + (count % 2 === 0 ? 'bim' : 'bom'));
        mk.title = count % 2 === 0 ? 'bim' : 'bom'; clk.appendChild(mk);
      }
      const n = pattern.notes.get(step);
      const hit = div('cell hit' + beat + (n ? '' : ' empty') + (step === selStep ? ' sel' : ''));
      makeEditable(hit, step);
      if (n) hit.appendChild(makeMarker(n));
      const sw = div('cell sw' + beat);
      if (n && n.swing) { const s2 = swingNodes(n); sw.append(...s2.nodes); sw.title = s2.title; }
      rows.lbl.push(lbl); rows.click.push(clk); rows.hit.push(hit); rows.sw.push(sw);
      cellsByStep[step] = showClick ? [lbl, clk, hit, sw] : [lbl, hit, sw];
    }
    [rows.lbl, showClick && rows.click, rows.hit, showSwing && rows.sw].filter(Boolean).forEach(r => r.forEach(c => grid.appendChild(c)));
    bar.appendChild(grid); el.grid.appendChild(bar);
  }
}

// Narrow screens while editing: each count on its own row, so every slot is a big tap target
function renderStacked(rowsPerCount) {
  const ts = pattern.timesig, spb = pattern.res, per = spb / COUNTS, subPer = per / rowsPerCount;
  for (let b = 0; b < pattern.bars; b++) {
    const bar = div('bar stacked' + (rowsPerCount > 1 ? ' fine' : ''));
    bar.appendChild(barHead(b));
    for (let c = 0; c < COUNTS; c++) {
      for (let rr = 0; rr < rowsPerCount; rr++) {
        const row = div('count-row' + (rr ? ' cont' : '')); row.style.setProperty('--per', subPer);
        const cg = div('cgut');
        if (rr === 0) {
          const mk = div('mk ' + (c % 2 === 0 ? 'bim' : 'bom')); mk.title = c % 2 === 0 ? 'bim' : 'bom';
          cg.append(div('cnum', String(c + 1)));
          if (el.showClick.checked) cg.append(mk);
        }
        row.appendChild(cg);
        for (let k = 0; k < subPer; k++) {
          const sub = rr * subPer + k;
          const step = b * spb + c * per + sub;
          const n = pattern.notes.get(step);
          const cell = div('scell' + (sub === 0 ? ' beat' : ''));
          const text = sub === 0 ? String(c + 1) : slotLabel(ts, spb, sub);
          const lbl = div('slbl' + (isTripLabel(text) ? ' trip' : ''), text);
          const hit = div('hit' + (n ? '' : ' empty') + (step === selStep ? ' sel' : ''));
          makeEditable(hit, step);
          if (n) hit.appendChild(makeMarker(n));
          const sw = div('ssw');
          if (n && n.swing) { const s2 = swingNodes(n); sw.append(...s2.nodes); sw.title = s2.title; }
          cell.append(lbl, hit, sw);
          row.appendChild(cell);
          cellsByStep[step] = [cell];
        }
        bar.appendChild(row);
      }
    }
    el.grid.appendChild(bar);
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

// The dropdown is the only place the pattern name is shown, so keep its label in step with the name box.
function updateTitleLabel() {
  if (!pattern || source.kind === 'example') return;
  const opt = el.patternSel.selectedOptions[0]; if (!opt) return;
  const t = pattern.title.trim() || 'Untitled';
  opt.textContent = source.kind === 'file' ? `${t} (from file)` : source.kind === 'new' ? `${t} (new)` : t;
}

function loadPatternData(data, name, src) {
  const res = validatePattern(data);
  if (res.errors) { showErrors(res.errors); return false; }
  showErrors([]);
  if (tp.playing) stopPlayback();
  pattern = res.pattern;
  currentData = toData(pattern);
  currentName = name || 'pattern.json';
  source = src || { kind: 'file' };
  loadedTitle = pattern.title;
  dirty = false; editing = false; selStep = -1;
  undoStack.length = 0; redoStack.length = 0;
  const want = pattern.instrument.toLowerCase();
  const id = Object.keys(sampleIndex.instruments).find(k => k === want || sampleIndex.instruments[k].label.toLowerCase() === want);
  if (id) el.instrSel.value = id;
  else if (pattern.instrument) showErrors([`Instrument "${pattern.instrument}" has no samples; using ${el.instrSel.selectedOptions[0].textContent}.`]);
  el.nameIn.value = pattern.title;
  refreshPatternList();
  render();
  updateEditUi();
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
  dirty = false;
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

/* ---------- editing ---------- */
function stepToAt(step, res) {
  return `${Math.floor(step / res) + 1}.${(step % res) + 1}`;
}
// The pattern as it is saved and downloaded: always the current format, whatever format it was loaded from.
function toData(p) {
  const notes = [...p.notes.entries()].sort((x, y) => x[0] - y[0]).map(([step, n]) => {
    const o = { at: stepToAt(step, p.res), hit: n.hit };
    if (n.swing) o.swing = +n.swing.toFixed(1);
    return o;
  });
  const d = {};
  if (p.title) d.title = p.title;
  d.timesig = p.timesig; d.bars = p.bars; d.resolution = p.res;
  if (p.instrument) d.instrument = p.instrument;
  d.notes = notes;
  return d;
}
// rebuild the saved/downloadable pattern from what is on screen
function syncData() { currentData = toData(pattern); }

const snap = () => JSON.stringify({ res: pattern.res, bars: pattern.bars, notes: [...pattern.notes.entries()] });
function restoreSnap(s) {
  const o = JSON.parse(s);
  if (o.res !== pattern.res || o.bars !== pattern.bars) selStep = -1;
  pattern.res = o.res; pattern.bars = o.bars; pattern.notes = new Map(o.notes);
}
let lastUndoKey = '', lastUndoTime = 0;
function pushUndo(key) {
  const now = Date.now();
  if (key && key === lastUndoKey && now - lastUndoTime < 800) { lastUndoTime = now; return; } // one undo step per slider drag
  lastUndoKey = key || ''; lastUndoTime = now;
  undoStack.push(snap()); if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0;
}
function afterEdit() { syncData(); dirty = true; render(); updateEditUi(); }
function undo() { if (!undoStack.length) return; redoStack.push(snap()); restoreSnap(undoStack.pop()); lastUndoKey = ''; afterEdit(); }
function redo() { if (!redoStack.length) return; undoStack.push(snap()); restoreSnap(redoStack.pop()); lastUndoKey = ''; afterEdit(); }

function setHit(step, hit) { // hit '' = rest
  pushUndo();
  if (!hit) pattern.notes.delete(step);
  else { const old = pattern.notes.get(step); pattern.notes.set(step, { hit, swing: old ? old.swing : 0 }); }
  afterEdit();
}
function setSwing(step, v) {
  const n = pattern.notes.get(step); if (!n) return;
  v = Math.max(-10, Math.min(10, v));
  pushUndo('swing' + step);
  n.swing = v; afterEdit();
}

// Change how finely the bar is divided. Hits keep their place in time; if any would land between two slots, refuse.
function setResolution(newRes) {
  const old = pattern.res; if (newRes === old) return;
  const moved = new Map(); let blocked = 0;
  for (const [step, n] of pattern.notes) {
    const bar = Math.floor(step / old), pos = ((step % old) * newRes) / old;
    if (Number.isInteger(pos)) moved.set(bar * newRes + pos, n); else blocked++;
  }
  if (blocked) {
    flashSave(`That detail would not fit ${blocked} of your hits. Move or remove them first.`, 6000);
    updateEditUi(); return;
  }
  pushUndo();
  pattern.res = newRes; pattern.notes = moved; selStep = -1;
  afterEdit();
}
// Insert a copy of bar b (0-based) straight after it; later bars move along.
function duplicateBar(b) {
  if (pattern.bars >= MAX_BARS) return;
  const res = pattern.res, from = b * res, to = (b + 1) * res;
  pushUndo();
  const next = new Map();
  for (const [step, n] of pattern.notes) next.set(step >= to ? step + res : step, n);
  for (const [step, n] of pattern.notes) if (step >= from && step < to) next.set(step + res, { ...n });
  pattern.notes = next; pattern.bars += 1; selStep = -1;
  afterEdit();
  flashSave(`Bar ${b + 2} is a copy of bar ${b + 1}.`);
}
function removeBar(b) {
  if (pattern.bars <= 1) return;
  const res = pattern.res, from = b * res, to = (b + 1) * res;
  const hasHits = [...pattern.notes.keys()].some(s => s >= from && s < to);
  if (hasHits && !window.confirm(`Remove bar ${b + 1} and its hits? You can press Undo to get it back.`)) return;
  pushUndo();
  const next = new Map();
  for (const [step, n] of pattern.notes) { if (step < from) next.set(step, n); else if (step >= to) next.set(step - res, n); }
  pattern.notes = next; pattern.bars -= 1; selStep = -1;
  afterEdit();
  flashSave(`Bar ${b + 1} removed.`);
}
function fillResOptions(sel, ts, value) {
  sel.textContent = '';
  GRIDS[ts].resolutions.forEach(r => sel.add(new Option(RES_NAMES[ts][r], String(r))));
  sel.value = String(value || baseRes(ts));
}

async function audition(hit) {
  try {
    await ensureAudio(); await loadInstrument(el.instrSel.value);
    playBuffer(pickVariant(el.instrSel.value, hit), ctx.currentTime, drumGain);
  } catch (e) { /* silent: the grid still works without sound */ }
}

// tap an empty slot: add a ghost. Tap a hit: select it. Tap the selected hit again: ghost > normal > accent > rest
function onSlotTap(step) {
  const n = pattern.notes.get(step);
  if (!n) { selStep = step; setHit(step, 'ghost'); audition('ghost'); return; }
  if (selStep !== step) { selStep = step; render(); updateEditUi(); audition(n.hit); return; }
  const order = ['ghost', 'normal', 'accent', ''];
  const next = order[(order.indexOf(n.hit) + 1) % order.length];
  setHit(step, next); if (next) audition(next);
}

function updateEditUi() {
  document.body.classList.toggle('editing', editing);
  el.tools.hidden = !editing;
  $('tempoRow').hidden = editing; // the bar is full while editing
  document.querySelectorAll('#editbar .eb-edit').forEach(e => { e.hidden = !editing; }); // the bar always shows Play; editing controls only while editing
  el.editBtn.textContent = editing ? 'Done' : 'Edit';
  el.editBtn.disabled = !pattern; el.viewBtn.disabled = !pattern;
  el.delMine.hidden = source.kind !== 'mine';
  if (!pattern || !editing) return;
  fillResOptions(el.resSel, pattern.timesig, pattern.res);
  const has = selStep >= 0, n = has ? pattern.notes.get(selStep) : null;
  el.selInfo.textContent = has ? `${slotName(selStep)}: ${n ? n.hit : 'empty'}` : 'Tap a spot to add a hit, or tap a hit to select it.';
  el.hitSeg.querySelectorAll('.seg').forEach(b => { b.disabled = !has; b.setAttribute('aria-pressed', String(has && b.dataset.hit === (n ? n.hit : ''))); });
  const sw = n ? n.swing : 0;
  [el.swRange, el.swMinus, el.swPlus, el.swZero].forEach(c => { c.disabled = !n; });
  el.swRange.value = sw;
  el.swOut.textContent = sw === 0 ? 'On time' : (sw < 0 ? `\u2190 ${-sw}` : `${sw} \u2192`);
  el.undoBtn.disabled = !undoStack.length; el.redoBtn.disabled = !redoStack.length;
}

function enterEdit() {
  if (!pattern) return;
  editing = true; selStep = -1;
  ensureAudio().then(() => loadInstrument(el.instrSel.value)).catch(() => {}); // warm up so the first tap has sound
  render(); updateEditUi();
  el.tools.scrollIntoView({ block: 'start', behavior: 'smooth' }); // bring the grid and controls into view
}
function exitEdit() { editing = false; selStep = -1; render(); updateEditUi(); }

function confirmDiscard() {
  return !dirty || window.confirm('You have changes that are not saved. Leave without saving?');
}

/* ---------- My patterns (kept on this device) ---------- */
function readMine() { try { return JSON.parse(store.get('mine') || '[]'); } catch (e) { return []; } }
const fileSlug = t => (String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pattern') + '.json';

function refreshPatternList() {
  const sel = el.patternSel; sel.textContent = '';
  if (source.kind === 'file' || source.kind === 'new') sel.add(new Option(`${pattern.title || 'Untitled'} (${source.kind === 'new' ? 'new' : 'from file'})`, '__current'));
  exampleList.forEach(p => sel.add(new Option(p.title, p.file)));
  const mine = readMine();
  if (mine.length) {
    const og = document.createElement('optgroup'); og.label = 'My patterns';
    mine.forEach(m => og.appendChild(new Option(m.title, 'mine:' + m.id)));
    sel.appendChild(og);
  }
  updateMineUi();
  sel.value = source.kind === 'example' ? source.id : source.kind === 'mine' ? 'mine:' + source.id : '__current';
}

function flashSave(text, ms) {
  el.saveMsg.textContent = text;
  clearTimeout(flashSave.t); flashSave.t = setTimeout(() => { el.saveMsg.textContent = ''; }, ms || 3000);
}
function saveToMine() {
  let title = pattern.title.trim() || 'My pattern';
  if (source.kind === 'example' && title === loadedTitle) title += ' (my copy)';
  pattern.title = title; el.nameIn.value = title; syncData();
  const list = readMine();
  const id = source.kind === 'mine' ? source.id : 'p' + Date.now().toString(36);
  const rec = { id, title, data: structuredClone(currentData) };
  const i = list.findIndex(x => x.id === id);
  if (i >= 0) list[i] = rec; else list.push(rec);
  if (!store.set('mine', JSON.stringify(list))) {
    showErrors(['Your browser would not let us save on this device. Use Download to keep a copy instead.']);
    return;
  }
  source = { kind: 'mine', id }; loadedTitle = title; dirty = false;
  showErrors([]); refreshPatternList(); updateEditUi();
  flashSave('Saved to My patterns');
}
function deleteMine() {
  if (source.kind !== 'mine') return;
  if (!window.confirm(`Delete "${pattern.title}" from My patterns?`)) return;
  store.set('mine', JSON.stringify(readMine().filter(m => m.id !== source.id)));
  dirty = false;
  el.patternSel.value = exampleList.length ? exampleList[0].file : '';
  el.patternSel.dispatchEvent(new Event('change'));
}

function createNewPattern() {
  if (!confirmDiscard()) return;
  const ts = (document.querySelector('input[name="newTs"]:checked') || {}).value || '4/4';
  const name = el.newName.value.trim() || 'My pattern';
  const inst = (sampleIndex.instruments[el.instrSel.value] || {}).label || 'Caixa';
  el.newDlg.close();
  const res = +el.newRes.value || baseRes(ts);
  if (loadPatternData({ title: name, timesig: ts, bars: 1, resolution: res, instrument: inst, notes: [] }, fileSlug(name), { kind: 'new' })) enterEdit();
}

// With None chosen there is nothing for the bim bom volume to control, so grey it out.
function syncClickUi() { el.metVol.disabled = el.clickSel.value === NO_CLICK; }

/* ---------- slider fill ---------- */
function paintRange(r) {
  if (r.id === 'swRange') return; // centred slider: no fill
  const pct = ((r.value - r.min) / (r.max - r.min)) * 100;
  r.style.setProperty('--fill', pct + '%');
}
document.addEventListener('input', e => { if (e.target.type === 'range') paintRange(e.target); });

/* ---------- wiring ---------- */
el.play.addEventListener('click', () => (tp.playing ? stopPlayback() : startPlayback()));
el.bpm.addEventListener('input', () => { el.bpmOut.textContent = el.bpm.value; store.set('bpm', el.bpm.value); });
el.drumVol.addEventListener('input', () => { applyVolumes(); store.set('drumVol', el.drumVol.value); });
el.metVol.addEventListener('input', () => { applyVolumes(); store.set('metVol', el.metVol.value); });
el.showClick.addEventListener('change', () => { store.set('showClick', el.showClick.checked ? '1' : '0'); render(); });
el.clickSel.addEventListener('change', async () => {
  store.set('clickSel', el.clickSel.value);
  syncClickUi();
  if (tp.playing) { try { await loadMetronome(); } catch (e) { showErrors(['The bim bom sounds could not be loaded. Check your connection and try again.']); } }
});
el.instrSel.addEventListener('change', async () => {
  render();
  if (tp.playing) { try { await loadInstrument(el.instrSel.value); } catch (e) { showErrors(['The drum sounds could not be loaded. Check your connection and try again.']); } }
});
// The version is read from the offline-cache file, so there is only one place to bump it.
async function showVersion() {
  try {
    const t = await (await fetch('sw.js')).text();
    const m = t.match(/VERSION\s*=\s*'solid-v(\d+)'/);
    if (m) { $('ver').textContent = m[1]; $('verLine').hidden = false; }
  } catch (e) { /* no version shown */ }
}
el.helpBtn.addEventListener('click', () => { showVersion(); el.help.showModal(); });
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

function say(text) {
  const m = $('importMsg'); m.textContent = text; m.hidden = !text;
  clearTimeout(say.t); if (text) say.t = setTimeout(() => say(''), 6000);
}
function exportAll() {
  const mine = readMine(); if (!mine.length) return;
  const pack = { patterns: mine.map(m => ({ ...m.data, title: m.title })) };
  const blob = new Blob([JSON.stringify(pack, null, 1) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'sol-id-my-patterns.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  say(`Saved ${mine.length} pattern${mine.length === 1 ? '' : 's'} to a file.`);
}
// A file can hold one pattern, or a list of them under "patterns". Everything good is added to My patterns.
el.file.addEventListener('change', async () => {
  const f = el.file.files[0]; el.file.value = '';
  if (!f || !confirmDiscard()) return;
  let data;
  try { data = JSON.parse(await f.text()); }
  catch (e) { showErrors([`${f.name} could not be read. Look for a missing comma, bracket or quote mark.`]); return; }
  const items = data && Array.isArray(data.patterns) ? data.patterns : [data];
  const list = readMine(); let added = 0, updated = 0, bad = 0, last = null;
  items.forEach((d, n) => {
    const res = validatePattern(d);
    if (res.errors) { bad++; return; }
    const title = (typeof d.title === 'string' && d.title.trim()) || (items.length === 1 ? f.name.replace(/\.json$/i, '') : `Imported ${n + 1}`);
    const rec = { id: 'p' + Date.now().toString(36) + n, title, data: { ...d, title } };
    const i = list.findIndex(x => x.title === title);
    if (i >= 0) { rec.id = list[i].id; list[i] = rec; updated++; } else { list.push(rec); added++; }
    last = rec;
  });
  if (!last) { showErrors([`${f.name} has no patterns we could use. Check it is a Sol-id pattern file.`]); return; }
  if (!store.set('mine', JSON.stringify(list))) { showErrors(['Your browser would not let us save on this device.']); return; }
  loadPatternData(last.data, last.title, { kind: 'mine', id: last.id });
  const parts = [];
  if (added) parts.push(`${added} added`); if (updated) parts.push(`${updated} replaced`); if (bad) parts.push(`${bad} skipped (not valid)`);
  say(`Imported: ${parts.join(', ')}. Find them under My patterns.`);
  updateMineUi();
});
function updateMineUi() { $('exportAll').hidden = !readMine().length; }
$('exportAll').addEventListener('click', exportAll);

el.patternSel.addEventListener('change', async () => {
  const v = el.patternSel.value;
  if (v === '__current') return;
  if (!confirmDiscard()) { refreshPatternList(); return; } // put the selection back
  try {
    if (v.startsWith('mine:')) {
      const rec = readMine().find(m => 'mine:' + m.id === v);
      if (!rec) throw new Error('missing');
      loadPatternData(structuredClone(rec.data), fileSlug(rec.title), { kind: 'mine', id: rec.id });
    } else {
      const r = await fetch('patterns/' + v);
      loadPatternData(await r.json(), v, { kind: 'example', id: v });
    }
  } catch (e) { showErrors(['That pattern could not be loaded.']); }
});

/* ---------- editing controls ---------- */
el.editBtn.addEventListener('click', () => (editing ? exitEdit() : enterEdit()));
el.ebDone.addEventListener('click', exitEdit);
el.undoBtn.addEventListener('click', undo);
el.redoBtn.addEventListener('click', redo);
const newTs = () => (document.querySelector('input[name="newTs"]:checked') || {}).value || '4/4';
el.newBtn.addEventListener('click', () => { el.newName.value = 'My pattern'; fillResOptions(el.newRes, newTs()); el.newDlg.showModal(); });
document.querySelectorAll('input[name="newTs"]').forEach(r => r.addEventListener('change', () => fillResOptions(el.newRes, newTs())));
el.resSel.addEventListener('change', () => { if (pattern) setResolution(+el.resSel.value); });
el.newCreate.addEventListener('click', createNewPattern);
el.newDlg.addEventListener('click', e => { if (e.target === el.newDlg) el.newDlg.close(); });
el.saveMine.addEventListener('click', saveToMine);
el.delMine.addEventListener('click', deleteMine);
el.nameIn.addEventListener('input', () => { if (!pattern) return; pattern.title = el.nameIn.value; updateTitleLabel(); syncData(); dirty = true; });

el.grid.addEventListener('click', e => {
  if (!editing) return;
  const act = e.target.closest('[data-bar-act]');
  if (act) { const b = +act.dataset.bar; if (act.dataset.barAct === 'dup') duplicateBar(b); else removeBar(b); return; }
  const c = e.target.closest('[data-step]'); if (c) onSlotTap(+c.dataset.step);
});
el.grid.addEventListener('keydown', e => {
  if (!editing || (e.key !== 'Enter' && e.key !== ' ')) return;
  const c = e.target.closest('[data-step]'); if (!c) return;
  e.preventDefault(); onSlotTap(+c.dataset.step);
});
el.hitSeg.addEventListener('click', e => {
  const b = e.target.closest('.seg'); if (!b || selStep < 0) return;
  setHit(selStep, b.dataset.hit); if (b.dataset.hit) audition(b.dataset.hit);
});
el.swRange.addEventListener('input', () => setSwing(selStep, +el.swRange.value));
el.swMinus.addEventListener('click', () => { const n = pattern.notes.get(selStep); if (n) setSwing(selStep, n.swing - 1); });
el.swPlus.addEventListener('click', () => { const n = pattern.notes.get(selStep); if (n) setSwing(selStep, n.swing + 1); });
el.swZero.addEventListener('click', () => setSwing(selStep, 0));

window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
let resizeTimer = 0;
window.addEventListener('resize', () => {  // rotating a phone can flip between the strip and stacked layouts
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (pattern && layoutKey(chooseLayout()) !== layoutKey(layout)) render(); }, 150);
});

async function init() {
  restoreSettings();
  document.querySelectorAll('input[type=range]').forEach(paintRange);
  try {
    sampleIndex = await (await fetch('samples/index.json')).json();
    for (const [id, info] of Object.entries(sampleIndex.instruments)) el.instrSel.add(new Option(info.label, id));
    for (const [id, info] of Object.entries(sampleIndex.metronome)) el.clickSel.add(new Option(info.label, id));
    el.clickSel.add(new Option('None', NO_CLICK));
    if (sampleIndex.metronome['deep-phone']) el.clickSel.value = 'deep-phone'; // phone-friendly unless the person chose otherwise
    const savedClick = store.get('clickSel');
    if (savedClick && (savedClick === NO_CLICK || sampleIndex.metronome[savedClick])) el.clickSel.value = savedClick;
    syncClickUi();
    const list = await (await fetch('patterns/index.json')).json();
    exampleList = list;
    list.forEach(p => el.patternSel.add(new Option(p.title, p.file)));
    if (list.length) { el.patternSel.value = list[0].file; el.patternSel.dispatchEvent(new Event('change')); }
  } catch (e) {
    showErrors(['Sol-id could not load its files. If you opened the file directly from your computer, open it from its web address instead.']);
  }
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    // When a new version of the app takes over, reload once so the person is not left running the old one
    // (unless they are in the middle of editing, in which case it waits for their next visit).
    let hadController = !!navigator.serviceWorker.controller, reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) { hadController = true; return; } // the very first install is not an update
      if (reloaded || editing || dirty || tp.playing) return;
      reloaded = true; location.reload();
    });
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
init();
