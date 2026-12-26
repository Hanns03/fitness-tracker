/* Fitness Tracker, version 1. All data stays on this computer (IndexedDB) and in backup files John keeps in OneDrive. */
'use strict';
const VERSION = '4.8.0';
const REASONS = [['injury', 'Injury'], ['tired', 'Tired'], ['sick', 'Sick'], ['other', 'Other']];
const EFFORTS = [['easy', 'Easy'], ['right', 'Just right'], ['hard', 'Too hard']];
const SWATCHES = ['#3fb950', '#f0883e', '#a371f7', '#4ea1ff', '#f778ba', '#e3b341'];

/* ================= storage ================= */
const IDB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('fitness-tracker', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  get(k) {
    return new Promise((res, rej) => {
      const t = this.db.transaction('kv').objectStore('kv').get(k);
      t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error);
    });
  },
  set(k, v) {
    return new Promise((res, rej) => {
      const tx = this.db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(v, k);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
  },
  del(k) {
    return new Promise((res, rej) => {
      const tx = this.db.transaction('kv', 'readwrite');
      tx.objectStore('kv').delete(k);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
  },
  keys() {
    return new Promise((res, rej) => {
      const t = this.db.transaction('kv').objectStore('kv').getAllKeys();
      t.onsuccess = () => res(t.result || []); t.onerror = () => rej(t.error);
    });
  }
};

/* ================= exercise photos ================= */
/* Each photo is a small JPEG (data URL) kept on this computer under the key "photo:<id>".
   The exercise only holds the id. Backups carry the pictures so another computer gets them too. */
const PHOTO_MAX = 1100;
function shrinkPhoto(file) {
  return new Promise((ok, bad) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, PHOTO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      let q = 0.8, out = c.toDataURL('image/jpeg', q);
      while (out.length > 200000 && q > 0.4) { q -= 0.1; out = c.toDataURL('image/jpeg', q); }
      ok(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); bad(new Error('This browser cannot open that picture. Choose a JPEG or PNG file (on the Mac, an iPhone HEIC photo can be saved as JPEG from Preview with File, Export).')); };
    img.src = url;
  });
}
const photoCache = {};
async function getPhoto(id) {
  if (!id) return null;
  if (!(id in photoCache)) { try { photoCache[id] = (await IDB.get('photo:' + id)) || null; } catch (e) { photoCache[id] = null; } }
  return photoCache[id];
}
async function putPhoto(id, data) { photoCache[id] = data; await IDB.set('photo:' + id, data); }
function pickPhoto(exId) {
  document.querySelectorAll('input.photo-pick').forEach(x => x.remove());
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*'; inp.className = 'photo-pick'; inp.hidden = true;
  document.body.appendChild(inp);
  inp.addEventListener('change', async () => {
    const f = inp.files && inp.files[0]; inp.remove(); if (!f) return;
    const ex = exById(exId); if (!ex) return;
    try {
      const data = await shrinkPhoto(f);
      const id = 'p' + uid();
      await putPhoto(id, data);
      ex.photo = id; ex.updated = nowISO();
      await flush(); render();
      if (!$('#modal').hidden && $('#modal .photo-view')) showPhoto(exId); else toast('Photo added');
    } catch (e) { modal(`<h2>Could not add that photo</h2><p class="muted">${esc(e.message)}</p><div class="actions"><button class="btn" data-act="closeModal">OK</button></div>`); }
  });
  inp.click();
}
async function showPhoto(exId) {
  const ex = exById(exId); if (!ex) return;
  const data = await getPhoto(ex.photo);
  const body = data ? `<img class="photo-big" src="${data}" alt="">`
    : `<p class="muted">${ex.photo ? 'The photo is not on this computer yet. Load a newer backup from the computer where it was added, or add it again here.' : 'No photo yet.'}</p>`;
  modal(`<div class="photo-view"><h2>${esc(ex.name)}</h2>${body}
    <div class="actions"><button class="btn" data-act="photoPick" data-ex="${ex.id}">${data ? 'Change photo' : 'Add photo'}</button>
    ${ex.photo ? `<button class="btn" data-act="photoRemove" data-ex="${ex.id}">Remove</button>` : ''}
    <button class="btn primary" data-act="closeModal">Close</button></div></div>`);
}
function removePhoto(exId) {
  const ex = exById(exId); if (!ex || !ex.photo) return;
  const old = ex.photo; ex.photo = null; ex.updated = nowISO();
  if (!$('#modal').hidden && $('#modal .photo-view')) closeModal();
  save(); render();
  toast('Photo removed', () => { ex.photo = old; ex.updated = nowISO(); save(); render(); });
}
async function photosForBackup() {
  const out = {};
  for (const e of db.exercises) if (e.photo) { const d = await getPhoto(e.photo); if (d) out[e.photo] = d; }
  return out;
}
async function tidyPhotos() {
  // Remove pictures no exercise uses any more (left over from Change or Remove).
  const used = new Set(db.exercises.map(e => e.photo).filter(Boolean));
  for (const k of await IDB.keys()) if (typeof k === 'string' && k.startsWith('photo:') && !used.has(k.slice(6))) await IDB.del(k);
}
function photoTag(ex) { return ex && ex.photo ? `<button class="ptag" data-act="photoShow" data-ex="${ex.id}" title="Show photo">📷 Photo</button>` : ''; }
function blankDb() {
  return { format: 1, exercises: [], groups: [], sessions: [], changes: [], daysoff: [], current: null, sync: null,
    settings: { theme: 'dark', volume: 0.6, lastBackup: null } };
}
let db = blankDb();
let saveTimer = null;
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 250); }
function flush() { clearTimeout(saveTimer); saveTimer = null; scheduleSync(); return IDB.set('db', db).catch(e => toast('Could not save: ' + e.message)); }
document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) flush(); });
window.addEventListener('pagehide', () => { if (saveTimer) flush(); });

/* ================= helpers ================= */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const nowISO = () => new Date().toISOString();
const clone = o => JSON.parse(JSON.stringify(o));
function isoDate(d = new Date()) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function parseISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function daysBetween(a, b) { return Math.round((parseISO(b) - parseISO(a)) / 86400000); }
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function fmtDate(s, withYear) { const d = parseISO(s); return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}${withYear ? ' ' + d.getFullYear() : ''}`; }
function shortDate(s) { const d = parseISO(s); return `${d.getDate()} ${MON[d.getMonth()]}`; }
function agoText(date) {
  if (!date) return 'never';
  const n = daysBetween(date, isoDate());
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days`;
}
const fmtNum = n => (n == null ? '' : String(Math.round(n * 100) / 100));

const exById = id => db.exercises.find(e => e.id === id);
const groupById = id => db.groups.find(g => g.id === id);
const groupsSorted = () => db.groups.filter(g => !g.deleted).sort((a, b) => (a.order || 0) - (b.order || 0));
function curVar(g) { return g.variations.find(v => v.id === g.lastVariation) || g.variations[0]; }
const liveSessions = () => db.sessions.filter(s => !s.deleted);
function visibleItems(v) { return v.items.filter(it => { const e = exById(it.exId); return e && e.status !== 'retired'; }); }
function lastDone(groupId) {
  let best = null;
  for (const s of liveSessions()) if (s.groupId === groupId && (!best || s.date > best)) best = s.date;
  return best;
}
function sessionSort(a, b) { return a.date === b.date ? (a.finishedAt || 0) - (b.finishedAt || 0) : (a.date < b.date ? -1 : 1); }

function upNextFrom(ss) {
  const gs = groupsSorted().filter(g => g.variations.length);
  if (!gs.length) return null;
  const last = ss[ss.length - 1];
  const between = gs.find(g => g.between);
  const others = gs.filter(g => !g.between);
  const done = id => { let b = ''; for (const x of ss) if (x.groupId === id && x.date > b) b = x.date; return b; };
  const oldest = list => list.slice().sort((a, b) => done(a.id) < done(b.id) ? -1 : 1)[0];
  if (!last) return between || gs[0];
  const lg = groupById(last.groupId);
  if (between && (!lg || !lg.between)) return between;
  return oldest(others.length ? others : gs);
}
// skipped days count as used, so they are part of the order
function upNext() { return upNextFrom(orderEvents()); }
/* 4.7 timed exercises (measure 'time', e.g. Plank): targets and set values are whole seconds.
   Shown as "45 s" under a minute and "1:15" from a minute. Seconds never count as reps. */
const isTime = e => !!e && e.measure === 'time';
const durText = n => { n = Math.round(Number(n) || 0); return n < 60 ? `${n} s` : mmss(n); };
const durIn = n => n == null || n === '' ? '' : Number(n) < 60 ? String(n) : mmss(Number(n));   // for the boxes
const durUnit = str => /:/.test(str) ? 'min' : 's';
function parseDur(str) {   // 45, 45 s, 1:15 -> seconds; null when empty or not a time
  const x = String(str ?? '').trim().toLowerCase().replace(/\s*(s|sec|secs|seconds|min)\.?$/, '');
  let m = x.match(/^(\d+):(\d{0,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2] || 0);
  m = x.match(/^\d+([.,]\d+)?$/);
  return m ? Math.round(Number(x.replace(',', '.'))) : null;
}
const tgText = (arr, time) => time ? arr.map(durText).join(' / ') : arr.join('-');   // for the change log
/* value colours from the Excel file */
function valClass(v, t, easy, time) {
  if (v == null || v === '' || t == null) return '';
  const d = Number(v) - Number(t);
  if (d > 0) return 'v-above';
  if (d === 0) return 'v-on';
  if (easy) return 'v-soft';
  return d >= (time ? -Math.max(5, Number(t) * 0.1) : -2) ? 'v-amber' : 'v-red';
}
function setText(s, sides, time) {
  const f = time ? durText : fmtNum;
  if (s.st === 'skip') return 'S';
  if (s.st === 'pain') return 'P';
  if (s.v == null) return '-';
  if (sides === 'lr' && s.r != null && s.r !== s.v) return `L${f(s.v)} R${f(s.r)}`;
  return f(s.v);
}
function loadText(e) {
  if (e.measure === 'kg') return e.weightText || (e.weight != null ? `${fmtNum(e.weight)} kg` : 'kg ?');
  if (e.measure === 'springs') return `springs ${(e.springs || []).join(' ')}`;
  return '';
}
function planText(it, ex) {
  const parts = [];
  if (ex.measure === 'kg') parts.push(it.weight != null ? `${fmtNum(it.weight)} kg` : 'kg ?');
  if (ex.measure === 'springs') parts.push(`springs ${(it.springs || []).join(' ')}`);
  let t = isTime(ex) ? it.targets.map(durText).join(' / ') : it.targets.join(' ');
  if (it.bonus) t += ' + bonus';
  parts.push(t);
  return parts.join(' · ');
}
function lastTime(exId, beforeId) {
  const ss = liveSessions().filter(s => s.id !== beforeId).sort(sessionSort).reverse();
  for (const s of ss) {
    const e = s.entries.find(x => x.exId === exId && !x.replaced && x.sets.some(st => st.st === 'done'));
    if (e) return { date: s.date, entry: e };
  }
  return null;
}
function prevNote(exId, beforeId) {
  const ss = liveSessions().filter(s => s.id !== beforeId && !s.imported).sort(sessionSort).reverse();
  for (const s of ss) {
    const e = s.entries.find(x => x.exId === exId && !x.hold && !x.notToday);
    if (e) return e.note ? { date: s.date, note: e.note } : null;
  }
  return null;
}
function sessionReps(s) { return s.entries.reduce((n, e) => n + entryReps(e, exById(e.exId)).n, 0); }
function sessionHeld(s) { return s.entries.reduce((n, e) => n + entryHeld(e, exById(e.exId)), 0); }   // seconds
function logChange(c) {
  db.changes.push(Object.assign({ id: uid(), at: nowISO(), date: isoDate() }, c));
}
function entryRequired(e) { return e.sets.filter(s => !s.b); }
function entryComplete(e) { return e.hold || e.notToday || e.replaced || entryRequired(e).every(s => s.st); }
function entryAnyDone(e) { return e.sets.some(s => s.st === 'done'); }
function sessionCounts(s) {
  const c = s.entries.filter(e => !e.hold && !e.replaced && !e.notToday);
  const done = c.filter(entryAnyDone).length;
  const skipped = c.filter(e => !entryAnyDone(e) && e.sets.some(x => x.st === 'skip' || x.st === 'pain')).length;
  return { total: c.length, done, skipped };
}

/* ================= theme ================= */
const mq = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const t = db.settings.theme;
  const eff = t === 'match' ? (mq.matches ? 'light' : 'dark') : t;
  document.documentElement.dataset.theme = eff;
  document.querySelector('meta[name=theme-color]').content = eff === 'light' ? '#f3f5f9' : '#0e1117';
  try { localStorage.setItem('ft-theme', t); } catch (e) {}
}
mq.addEventListener('change', applyTheme);

/* ================= UI state ================= */
const ui = { page: 'today', open: -1, skipMenu: null, wEdit: null, hFilter: 'all', hOpen: null, editDraft: null,
  exGroup: null, exVar: null, exSel: null, showRetired: false };
function go(page) {
  ui.page = page; ui.hOpen = page === 'history' ? ui.hOpen : null;
  render();
  $('#main').scrollTop = 0;
}

/* ================= render root ================= */
function render() {
  const inWk = ui.page === 'workout';
  document.body.classList.toggle('in-workout', inWk);
  document.querySelectorAll('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === ui.page));
  const m = $('#main');
  const fn = { today: renderToday, progress: renderProgress, history: renderHistory, exercises: renderExercises,
    settings: renderSettings, workout: renderWorkout }[ui.page];
  m.innerHTML = fn();
  if (!inWk && (timer.end || timer.ringing)) stopTimer(true);
}

/* ================= Today ================= */
function renderToday() {
  if (db.current) {
    const g = groupById(db.current.groupId);
    return `<div class="page today"><div class="upnext">WORKOUT IN PROGRESS</div>
      <div class="ring" style="--c:${g ? g.color : '#888'}"><div class="gname">${esc(db.current.groupName)}</div>
      <div class="vname">${esc(db.current.variationName)}</div>
      <button class="start" data-act="resume">Carry on</button></div>
      <div class="meta">Started ${new Date(db.current.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div></div>`;
  }
  if (!db.groups.length) {
    return `<div class="page welcome"><h1>Welcome</h1><p class="sub">This app keeps everything on this computer. Start by loading your data file from OneDrive. It holds your exercises and the history from your Excel log.</p>
      <button class="btn primary" data-act="restore">Load your data file</button>
      <div class="card"><b>Already syncing on another computer?</b><p class="muted" style="margin:6px 0 10px">Paste the sync code from that computer (Settings, Sync with Google Sheet, Copy sync code) and everything comes across, photos too.</p>
      <button class="btn" data-act="syncSetup">Connect to sync</button></div>
      <div class="card"><b>No data file?</b><p class="muted" style="margin:6px 0 10px">You can also start with three empty groups and add exercises on the Exercises page.</p>
      <button class="btn" data-act="startEmpty">Start with empty groups</button></div></div>`;
  }
  const g = upNext();
  const v = curVar(g);
  const items = visibleItems(v).filter(it => !it.hold);
  const ld = lastDone(g.id);
  const t = isoDate(), away = awayOn(t);
  if (away) {
    const back = upNext();
    return `<div class="page today"><div class="upnext">AWAY</div>
      <div class="ring away" style="--c:#6e7681"><div class="gname">Away until</div><div class="vname">${fmtDate(away.to)}</div>
      <button class="start" data-act="backEarly">I'm back early</button></div>
      <div class="meta">${esc(doReason(away))}${away.note ? ' · ' + esc(away.note) : ''}${back ? ` · ${esc(back.name)} is up next when you are back` : ''}</div>
      <div class="doline muted"><button data-act="doEdit" data-id="${away.id}">Change</button></div></div>`;
  }
  const off = dayOffOn(t);
  const pills = groupsSorted().filter(x => x.id !== g.id).map(x =>
    `<button class="pill" style="--c:${x.color}" data-act="pickGroup" data-g="${x.id}">${esc(x.short || x.name)} · ${agoText(lastDone(x.id))}</button>`).join('');
  const vBtn = g.variations.length > 1
    ? `<button class="vname switch" data-act="switchVar" data-g="${g.id}" title="Switch variation">${esc(v.name)} ▾</button>`
    : `<div class="vname">${esc(v.name)}</div>`;
  const lb = db.settings.lastBackup;
  const needBackup = db.sessions.length && (!lb || daysBetween(lb.slice(0, 10), isoDate()) >= (db.sync ? 30 : 7));
  return `<div class="page today">
    <div class="upnext">UP NEXT</div>
    <div class="ring" style="--c:${g.color}">
      <div class="gname">${esc(g.name)}</div>${vBtn}
      <button class="start" data-act="start" data-g="${g.id}">Start</button>
    </div>
    <div class="meta">${items.length} exercises · last done ${ld ? fmtDate(ld) : 'never'}</div>
    ${pills ? `<div class="choose">or choose another</div><div class="pills">${pills}</div>` : ''}
    ${off ? `<div class="doline muted">Today: ${esc(doWhatText(off))} (${esc(doReason(off))}${off.note ? ': ' + esc(off.note) : ''}) · <button data-act="doEdit" data-id="${off.id}">Change</button></div>`
      : `<div class="dobtn-wrap"><button class="btn dobtn" data-act="dayOff">⏸ Not training today</button></div>`}
    ${needBackup ? `<div class="backup-hint muted">Last backup: ${lb ? fmtDate(lb.slice(0, 10)) : 'never'}. <button data-act="backup">Back up to OneDrive now</button></div>` : ''}
  </div>`;
}

function startFlow(gid) {
  const g = groupById(gid);
  const v = curVar(g);
  modal(`<h2 style="--gc:${g.color}">${esc(g.name)} <span class="muted" style="font-weight:400">· ${esc(v.name)}</span></h2>
    <div class="muted">How ready do you feel today? One tap starts the workout.</div>
    <div class="ready" style="--gc:${g.color}">${[1, 2, 3, 4, 5].map(n => `<button data-act="ready" data-n="${n}" data-g="${g.id}">${n}</button>`).join('')}</div>
    <div class="ready-lbl"><span>1 flat</span><span>5 great</span></div>
    <label class="check" style="justify-content:center;margin-top:16px"><input type="checkbox" id="easyStart"> Easy day (targets stay the same, shortfalls are not shown as misses)</label>
    <div class="actions"><button class="btn" data-act="startNoReady" data-g="${g.id}">Start without a score</button><button class="btn" data-act="closeModal">Cancel</button></div>`);
}
// 4.3: change readiness after picking it (workout header and History > Edit)
function readyPickModal() {
  const s = W(); if (!s) return;
  const g = groupById(s.groupId) || { color: '#888' };
  modal(`<h2 style="--gc:${g.color}">How ready do you feel?</h2>
    <div class="muted">${s.readiness ? `Now ${s.readiness}. Tap a number to change it.` : 'No score yet. Tap a number to add one.'}</div>
    <div class="ready" style="--gc:${g.color}">${[1, 2, 3, 4, 5].map(n => `<button class="${s.readiness === n ? 'on' : ''}" data-act="readySet" data-n="${n}">${n}</button>`).join('')}</div>
    <div class="ready-lbl"><span>1 flat</span><span>5 great</span></div>
    <div class="actions">${s.readiness ? '<button class="btn" data-act="readySet" data-n="0">No score</button>' : ''}<button class="btn" data-act="closeModal">Cancel</button></div>`);
}
function newSession(g, readiness, easy) {
  const v = curVar(g);
  const entries = visibleItems(v).map(it => {
    const ex = exById(it.exId);
    const sets = it.targets.map(t => ({ t, v: null, r: null, st: null, why: null }));
    if (it.bonus) sets.push({ t: null, b: true, v: null, r: null, st: null, why: null });
    return { exId: ex.id, name: ex.name, hint: ex.hint || '', measure: ex.measure, weight: ex.measure === 'kg' ? it.weight : null,
      springs: ex.measure === 'springs' ? (it.springs || []).slice() : null, sides: ex.sides, optional: !!it.optional,
      hold: !!it.hold, notToday: false, effort: null, sets };
  });
  return { id: uid(), date: isoDate(), groupId: g.id, groupName: g.name, variationId: v.id, variationName: v.name,
    readiness, easy, imported: false, startedAt: Date.now(), finishedAt: null, entries, updated: nowISO(), deleted: false };
}

/* ================= Workout ================= */
function W() { return ui.editDraft || db.current; }
/* 4.6: the plan item (group > variation > item) this session entry came from, if it is still on hold */
function planItem(s, e) {
  const g = groupById(s.groupId), v = g && g.variations.find(x => x.id === s.variationId);
  const it = v && v.items.find(x => x.exId === e.exId);
  return it && it.hold ? { g, v, it } : null;
}
function lastHoldChange(s, e) {
  const cs = db.changes.filter(c => c.exId === e.exId && c.what === 'status' && c.to === 'on hold' && (!c.groupId || c.groupId === s.groupId));
  return cs.length ? cs[cs.length - 1] : null;
}
function setPlanHold(p, hold, name, reason) {
  p.it.hold = hold; p.g.updated = nowISO();
  logChange(Object.assign({ groupId: p.g.id, variationId: p.v.id, exId: p.it.exId, name, what: 'status', from: hold ? 'active' : 'on hold', to: hold ? 'on hold' : 'active' }, reason ? { reason } : {}));
}
function firstOpen(s) { const i = s.entries.findIndex(e => !entryComplete(e)); return i; }
function renderWorkout() {
  const s = W();
  if (!s) { ui.page = 'today'; return renderToday(); }
  const editing = !!ui.editDraft;
  const g = groupById(s.groupId) || { color: '#888', between: false };
  const counted = s.entries.filter(e => !e.hold);
  const nDone = counted.filter(entryComplete).length;
  const pct = counted.length ? Math.round(nDone / counted.length * 100) : 0;
  const timers = editing ? '' : [2, 3].map(m => `<button class="ringbtn" data-act="timer" data-sec="${m * 60}" title="Start a ${m} minute rest timer" aria-label="Start a ${m} minute rest timer"><b>${m}</b><small>min</small></button>`).join('');
  const head = `<div class="wk-head" style="--gc:${g.color}"><div class="inner">
    <div><div class="wk-title">${esc(s.groupName)}</div><div class="wk-var">${editing ? `<span class="wk-editing">Editing ${fmtDate(s.date)} · </span>` : ''}${esc(s.variationName)}</div></div>
    <div><div class="wk-count">${nDone} of ${counted.length} done</div><div class="wk-bar"><i style="width:${pct}%"></i></div></div>
    <button class="chip rdchip" data-act="readyPick" title="Change how ready you feel">Ready <b class="${s.readiness ? '' : 'none'}">${s.readiness || '–'}</b></button>
    <button class="chip ${s.easy ? 'on' : ''}" data-act="toggleEasy">${s.easy ? '✓ ' : ''}Easy day</button>
    <span class="spacer"></span>${timers}
    ${editing ? `<button class="btn" data-act="cancelEdit">Cancel</button><button class="btn green" data-act="saveEdit">Save changes</button>`
      : `<button class="btn green" data-act="finish">Finish</button>`}
  </div></div>`;
  const allPlan = g.between && s.entries.some(e => !entryComplete(e))
    ? `<button class="allplan" data-act="allPlanned">✓ All done as planned <span class="muted" style="font-weight:400">(then change only what was different)</span></button>` : '';
  const list = s.entries.map((e, i) => i === ui.open ? openCard(s, e, i, g) : rowHtml(s, e, i)).join('');
  const done = ui.open === -1 && s.entries.every(entryComplete)
    ? `<div class="alldone">All exercises recorded. ${editing ? 'Save your changes' : 'Press Finish'} when you are ready.</div>` : '';
  return `<div class="page" style="--gc:${g.color}">${head}${allPlan}<div class="ex-list">${list}</div>${done}
    ${editing ? '' : `<div class="wk-bottom"><button class="btn danger" data-act="cancelWorkout">Cancel workout</button></div>`}</div>`;
}
function rowHtml(s, e, i) {
  let dot = '<span class="dot"></span>', tags = '', sm;
  if (e.hold) { tags = '<span class="tag">on hold</span>'; sm = loadText(e); }
  else if (e.replaced) { dot = '<span class="dot skip">–</span>'; tags = '<span class="tag">did Pilates instead</span>'; sm = ''; }
  else if (e.notToday) { dot = '<span class="dot skip">–</span>'; tags = '<span class="tag">not today</span>'; sm = ''; }
  else if (entryComplete(e)) {
    dot = entryAnyDone(e) ? '<span class="dot ok">✓</span>' : '<span class="dot skip">–</span>';
    sm = [loadText(e), e.sets.filter(x => x.st || !x.b).map(x => setText(x, e.sides, isTime(e))).join(' / ')].filter(Boolean).join(' · ');
  } else {
    const req = entryRequired(e), nRec = req.filter(x => x.st).length;
    if (nRec) dot = `<span class="dot part" style="--p:${Math.round(nRec / req.length * 100)}%" title="${nRec} of ${req.length} sets recorded"></span>`;
    const t = e.sets.filter(x => !x.b).map(x => isTime(e) && x.t != null ? durText(x.t) : x.t ?? '').join(isTime(e) ? ' / ' : ' ');
    sm = [loadText(e), t + (e.sets.some(x => x.b) ? ' + bonus' : '')].filter(Boolean).join(' · ');
    if (e.optional) tags = '<span class="tag">optional</span>';
  }
  if (e.tried && !e.madeActive) tags += entryComplete(e) ? '<span class="tag try">tried today · still on hold</span>' : '<span class="tag try">trying today</span>';
  if (e.note && !s.imported) tags += '<span class="tag note" title="Has a note">✎ note</span>';
  return `<button class="ex-row ${e.hold ? 'hold' : ''}" data-act="openEx" data-i="${i}" ${e.hold ? 'title="On hold. Open to see it, or to try it today."' : ''}>${dot}<span class="nm">${esc(e.name)}${tags}</span><span class="sm">${esc(sm)}</span></button>`;
}
function openCard(s, e, i, g) {
  const editing = !!ui.editDraft;
  let load = '';
  if (e.measure === 'kg') load = `<button class="wpill" data-act="wEdit" data-i="${i}">${esc(e.weightText || (e.weight != null ? fmtNum(e.weight) + ' kg' : 'set kg'))} ▾</button>`;
  else if (e.measure === 'springs') load = springsHtml(e.springs || [], `data-act="spring" data-i="${i}"`, false, springKg(e.springs, (exById(e.exId) || {}).springType));
  else load = '<span class="muted" style="font-size:13.5px">' + (isTime(e) ? 'time held' : 'body weight') + '</span>';
  const lt = lastTime(e.exId, s.id);
  let lastLine = '';
  if (lt) {
    const vals = lt.entry.sets.filter(x => x.st).map(x => setText(x, lt.entry.sides, isTime(lt.entry))).join(' / ');
    const ld = loadText(lt.entry);
    lastLine = `Last time (${shortDate(lt.date)}): ${esc(vals)}${ld ? ' · ' + esc(ld) : ''}`;
  }
  let wpop = '';
  if (ui.wEdit === i) {
    wpop = `<div class="pop"><span class="muted">Weight</span>
      <button class="btn small" data-act="wStep" data-d="-2.5">−</button>
      <input id="wInput" type="number" step="0.5" min="0" value="${e.weight ?? ''}" style="width:80px;text-align:center" class="btn"> kg
      <button class="btn small" data-act="wStep" data-d="2.5">+</button>
      <span class="spacer"></span>
      <button class="btn small" data-act="wSave" data-i="${i}" data-keep="0">Today only</button>
      ${editing ? '' : `<button class="btn small primary" data-act="wSave" data-i="${i}" data-keep="1">From now on</button>`}
      <button class="btn small" data-act="wCancel">Cancel</button></div>`;
  }
  const sets = e.sets.map((st, k) => setCard(s, e, i, st, k, lt)).join('');
  const pn = prevNote(e.exId, s.id);
  const prevNoteHtml = pn ? `<div class="prevnote">✎ Note from ${shortDate(pn.date)}: ${esc(pn.note)}</div>` : '';
  const lastReq = entryRequired(e).slice(-1)[0];
  let noteHtml;
  if (ui.noteEdit === i) noteHtml = `<span class="noteedit"><span class="ni">✎</span><input type="text" id="noteIn" maxlength="300" value="${esc(e.note || '')}" placeholder="A short note, e.g. lower back not happy on set 1">
      <button class="btn small primary" data-act="noteSave" data-i="${i}">Save</button><button class="btn small" data-act="noteCancel">Cancel</button></span>`;
  else if (e.note && !s.imported) noteHtml = `<button class="notebtn has" data-act="noteEdit" data-i="${i}" title="Change the note">✎ ${esc(e.note)}</button>`;
  else noteHtml = `<button class="notebtn" data-act="noteEdit" data-i="${i}">✎ Add a note</button>`;
  const extraLine = `<div class="addline">${lastReq ? `<button class="addset" data-act="addSet" data-i="${i}">+ Add another set${lastReq.t != null ? ` (target ${isTime(e) ? durText(lastReq.t) : lastReq.t})` : ''}</button>` : ''}${noteHtml}</div>`;
  let foot = '';
  if (entryRequired(e).every(x => x.st)) {
    const eff = !g.between ? `<span class="muted">How did it feel?</span><span class="effort row">${EFFORTS.map(([k, l]) =>
      `<button class="${e.effort === k ? 'on' : ''}" data-act="effort" data-i="${i}" data-k="${k}">${l}</button>`).join('')}</span>` : '';
    foot = `<div class="ex-foot">${eff}<span class="spacer"></span><button class="btn primary" data-act="next" data-i="${i}">Next exercise ›</button></div>`;
  }
  if (e.hold) {   // 4.6: look only, with the amber ON HOLD banner; sets greyed until Try today
    const hc = lastHoldChange(s, e);
    const since = hc ? `Since ${shortDate(hc.date)}${hc.reason ? ' · why: ' + esc(hc.reason) : ''}. ` : '';
    const ro = e.measure === 'springs' ? springsHtml(e.springs || [], '', true, springKg(e.springs, (exById(e.exId) || {}).springType))
      : `<span class="muted" style="font-size:13.5px">${esc(loadText(e) || (isTime(e) ? 'time held' : 'body weight'))}</span>`;
    return `<div class="ex-open onhold" data-card="${i}">
    <div class="top"><div style="flex:1"><div class="name">${esc(e.name)}${photoTag(exById(e.exId))}</div>
      ${e.hint ? `<div class="hint">${esc(e.hint)}</div>` : ''}
      ${lastLine ? `<div class="last">${lastLine}</div>` : '<div class="last">No earlier record yet</div>'}${prevNoteHtml}</div>
      <div class="row">${ro}<button class="btn small" data-act="fold" title="Close">✕</button></div></div>
    <div class="holdban"><span class="ic">⏸</span><div class="t"><b>ON HOLD</b><span>${since}Not part of your plan right now.</span></div>
      <button class="btn trybig" data-act="tryHold" data-i="${i}">▶ Try today</button></div>
    <div class="sets" inert>${sets}</div></div>`;
  }
  return `<div class="ex-open" data-card="${i}">
    <div class="top"><div style="flex:1"><div class="name">${esc(e.name)}${e.tried ? (e.madeActive ? '<span class="tag try act">active again</span>' : '<span class="tag try">on hold · trying today</span>') : ''}${photoTag(exById(e.exId))}</div>
      ${e.hint ? `<div class="hint">${esc(e.hint)}</div>` : ''}
      ${lastLine ? `<div class="last">${lastLine}</div>` : '<div class="last">No earlier record yet</div>'}${prevNoteHtml}</div>
      <div class="row">${e.tried && !e.madeActive && !editing && planItem(s, e) ? `<button class="btn small mkact" data-act="makeActive" data-i="${i}" title="Back in your plan from the next workout">✓ Make active again</button>` : ''}${e.tried && !e.madeActive && !e.sets.some(x => x.st) ? `<button class="btn small" data-act="backHold" data-i="${i}">Back on hold</button>` : ''}${e.optional ? `<button class="btn small" data-act="notToday" data-i="${i}">Not today</button>` : ''}${load}
      <button class="btn small" data-act="fold" title="Close">✕</button></div></div>
    ${wpop}<div class="sets">${sets}</div>${extraLine}${foot}</div>`;
}
function springsHtml(on, attrs, ro, kg) {
  return `<span class="springs ${ro ? 'ro' : ''}"><span class="lbl">springs</span>${[1, 2, 3, 4].map(n =>
    `<button class="spring ${n === 1 || n === 4 ? 'c-b' : 'c-y'} ${on.includes(n) ? 'on' : ''}" ${ro ? 'tabindex="-1"' : `${attrs} data-n="${n}"`}>${n}</button>`).join('')}${kg ? `<span class="sprkg">= ${fmtNum(kg)} kg</span>` : ''}</span>`;
}
function setCard(s, e, i, st, k, lt) {
  const n = entryRequired(e).length;
  const title = st.b ? 'Bonus set' : `Set ${k + 1}${st.t != null ? ' · target ' + (isTime(e) ? durText(st.t) : st.t) : ''}${st.x ? '<span class="xtag">extra</span>' : ''}`;
  let lastSet = '';
  if (lt) {
    const prevSets = lt.entry.sets.filter(x => !!x.b === !!st.b);
    const idx = st.b ? 0 : e.sets.filter(x => !x.b).indexOf(st);
    const ps = prevSets[idx];
    if (ps && ps.st) lastSet = `<div class="lastset">last time <b>${ps.st === 'done' ? esc(setText(ps, lt.entry.sides, isTime(lt.entry))) : ps.st === 'skip' ? 'skipped' : 'pain'}</b></div>`;
  }
  const eachSide = e.sides !== 'lr' && exPerSide(exById(e.exId)) ? '<span class="eachside">each side</span>' : '';
  const xBtn = st.x ? `<button class="xrm" data-act="removeSet" data-i="${i}" data-k="${k}" title="Remove this extra set">✕</button>` : '';
  const sm = ui.skipMenu;
  let body;
  if (st.st === 'skip' || st.st === 'pain') {
    const why = (REASONS.find(r => r[0] === st.why) || [0, ''])[1];
    body = `<div class="skipped ${st.st}">${st.st === 'skip' ? 'Skipped' : 'Pain'}${why ? ' · ' + why : ''}</div>
      <button class="skiplink" data-act="unskip" data-i="${i}" data-k="${k}">undo</button>`;
  } else if (sm && sm.i === i && sm.k === k) {
    body = !sm.kind
      ? `<div class="muted" style="font-size:13px">What happened?</div><div class="why">
          <button data-act="skipKind" data-kind="skip">Skipped</button><button data-act="skipKind" data-kind="pain">Pain</button>
          <button data-act="skipCancel">Back</button></div>`
      : `<div class="muted" style="font-size:13px">Why?</div><div class="why">${REASONS.map(([r, l]) =>
          `<button data-act="skipWhy" data-why="${r}">${l}</button>`).join('')}</div>`;
  } else {
    const box = (side, val) => {
      const cls = st.st === 'done' || val != null ? valClass(val, st.t, s.easy, isTime(e)) : '';
      const tm = isTime(e), step = tm ? 5 : 1, show = tm ? durIn(val) : val ?? '', ph = tm ? durIn(st.t) : st.t ?? '';
      return `<div class="box ${tm ? 'tm' : ''}">${e.sides === 'lr' ? `<span class="lr">${side === 'v' ? 'L' : 'R'}</span>` : ''}
        ${tm ? '<span class="tw">' : ''}<input class="${cls}" ${tm ? '' : 'inputmode="numeric" '}data-in="${i}:${k}:${side}" value="${show}" placeholder="${ph}" aria-label="Set ${k + 1} ${side}${tm ? ' time held' : ''}">${tm ? `<span class="unit">${durUnit(show || ph)}</span></span>` : ''}
        <span class="pm"><button data-act="pm" data-i="${i}" data-k="${k}" data-side="${side}" data-d="${-step}">${tm ? '−5' : '−'}</button><button data-act="pm" data-i="${i}" data-k="${k}" data-side="${side}" data-d="${step}">${tm ? '+5' : '+'}</button></span>${eachSide}</div>`;
    };
    body = `<div class="boxes">${box('v', st.v)}${e.sides === 'lr' ? box('r', st.r) : ''}</div>
      <button class="done-btn ${st.st === 'done' ? 'on' : ''}" data-act="setDone" data-i="${i}" data-k="${k}">${st.st === 'done' ? '✓ Done' : st.b ? 'Tick if done' : 'Tick when done'}</button>
      ${st.b ? '' : `<button class="skiplink" data-act="skipMenu" data-i="${i}" data-k="${k}">··· skip / pain</button>`}`;
  }
  return `<div class="set ${st.b ? 'bonus' : ''} ${st.x ? 'extra' : ''}">${xBtn}<div class="st">${title}</div>${lastSet}${body}</div>`;
}

function moveNext(s, from) {
  ui.skipMenu = null; ui.wEdit = null; ui.noteEdit = null;
  const n = s.entries.length;
  for (let d = 1; d <= n; d++) {
    const j = (from + d) % n;
    if (!entryComplete(s.entries[j])) { ui.open = j; return; }
  }
  ui.open = -1;
}
function touch(s) { s.updated = nowISO(); if (!ui.editDraft) save(); }
function afterSetChange(s, i) {
  const e = s.entries[i];
  if (entryRequired(e).every(x => x.st)) {
    const g = groupById(s.groupId);
    if (g && g.between) { moveNext(s, i); }
  }
}

/* ================= Timer + soft beep ================= */
const timer = { end: 0, total: 0, id: null, raf: 0, wind: 0, ringing: false, beepId: null, closing: 0 };
let actx = null;
function audio() { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); return actx; }
function softBeep() {
  const vol = db.settings.volume ?? 0.6;
  if (!vol) return;
  const a = audio();
  [0, 0.42].forEach((off, n) => {
    const o = a.createOscillator(), gn = a.createGain();
    o.type = 'sine'; o.frequency.value = n ? 880 : 740;
    const t0 = a.currentTime + off;
    gn.gain.setValueAtTime(0.0001, t0);
    gn.gain.exponentialRampToValueAtTime(0.32 * vol, t0 + 0.04);
    gn.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.34);
    o.connect(gn).connect(a.destination); o.start(t0); o.stop(t0 + 0.36);
  });
}
/* Version 4: big red ring in a side panel. Opens with fade + grow, then the ring winds up; closes in reverse. */
const RING_R = 172, RING_C = 2 * Math.PI * RING_R;
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : (x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const OPEN_MS = 650, WIND_DELAY = 550, WIND_MS = 650;
function mmss(sec) { return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; }
function timerPanelHtml() {
  return `<div class="tp-lbl">REST · ${Math.round(timer.total / 60)} MIN</div>
    <div class="tp-ring"><svg viewBox="0 0 370 370" aria-hidden="true">
      <circle cx="185" cy="185" r="${RING_R}" class="tp-track"/>
      <circle cx="185" cy="185" r="${RING_R}" class="tp-arc" id="tpArc" stroke-dasharray="${RING_C}" stroke-dashoffset="${RING_C}" transform="rotate(-90 185 185)"/></svg>
      <div class="tp-num" id="tpNum">${mmss(Math.round(timer.total))}</div></div>
    <button class="tp-stop" data-act="stopTimer">■ Stop</button>`;
}
function startTimer(sec) {
  audio();
  stopRinging();
  const p = $('#tpanel');
  timer.total = sec; timer.end = Date.now() + sec * 1000; timer.wind = Date.now(); timer.closing = 0;
  const wasOpen = document.body.classList.contains('timer-on') && !p.hidden;
  p.innerHTML = timerPanelHtml();
  if (!wasOpen) {
    p.hidden = false; p.classList.remove('open');
    void p.offsetWidth;            // let the browser see the closed state first, so the opening animates
    p.classList.add('open'); document.body.classList.add('timer-on');
  } else timer.wind = Date.now() - WIND_DELAY;   // already open: just wind the ring up again
  clearInterval(timer.id); timer.id = setInterval(tickTimer, 250);
  cancelAnimationFrame(timer.raf); timer.raf = requestAnimationFrame(drawTimer);
  tickTimer();
}
function drawTimer() {
  const arc = $('#tpArc'), num = $('#tpNum');
  if (!arc) return;
  const now = Date.now();
  let frac;
  if (timer.closing) frac = timer.closeFrom * (1 - ease((now - timer.closing) / 400));
  else {
    frac = timer.end ? Math.max(0, (timer.end - now) / (timer.total * 1000)) : 0;
    if (!reduceMotion()) frac *= ease((now - timer.wind - WIND_DELAY) / WIND_MS);
    if (num && timer.end) num.textContent = mmss(Math.max(0, Math.ceil((timer.end - now) / 1000)));
  }
  arc.setAttribute('stroke-dashoffset', RING_C * (1 - frac));
  if (timer.end || timer.closing) timer.raf = requestAnimationFrame(drawTimer);
}
function closePanel(instant) {
  const p = $('#tpanel');
  cancelAnimationFrame(timer.raf);
  if (instant || reduceMotion() || p.hidden) {
    p.classList.remove('open'); document.body.classList.remove('timer-on'); p.hidden = true; p.innerHTML = ''; timer.closing = 0; return;
  }
  const arc = $('#tpArc');
  timer.closeFrom = arc ? 1 - Number(arc.getAttribute('stroke-dashoffset')) / RING_C : 0;
  timer.closing = Date.now(); timer.raf = requestAnimationFrame(drawTimer);
  setTimeout(() => {
    if (!timer.closing) return;
    p.classList.remove('open'); document.body.classList.remove('timer-on');
    setTimeout(() => { if (!p.classList.contains('open')) { p.hidden = true; p.innerHTML = ''; timer.closing = 0; } }, OPEN_MS);
  }, 350);
}
function stopTimer(instant) {
  clearInterval(timer.id); timer.id = null; timer.end = 0;
  stopRinging();
  closePanel(instant);
}
function stopRinging() {
  clearInterval(timer.beepId); timer.beepId = null; timer.ringing = false;
  const d = $('#tdone'); if (d) { d.hidden = true; d.innerHTML = ''; }
}
function tickTimer() {
  if (!timer.end) return;
  const left = Math.max(0, Math.ceil((timer.end - Date.now()) / 1000));
  if (left > 0) return;
  clearInterval(timer.id); timer.id = null; timer.end = 0;
  const num = $('#tpNum'); if (num) num.textContent = '0:00';
  timer.ringing = true;
  const d = $('#tdone');
  d.innerHTML = `<div class="td-ring">0:00</div><div class="td-title">Rest over</div>
    <div class="td-sub">🔔 Beeping until you press Reset</div>
    <button class="td-reset" data-act="resetTimer">RESET</button>`;
  d.hidden = false;
  softBeep();
  clearInterval(timer.beepId); timer.beepId = setInterval(softBeep, 2000);
  setTimeout(() => { const b = $('.td-reset'); if (b) b.focus(); }, 50);
}

/* ================= Finish + suggestions ================= */
function suggestionsFor(s) {
  const g = groupById(s.groupId);
  if (!g || g.between) return [];
  const prev = liveSessions().filter(x => x.id !== s.id && x.groupId === s.groupId).sort(sessionSort).reverse();
  const out = [];
  for (const e of s.entries) {
    if (e.effort === 'hard') continue;
    if (e.effort !== 'easy') continue;
    const p = prev.find(x => x.entries.some(y => y.exId === e.exId && y.effort));
    const pe = p && p.entries.find(y => y.exId === e.exId);
    if (pe && pe.effort === 'easy') out.push(e);
  }
  return out;
}
function finishWorkout() {
  const s = db.current;
  s.finishedAt = Date.now(); s.updated = nowISO();
  db.sessions.push(s);
  db.current = null;
  stopTimer(true);
  const g = groupById(s.groupId);
  if (g && g.variations.some(v => v.id === s.variationId)) g.lastVariation = s.variationId;
  save();
  const sugg = suggestionsFor(s);
  const c = sessionCounts(s);
  const v = g && g.variations.find(x => x.id === s.variationId);
  const sh = sugg.map(e => {
    const it = v && v.items.find(x => x.exId === e.exId);
    if (!it) return '';
    const kg = e.measure === 'kg' && it.weight != null;
    return `<div class="sugg"><b>${esc(e.name)}</b> felt easy twice in a row.<div class="row" style="margin-top:8px">
      <button class="btn small" data-act="applySugg" data-ex="${e.exId}" data-v="${v.id}" data-g="${g.id}" data-kind="r1">Set 1 target ${isTime(e) ? `+5 s (${durText(it.targets[0] + 5)})` : `+1 (${it.targets[0] + 1})`}</button>
      <button class="btn small" data-act="applySugg" data-ex="${e.exId}" data-v="${v.id}" data-g="${g.id}" data-kind="r2">${isTime(e) ? `+10 s (${durText(it.targets[0] + 10)})` : `+2 (${it.targets[0] + 2})`}</button>
      ${kg ? `<button class="btn small" data-act="applySugg" data-ex="${e.exId}" data-v="${v.id}" data-g="${g.id}" data-kind="w">Next weight (${fmtNum(it.weight + 2.5)} kg)</button>` : ''}
      </div></div>`;
  }).join('');
  ui.page = 'today'; ui.open = -1;
  render();
  const reps = sessionReps(s);
  const prevS = liveSessions().filter(x => x.id !== s.id && x.groupId === s.groupId).sort(sessionSort).pop();
  const held = sessionHeld(s), prevHeld = prevS ? sessionHeld(prevS) : 0;
  const totalBox = `<div class="sess-total" style="--gc:${g ? g.color : '#a371f7'}"><div class="lbl">TOTAL REPS THIS SESSION</div><div class="num">${reps}</div>
    ${prevS ? `<div class="muted prev">last ${esc(prevS.groupName)} (${shortDate(prevS.date)}): ${sessionReps(prevS)}</div>` : ''}${held ? `<div class="heldline">⏱ plus <b>${durText(held)}</b> held${prevHeld ? ` <span class="muted">(last time ${durText(prevHeld)})</span>` : ''}</div>` : ''}</div>`;
  modal(`<h2>Well done</h2><p>${esc(s.groupName)} saved: ${c.done} of ${c.total} done${c.skipped ? `, ${c.skipped} skipped` : ''}.</p>${totalBox}
    ${sh ? `<h3 style="margin:14px 0 4px">Suggestions</h3><p class="muted" style="margin:0">Nothing changes unless you click.</p>${sh}` : ''}
    <div class="snote"><label for="sessNote">Note for this session <span class="muted">(optional, e.g. slept badly, back stiff)</span></label>
      <textarea id="sessNote" rows="2" placeholder="Leave blank if nothing to add"></textarea></div>
    <div class="actions"><button class="btn primary" data-act="closeModal">Done</button></div>`);
  const ta = $('#sessNote');
  if (ta) ta.addEventListener('input', () => {
    s.note = ta.value.trim() || undefined; s.updated = nowISO();
    clearTimeout(ta._t); ta._t = setTimeout(save, 400);
  });
}

/* ================= Fold headings (v2.1) ================= */
function folded(scope, key, def) { const f = (db.settings.fold || {})[scope] || {}; return key in f ? f[key] : !!def; }
function hd(scope, key, color, title, count, def) {
  const shut = folded(scope, key, def);
  return `<button class="hd" style="--c:${color}" data-act="hdFold" data-scope="${scope}" data-key="${esc(key)}" data-def="${def ? 1 : 0}"><span class="chev">${shut ? '▸' : '▾'}</span><span class="t">${esc(title)}</span><span class="cnt">${count}</span></button>`;
}
function foldTools(scope) { return `<div class="foldtools"><button class="btn small" data-act="foldAll" data-scope="${scope}" data-v="0">Expand all</button><button class="btn small" data-act="foldAll" data-scope="${scope}" data-v="1">Collapse all</button></div>`; }

/* ================= Progress (version 2) ================= */
const DAY = 86400000;
function exPerSide(ex) { return !!(ex && ex.perSide); }
/* reps in one entry: L and R both count; a one-number "per side" exercise counts twice;
   old Excel entries of an L and R exercise have one number = each arm, so they count twice too */
function entryReps(e, ex) { return isTime(e) ? { n: 0, L: 0, R: 0 } : entrySum(e, ex); }
function entryHeld(e, ex) { return isTime(e) ? entrySum(e, ex).n : 0; }
function entrySum(e, ex) {
  let n = 0, L = 0, R = 0;
  for (const s of e.sets) {
    if (s.st !== 'done' || s.v == null) continue;
    if (ex && ex.sides === 'lr') { const r = s.r ?? s.v; n += s.v + r; L += s.v; R += r; }
    else n += s.v * (exPerSide(ex) ? 2 : 1);
  }
  return { n, L, R };
}
/* Pilates springs in kg (measured at full stretch). Springs 1 and 4 are blue, 2 and 3 yellow.
   The table lives in the change log (which syncs); the newest entry wins, so re-measuring recalculates history. */
const SPR_TYPES = [['legs', 'Legs'], ['arms', 'Arms'], ['split', 'Leg split']];
const SPR_DEFAULT = { date: '2026-12-08', legs: [10, 14], arms: [8, 10], split: [6, 8] };   // [blue, yellow] kg
function springTable() {
  let best = null;
  for (const c of db.changes) if (c.what === 'spring measurements' && c.table && (!best || (c.at || c.date) > (best.at || best.date))) best = c;
  return best ? best.table : SPR_DEFAULT;
}
function springKg(springs, type) {
  const t = springTable()[type];
  if (!t || !springs || !springs.length) return null;
  return springs.reduce((n, k) => n + (k === 1 || k === 4 ? t[0] : t[1]), 0);
}
function guessSprType(ex) {
  if (ex.measure !== 'springs' || ex.springType) return;
  const n = ex.name.toLowerCase();
  ex.springType = /split/.test(n) ? 'split' : /heel|toe|calf|leg/.test(n) ? 'legs' : /arm/.test(n) ? 'arms' : undefined;
  if (!ex.springType) delete ex.springType;
}
function entryWork(e, ex) {
  if (isTime(e)) { const h = entrySum(e, ex); return { work: h.n, L: h.L, R: h.R, reps: 0 }; }   // seconds held
  const r = entryReps(e, ex);
  const k = e.measure === 'kg' && e.weight ? e.weight : e.measure === 'springs' ? springKg(e.springs, ex && ex.springType) || 1 : 1;
  return { work: r.n * k, L: r.L * k, R: r.R * k, reps: r.n };
}
function seriesFor(exId) {
  const ex = exById(exId);
  const out = [];
  for (const s of liveSessions().sort(sessionSort)) {
    const e = s.entries.find(x => x.exId === exId && !x.replaced && !x.notToday && !x.hold);
    if (!e || !e.sets.some(x => x.st === 'done')) continue;
    if (ex && isTime(e) !== isTime(ex)) continue;   // switched between reps and time: never mix the two on one graph
    const w = entryWork(e, ex);
    if (!w.work) continue;
    const lr = ex && ex.sides === 'lr' && e.sets.some(x => x.st === 'done' && x.r != null);
    out.push({ date: s.date, t: parseISO(s.date).getTime(), sid: s.id, groupId: s.groupId, easy: s.easy, e, lr, ...w });
  }
  return out;
}
function verdict(ser, maintain, planWork) {
  const now = parseISO(isoDate()).getTime();
  const hard = ser.filter(p => !p.easy); // easy days never count against you
  const a = hard.filter(p => p.t > now - 28 * DAY), b = hard.filter(p => p.t <= now - 28 * DAY && p.t > now - 56 * DAY);
  if (!ser.length) return { k: 'none', txt: 'no data yet' };
  const n = { nA: a.length, nB: b.length };
  if (!a.length) return Object.assign({ k: 'none', txt: 'not done lately' }, n);
  if (!b.length) return Object.assign(hard.some(p => p.t <= now - 56 * DAY) ? { k: 'new', txt: 'back again' } : { k: 'new', txt: 'new' }, n);
  const avg = l => { const v = l.map(p => p.work).sort((x, y) => x - y), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; }; // middle value, so one bad day does not swing it
  const ch = (avg(a) - avg(b)) / avg(b);
  // Core-Abs: holding = not more than 5% below last month, or still at today's targets
  if (maintain) return Object.assign(ch >= -0.05 || (planWork && avg(a) >= planWork * 0.97) ? { k: 'hold', txt: '✓ holding', ch } : { k: 'down', txt: '↘ slipping', ch }, n);
  if (ch > 0.05) return Object.assign({ k: 'up', txt: '↗ up', ch }, n);
  if (ch < -0.15) return Object.assign({ k: 'down', txt: '↘ down', ch }, n);
  if (ch < -0.05) return Object.assign({ k: 'down', txt: '↘ down a little', ch }, n);
  return Object.assign({ k: 'steady', txt: '→ steady', ch }, n);
}
function progressList() {
  const seen = new Set(), sections = [];
  for (const g of groupsSorted().sort((a, b) => (a.between ? 1 : 0) - (b.between ? 1 : 0))) {
    const v = curVar(g);
    const items = visibleItems(v).filter(it => !it.hold && !seen.has(it.exId));
    items.forEach(it => seen.add(it.exId));
    if (items.length) sections.push({ g, items: items.map(it => ({ ex: exById(it.exId), it })) });
  }
  const withData = new Set(liveSessions().flatMap(s => s.entries.map(e => e.exId)));
  const rest = db.exercises.filter(e => !seen.has(e.id) && withData.has(e.id)).sort((a, b) => a.name.localeCompare(b.name));
  return { sections, rest };
}
function niceMax(m) { if (m <= 0) return 10; const p = Math.pow(10, Math.floor(Math.log10(m))); for (const k of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (k * p >= m) return k * p; return 10 * p; }
function markersFor(ser, exId) {
  const out = [];
  for (let i = 1; i < ser.length; i++) {
    const a = ser[i - 1].e, b = ser[i].e;
    if (a.measure === 'kg' && b.measure === 'kg' && a.weight != null && b.weight != null && a.weight !== b.weight)
      out.push({ t: ser[i].t, date: ser[i].date, txt: `${fmtNum(a.weight)} kg to ${fmtNum(b.weight)} kg` });
    if (a.measure === 'springs' && b.measure === 'springs' && (a.springs || []).join() !== (b.springs || []).join())
      out.push({ t: ser[i].t, date: ser[i].date, txt: `springs ${(a.springs || []).join(' ')} to ${(b.springs || []).join(' ')}` });
  }
  for (const c of db.changes) if (c.exId === exId && c.what === 'targets') out.push({ t: parseISO(c.date).getTime(), date: c.date, txt: `targets ${c.from} to ${c.to}`, tg: true });
  return out;
}
function chartSvg(ser, ex, showLR) {
  const W = 900, H = 330, L = 50, R = 16, T = 34, B = 34;
  if (!ser.length) return `<div class="muted" style="padding:60px;text-align:center">No sessions with this exercise yet.</div>`;
  const t0 = Math.min(...ser.map(p => p.t)), t1 = Math.max(parseISO(isoDate()).getTime(), ...ser.map(p => p.t));
  const span = Math.max(t1 - t0, 14 * DAY);
  const time = isTime(ex), num = v => time ? durText(v) : fmtNum(Math.round(v));
  const top = Math.max(...ser.map(p => showLR && p.lr ? Math.max(p.work, p.L, p.R) : p.work)) * 1.08;
  const maxV = time ? [25, 50, 75, 100, 150, 300, 450, 600, 900, 1500, 3000].find(k => k >= top) || niceMax(top) : niceMax(top);
  const x = t => L + (t - t0) / span * (W - L - R), y = v => T + (1 - v / maxV) * (H - T - B);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img">`;
  for (let i = 0; i <= 5; i++) { const v = maxV * i / 5, yy = y(v); s += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" class="grid"/><text x="${L - 8}" y="${yy + 4}" class="ax" text-anchor="end">${time ? mmss(Math.round(v)) : num(v)}</text>`; }
  const d0 = new Date(t0); let m = new Date(d0.getFullYear(), d0.getMonth() + 1, 1);
  if (d0.getDate() === 1) m = new Date(d0.getFullYear(), d0.getMonth(), 1);
  while (m.getTime() <= t1) { const xx = x(m.getTime()); s += `<text x="${xx}" y="${H - 10}" class="ax" text-anchor="middle">${MON[m.getMonth()]}</text>`; m = new Date(m.getFullYear(), m.getMonth() + 1, 1); }
  /* markers */
  const mk = markersFor(ser, ex.id).filter(k => k.t >= t0 && k.t <= t1);
  mk.forEach((k, i) => {
    const xx = x(k.t);
    s += `<line x1="${xx}" x2="${xx}" y1="${T - 6}" y2="${H - B}" class="mk ${k.tg ? 'tg' : ''}"><title>${esc(fmtDate(k.date))}: ${esc(k.txt)}</title></line>`;
    const ly = T - 22 + (i % 2) * 0;
    const anchor = xx > W - 140 ? 'end' : xx < L + 100 ? 'start' : 'middle';
    s += `<text x="${xx + (anchor === 'end' ? -4 : anchor === 'start' ? 4 : 0)}" y="${ly + (i % 2 ? 14 : 0)}" class="mkt ${k.tg ? 'tg' : ''}" text-anchor="${anchor}">${esc(k.txt)}</text>`;
  });
  /* trend per group: average of the last 5 sessions of that group */
  const gids = [...new Set(ser.map(p => p.groupId))];
  for (const gid of gids) {
    const pts = ser.filter(p => p.groupId === gid);
    if (pts.length < 3) continue;
    const col = (groupById(gid) || {}).color || '#888';
    const path = pts.map((p, i) => { const w = pts.slice(Math.max(0, i - 4), i + 1); const a = w.reduce((q, z) => q + z.work, 0) / w.length; return `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(a).toFixed(1)}`; }).join('');
    s += `<path d="${path}" fill="none" stroke="${col}" stroke-width="3" stroke-linejoin="round" opacity=".9"/>`;
  }
  if (showLR) {
    const lr = ser.filter(p => p.lr);
    for (const [k, dash] of [['L', ''], ['R', '5 4']]) {
      if (lr.length > 1) s += `<path d="${lr.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p[k]).toFixed(1)}`).join('')}" fill="none" class="lrline" stroke-dasharray="${dash}"/>`;
      for (const p of lr) s += `<circle cx="${x(p.t).toFixed(1)}" cy="${y(p[k]).toFixed(1)}" r="3.5" class="lrdot ${k}"><title>${esc(fmtDate(p.date))} ${k === 'L' ? 'left' : 'right'}: ${num(p[k])}</title></circle>`;
      const lp = lr[lr.length - 1];
      if (lp) s += `<text x="${x(lp.t) + (x(lp.t) > W - 40 ? -14 : 7)}" y="${y(lp[k]) + (k === 'L' ? -7 : 15)}" class="ax lrlab">${k}</text>`;
    }
  }
  for (const p of ser) {
    const col = (groupById(p.groupId) || {}).color || '#888';
    const tip = `${fmtDate(p.date, true)} · ${p.e.name}\n${loadText(p.e)}\nSets: ${p.e.sets.filter(z => z.st).map(z => setText(z, p.e.sides, isTime(p.e))).join(' / ')}\nTotal: ${num(p.work)}${p.easy ? ' · Easy day' : ''}`;
    s += `<circle cx="${x(p.t).toFixed(1)}" cy="${y(p.work).toFixed(1)}" r="5.5" ${p.easy ? `fill="none" stroke="${col}" stroke-width="2" opacity=".65"` : `fill="${col}"`} class="pt" data-act="pOpenSession" data-id="${p.sid}"><title>${esc(tip)}</title></circle>`;
  }
  return s + '</svg>';
}
function calendarSvg() {
  const ss = liveSessions();
  if (!ss.length) return '<div class="muted">No sessions yet.</div>';
  const byDay = {};
  for (const s of ss.sort(sessionSort)) (byDay[s.date] = byDay[s.date] || []).push(s);
  const today = parseISO(isoDate());
  const first = parseISO(ss.map(s => s.date).sort()[0]);
  const monday = d => { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  let start = monday(first);
  const maxWeeks = 40;
  const weeksAll = Math.round((monday(today) - start) / (7 * DAY)) + 1;
  if (weeksAll > maxWeeks) { start = new Date(monday(today)); start.setDate(start.getDate() - (maxWeeks - 1) * 7); }
  const weeks = Math.min(weeksAll, maxWeeks);
  const c = 15, gap = 3, L = 22, T = 4;
  const W = L + weeks * (c + gap) + 14, H = T + 7 * (c + gap) + 18;
  let s = `<svg viewBox="0 0 ${W} ${H}" class="cal" style="max-width:${W * 1.25}px">`;
  ['M', '', 'W', '', 'F', '', 'S'].forEach((l, i) => { if (l) s += `<text x="0" y="${T + i * (c + gap) + 11}" class="ax">${l}</text>`; });
  let lastM = -1;
  for (let w = 0; w < weeks; w++) {
    for (let d = 0; d < 7; d++) {
      const day = new Date(start); day.setDate(day.getDate() + w * 7 + d);
      if (day > today) continue;
      const iso = isoDate(day), list = byDay[iso] || [];
      const xx = L + w * (c + gap), yy = T + d * (c + gap);
      if (!list.length) { s += `<rect x="${xx}" y="${yy}" width="${c}" height="${c}" rx="3" class="cempty"><title>${fmtDate(iso)}: rest</title></rect>`; continue; }
      const tip = `${fmtDate(iso)}: ${list.map(z => z.groupName + (z.easy ? ' (easy)' : '')).join(' + ')}`;
      list.forEach((z, k) => {
        const col = (groupById(z.groupId) || {}).color || '#888';
        const hh = c / list.length;
        s += `<rect x="${xx}" y="${yy + k * hh}" width="${c}" height="${hh}" rx="${list.length > 1 ? 1 : 3}" fill="${col}" ${z.easy ? 'opacity=".55"' : ''} data-act="pOpenSession" data-id="${z.id}" class="cday"><title>${esc(tip)}</title></rect>`;
      });
    }
    const d0 = new Date(start); d0.setDate(d0.getDate() + w * 7);
    if (d0.getMonth() !== lastM) { if (lastM !== -1 || d0.getDate() <= 7) s += `<text x="${L + w * (c + gap)}" y="${H - 3}" class="ax">${MON[d0.getMonth()]}</text>`; lastM = d0.getMonth(); }
  }
  return s + '</svg>';
}
function weeklyBarsSvg() {
  const today = parseISO(isoDate());
  const mon = new Date(today); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
  const weeks = [];
  for (let i = 9; i >= 0; i--) { const a = new Date(mon); a.setDate(a.getDate() - i * 7); weeks.push({ a, b: new Date(a.getTime() + 7 * DAY), by: {} }); }
  for (const s of liveSessions()) {
    const t = parseISO(s.date);
    const w = weeks.find(w => t >= w.a && t < w.b); if (!w) continue;
    let n = 0;
    for (const e of s.entries) { if (e.replaced || e.notToday || e.hold) continue; n += entryReps(e, exById(e.exId)).n; }
    w.by[s.groupId] = (w.by[s.groupId] || 0) + n;
  }
  const max = niceMax(Math.max(1, ...weeks.map(w => Object.values(w.by).reduce((a, b) => a + b, 0))));
  const W = 330, H = 200, B = 22, bw = 24, gap = (W - 10 * bw) / 10;
  let s = `<svg viewBox="0 0 ${W} ${H}" class="bars">`;
  const gs = groupsSorted();
  weeks.forEach((w, i) => {
    let yy = H - B; const xx = gap / 2 + i * (bw + gap);
    const tot = Object.values(w.by).reduce((a, b) => a + b, 0);
    for (const g of gs) {
      const v = w.by[g.id] || 0; if (!v) continue;
      const h = v / max * (H - B - 10); yy -= h;
      s += `<rect x="${xx}" y="${yy}" width="${bw}" height="${h}" fill="${g.color}"><title>Week of ${w.a.getDate()} ${MON[w.a.getMonth()]}: ${g.short || g.name} ${v} reps (total ${tot})</title></rect>`;
    }
    if (!tot) s += `<rect x="${xx}" y="${H - B - 2}" width="${bw}" height="2" class="cempty"/>`;
    if (i % 3 === 0 || i === 9) s += `<text x="${xx + bw / 2}" y="${H - 6}" class="ax" text-anchor="middle">${w.a.getDate()} ${MON[w.a.getMonth()]}</text>`;
  });
  return s + '</svg>';
}
function renderProgress() {
  const { sections, rest } = progressList();
  const all = sections.flatMap(x => x.items.map(i => i.ex)).concat(rest);
  if (!all.length) return `<div class="page"><h1>Progress</h1><p class="sub">Load your data file or record a workout first.</p></div>`;
  if (!ui.pEx || !exById(ui.pEx)) ui.pEx = (sections.find(x => !x.g.between) || sections[0]).items[0].ex.id;
  const planWork = (ex, it) => {
    if (!it) return 0;
    const reps = it.targets.reduce((a, b) => a + b, 0) * (ex.sides === 'lr' || exPerSide(ex) ? 2 : 1);
    return reps * (ex.measure === 'kg' && it.weight ? it.weight : 1);
  };
  const row = (ex, maintain, it) => {
    const ser = seriesFor(ex.id), vd = verdict(ser, maintain, planWork(ex, it));
    const last = ser[ser.length - 1];
    const sub = last ? loadText(last.e) || (isTime(ex) ? 'time held' : 'body weight') : '';
    return `<button class="prow ${ui.pEx === ex.id ? 'on' : ''}" data-act="pEx" data-ex="${ex.id}"><span><span class="pn">${esc(ex.name)}</span><span class="ps">${esc(sub)}${ui.pEx === ex.id && vd.ch != null ? ' · 4 wk vs 4 wk before' : ''}</span></span><span class="vd vd-${vd.k}">${vd.txt}</span></button>`;
  };
  let list = foldTools('progress') + sections.map(sec => hd('progress', sec.g.id, sec.g.color, sec.g.name + (sec.g.between ? ' · maintain' : ''), sec.items.length, false)
    + (folded('progress', sec.g.id, false) ? '' : sec.items.map(i => row(i.ex, sec.g.between, i.it)).join(''))).join('');
  if (rest.length) list += hd('progress', 'rest', '#8b93a6', 'On hold and retired', rest.length, true) + (folded('progress', 'rest', true) ? '' : rest.map(e => row(e, false)).join(''));
  const ex = exById(ui.pEx);
  const sec = sections.find(x => x.items.some(i => i.ex.id === ex.id));
  const inBetween = !!(sec && sec.g.between), selIt = sec && sec.items.find(i => i.ex.id === ex.id).it;
  const ser = seriesFor(ex.id), vd = verdict(ser, inBetween, planWork(ex, selIt));
  const unit = isTime(ex) ? 'minutes:seconds' : ex.measure === 'kg' ? 'reps x kg' : ex.measure === 'springs' ? (ex.springType ? 'reps x spring kg (pull at full stretch), with spring changes marked' : 'reps, with spring changes marked') : 'reps';
  const gids = [...new Set(ser.map(p => p.groupId))];
  const legend = gids.map(gid => { const g = groupById(gid) || { color: '#888', name: gid }; return `<span><i class="lg-dot" style="background:${g.color}"></i>${esc(g.name)} day</span><span><i class="lg-line" style="background:${g.color}"></i>trend</span>`; }).join('')
    + `<span><i class="lg-dot hollow"></i>easy day</span><span><i class="lg-mk ${isTime(ex) ? 'tg' : ''}"></i>${isTime(ex) ? 'target change' : 'weight / spring change'}</span>`;
  const hasLR = ser.some(p => p.lr);
  const vchip = vd.ch != null ? `<span class="vd vd-${vd.k} vchipbig">${vd.txt}${vd.k !== 'hold' && vd.k !== 'steady' ? ', last 4 weeks' : ''}</span>` : `<span class="vd vd-none vchipbig">${vd.txt}</span>`;
  return `<div class="page wide"><div class="prog">
    <div class="card plist">${list}</div>
    <div class="pright">
      <div class="card"><div class="row"><b style="font-size:17px">${esc(ex.name)}</b><span class="muted" style="font-size:13px">${isTime(ex) ? 'time held per session' : 'total work per session'} (${unit}${exPerSide(ex) ? ', both sides' : ex.sides === 'lr' ? ', L + R' : ''})</span>${vchip}<span class="spacer"></span>
        ${hasLR ? `<label class="check" style="margin:0;font-size:13.5px"><input type="checkbox" data-act="pLR" ${ui.pLR ? 'checked' : ''}> Show L and R</label>` : ''}</div>
        ${chartSvg(ser, ex, ui.pLR && hasLR)}
        <div class="legend">${legend}${ui.pLR && hasLR ? '<span><i class="lg-dot lrd"></i>left (L) and <i class="lg-dot hollow"></i>right (R), each side on its own</span>' : ''}</div>
        <div class="faint" style="font-size:12px;margin-top:4px">Point at a dot for the details, click it to open that session.</div></div>
      <div class="pbottom">
        <div class="card"><div class="row"><b>Training calendar</b><span class="muted" style="font-size:13px">coloured by group, empty = rest or missed</span></div><div class="calwrap">${calendarSvg()}</div></div>
        <div class="card"><div class="row"><b>Reps per week</b><span class="muted" style="font-size:13px">last 10 weeks</span></div>${weeklyBarsSvg()}</div>
      </div>
    </div></div></div>`;
}

/* ================= Days off and away (4.2) ================= */
// A day off is its own record (kind 'dayoff'), never a session, so Progress, totals and verdicts are not affected.
// { id, kind: 'day' | 'away', from, to, groupId (workout that was due), choice: 'move' | 'skip', reason, note, updated, deleted }
// 'skip' = the due workout counts as used for the order (Up next moves on). 'move' and away = the order waits.
const DO_REASONS = [['injury', 'Injury'], ['sick', 'Sick'], ['activity', 'Other activity'], ['rest', 'Rest / tired'], ['other', 'Other']];
const AWAY_REASONS = [['holiday', 'Holiday, no equipment'], ['sick', 'Sick'], ['injury', 'Injury'], ['other', 'Other']];
const liveDaysOff = () => (db.daysoff || []).filter(d => !d.deleted);
function addDays(s, n) { const d = parseISO(s); d.setDate(d.getDate() + n); return isoDate(d); }
function doReason(d) { return ((d.kind === 'away' ? AWAY_REASONS : DO_REASONS).find(r => r[0] === d.reason) || [0, ''])[1]; }
function doDays(d) { return d.kind === 'away' ? daysBetween(d.from, d.to) + 1 : 1; }
function awayOn(date) { return liveDaysOff().find(d => d.kind === 'away' && d.from <= date && d.to >= date); }
function dayOffOn(date) { return liveDaysOff().find(d => d.kind === 'day' && d.from === date); }
// sessions plus skipped days, for working out the order
function orderEvents(extra) {
  const sk = liveDaysOff().filter(d => d.kind === 'day' && d.choice === 'skip').map(d => ({ groupId: d.groupId, date: d.from, finishedAt: Date.parse(d.created || d.updated) || 0 }));
  return liveSessions().concat(sk, extra || []).sort(sessionSort);
}
function doWhatText(d) {
  const g = groupById(d.groupId), n = g ? (g.short || g.name) : 'Workout';
  if (d.kind === 'away') return `${doDays(d)} day${doDays(d) === 1 ? '' : 's'}`;
  return d.choice === 'skip' ? `${n} skipped` : `${n} moved to tomorrow`;
}
function recentActivities() {
  const seen = [];
  for (const d of liveDaysOff().slice().sort((a, b) => (b.updated || '').localeCompare(a.updated || ''))) {
    if (d.reason !== 'activity' || !d.note) continue;
    const w = d.note.split(/[,.;(]/)[0].trim();
    if (w && w.length <= 24 && !seen.some(x => x.toLowerCase() === w.toLowerCase())) seen.push(w);
    if (seen.length >= 4) break;
  }
  return seen;
}
function dayOffOpen(opts) {
  const t = isoDate(), g = upNext();
  ui.dOff = Object.assign({ id: null, tab: 'day', date: t, groupId: g ? g.id : null, reason: null, note: '', choice: 'skip',
    awayMode: 'until', until: addDays(t, 7), from: addDays(t, -7), to: addDays(t, -1), fromHistory: false }, opts || {});
  dayOffModal();
}
function dayOffEdit(id) {
  const d = (db.daysoff || []).find(x => x.id === id); if (!d) return;
  ui.dOff = { id: d.id, tab: d.kind, date: d.from, groupId: d.groupId, reason: d.reason, note: d.note || '', choice: d.choice || 'move',
    awayMode: 'was', until: d.to, from: d.from, to: d.to, fromHistory: true };
  dayOffModal();
}
function dayOffRead() {
  const o = ui.dOff; if (!o) return;
  document.querySelectorAll('#modal [data-dof]').forEach(i => { o[i.dataset.dof] = i.value; });
}
function dayOffModal() {
  const o = ui.dOff, t = isoDate();
  const chip = (list, cur) => list.map(([k, l]) => `<button class="chip ${cur === k ? 'on' : ''}" data-act="doSet" data-k="reason" data-v="${k}">${l}</button>`).join('');
  // only the title line is clickable, so the date boxes inside still open their pickers
  const opt = (k, v, on, title, sub, extra) => `<div class="doopt ${on ? 'on' : ''}"><div class="dohead"><button class="dopick" data-act="doSet" data-k="${k}" data-v="${v}"><span class="dodot"></span><b>${title}</b></button>${extra || ''}</div>${sub ? `<div class="muted dosub">${sub}</div>` : ''}</div>`;
  const tabs = o.id ? '' : `<div class="seg" style="margin:4px 0 16px"><button class="${o.tab === 'day' ? 'on' : ''}" data-act="doSet" data-k="tab" data-v="day">${o.fromHistory ? 'One day' : 'Today only'}</button><button class="${o.tab === 'away' ? 'on' : ''}" data-act="doSet" data-k="tab" data-v="away">Away for a few days</button></div>`;
  let body;
  if (o.tab === 'day') {
    const g = groupById(o.groupId);
    const showDate = o.fromHistory || o.date !== t;
    const dateRow = showDate ? `<div class="dogrid"><span class="muted">Date</span><input type="date" data-dof="date" value="${o.date}" max="${t}">
      <span class="muted">Workout that was due</span><select data-dof="groupId">${groupsSorted().map(x => `<option value="${x.id}" ${x.id === o.groupId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>` : '';
    const recent = recentActivities();
    const rc = o.reason === 'activity' && recent.length ? ` · recent: ${recent.map(w => `<button class="chip mini" data-act="doNote" data-v="${esc(w)}">${esc(w)}</button>`).join(' ')}` : '';
    let nextTxt = '';
    if (g && o.date === t && !o.id) {
      const after = upNextFrom(orderEvents([{ groupId: g.id, date: t, finishedAt: Date.now() }]));
      nextTxt = after ? `${esc(after.name)} is up next tomorrow${after.id !== g.id && !g.between ? `, ${esc(g.short || g.name)} comes round again later` : ''}` : '';
    }
    body = `${dateRow}<div class="muted" style="margin-bottom:6px">Why?</div><div class="chips">${chip(DO_REASONS, o.reason)}</div>
      <div class="muted" style="margin:14px 0 6px">Note (optional)${rc}</div>
      <div class="field"><input type="text" data-dof="note" value="${esc(o.note)}" placeholder="${o.reason === 'activity' ? 'e.g. Hike, 14 km, 4 hrs' : 'e.g. sore right knee'}" maxlength="140"></div>
      ${g ? `<div class="muted" style="margin:16px 0 8px">What happens to <b style="color:${g.color}">${esc(g.name)}</b>?</div>
      ${opt('choice', 'move', o.choice === 'move', 'Move to tomorrow', o.date === t && !o.id ? `${esc(g.name)} is up next tomorrow` : 'It waits a day, then the order carries on')}
      ${opt('choice', 'skip', o.choice === 'skip', 'Skip to the next one', nextTxt || 'It counts as used, so the order moves on to the next group')}` : ''}`;
  } else {
    const n = o.from && o.to && o.to >= o.from ? daysBetween(o.from, o.to) + 1 : 0;
    const was = o.awayMode === 'was' || !!o.id;
    body = `${o.id ? '' : opt('awayMode', 'until', !was, 'Away until', 'Set it before you go. Starts today.',
        `<input type="date" data-dof="until" value="${o.until}" min="${t}">`)}
      ${opt('awayMode', 'was', was, o.id ? 'Away' : 'I was away', `${o.id ? '' : 'Fill it in when you are back. '}${n ? n + ' day' + (n === 1 ? '' : 's') + '.' : ''}`,
        `</div><div class="row dorow" style="margin:8px 0 0 26px"><span class="muted">from</span><input type="date" data-dof="from" value="${o.from}"><span class="muted">to</span><input type="date" data-dof="to" value="${o.to}">`)}
      <div class="muted" style="margin:16px 0 6px">Why?</div><div class="chips">${chip(AWAY_REASONS, o.reason)}</div>
      <div class="muted" style="margin:14px 0 6px">Note (optional)</div>
      <div class="field"><input type="text" data-dof="note" value="${esc(o.note)}" placeholder="e.g. a few ab sessions, 3 hikes" maxlength="140"></div>
      <div class="muted" style="font-size:13.5px;margin-top:12px">The workout order carries on where it stopped.</div>`;
  }
  modal(`<div class="dayoff"><h2 style="margin-bottom:6px">${o.id ? (o.tab === 'away' ? 'Away' : 'Day off') : o.fromHistory ? 'Add a day off' : 'Not training today'}</h2>${tabs}${body}
    <div class="actions">${o.id ? '<button class="btn danger" data-act="doDelete" style="margin-right:auto">Delete</button>' : ''}<button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="doSave">Save</button></div></div>`);
}
function dayOffSave() {
  dayOffRead();
  const o = ui.dOff, t = isoDate();
  if (!o.reason) { toast('Pick a reason first'); return; }
  let rec;
  if (o.tab === 'day') {
    if (!o.date) { toast('Pick a date'); return; }
    rec = { kind: 'day', from: o.date, to: o.date, groupId: o.groupId, choice: o.choice, reason: o.reason, note: (o.note || '').trim() };
  } else {
    const was = o.awayMode === 'was' || !!o.id;
    const from = was ? o.from : t, to = was ? o.to : o.until;
    if (!from || !to || to < from) { toast('The end date must be on or after the start date'); return; }
    rec = { kind: 'away', from, to, groupId: (upNext() || {}).id || null, choice: 'move', reason: o.reason, note: (o.note || '').trim() };
  }
  if (!db.daysoff) db.daysoff = [];
  if (o.id) {
    const d = db.daysoff.find(x => x.id === o.id);
    Object.assign(d, rec, { kind: d.kind, groupId: d.kind === 'away' ? d.groupId : rec.groupId, updated: nowISO() });
  } else {
    if (rec.kind === 'day') { const old = dayOffOn(rec.from); if (old) { old.deleted = true; old.updated = nowISO(); } }
    db.daysoff.push(Object.assign({ id: uid() }, rec, { created: nowISO(), updated: nowISO() }));
  }
  ui.dOff = null; closeModal(); save(); render();
  toast(o.id ? 'Changes saved' : rec.kind === 'away' ? `Away saved: ${fmtDate(rec.from)} to ${fmtDate(rec.to)}` : 'Day off saved');
}
function dayOffDelete(id) {
  const d = (db.daysoff || []).find(x => x.id === id); if (!d) return;
  d.deleted = true; d.updated = nowISO(); ui.dOff = null; closeModal(); save(); render();
  toast(`Deleted ${d.kind === 'away' ? 'away' : 'day off'}, ${fmtDate(d.from)}`, () => { d.deleted = false; d.updated = nowISO(); save(); render(); });
}
function backEarly() {
  const a = awayOn(isoDate()); if (!a) return;
  const old = a.to, y = addDays(isoDate(), -1);
  if (y < a.from) a.deleted = true; else a.to = y;
  a.updated = nowISO(); save(); render();
  toast('Welcome back', () => { a.to = old; a.deleted = false; a.updated = nowISO(); save(); render(); });
}
// Starting a workout on a day marked off cancels it (today's day off goes; an away period ends yesterday).
function cancelDayOffForWorkout() {
  const t = isoDate();
  const d = dayOffOn(t); if (d) { d.deleted = true; d.updated = nowISO(); }
  const a = awayOn(t); if (a) { const y = addDays(t, -1); if (y < a.from) a.deleted = true; else a.to = y; a.updated = nowISO(); }
}

/* ================= History ================= */
function renderHistory() {
  if (ui.hOpen) return renderHistoryDetail();
  const gs = groupsSorted();
  const filt = `<div class="filters"><button class="fpill ${ui.hFilter === 'all' ? 'on' : ''}" data-act="hFilter" data-g="all">All</button>${gs.map(g =>
    `<button class="fpill ${ui.hFilter === g.id ? 'on' : ''}" style="--c:${g.color}" data-act="hFilter" data-g="${g.id}">${esc(g.short || g.name)}</button>`).join('')}
    <span class="spacer"></span><button class="btn small dashed" data-act="dayOffAdd">+ Add a day off</button><button class="btn small" data-act="healthExport" title="A summary file for your Claude health project">Health export</button><button class="btn small" data-act="exportXlsx">Export to Excel</button></div>`;
  const ss = liveSessions().filter(s => ui.hFilter === 'all' || s.groupId === ui.hFilter).sort(sessionSort).reverse();
  const dos = liveDaysOff().filter(d => ui.hFilter === 'all' || (d.kind === 'day' && d.groupId === ui.hFilter));
  // sessions and days off together, newest first (an away period sits at its last day)
  const items = ss.map(s => ({ date: s.date, s })).concat(dos.map(d => ({ date: d.to, d })))
    .sort((a, b) => a.date === b.date ? (a.d ? -1 : 1) - (b.d ? -1 : 1) : (a.date < b.date ? 1 : -1));
  let lastM = '', rows = '', mi = -1;
  const perMonth = {};
  for (const x of items) { const d = parseISO(x.date), m = `${MONTHS[d.getMonth()]} ${d.getFullYear()}`; perMonth[m] = (perMonth[m] || 0) + 1; }
  for (const it of items) {
    const d = parseISO(it.date), m = `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    if (m !== lastM) { mi++; rows += hd('history', m, '#8b93a6', m, perMonth[m], mi >= 2); lastM = m; }
    if (folded('history', m, mi >= 2)) continue;
    if (it.d) {
      const o = it.d, g = groupById(o.groupId);
      const right = o.kind === 'away' ? doWhatText(o) : `<span style="color:${g ? g.color : 'inherit'}">${esc(g ? (g.short || g.name) : 'Workout')}</span> ${o.choice === 'skip' ? 'skipped' : 'moved to tomorrow'}`;
      rows += `<button class="hrow dayoff-row" data-act="doEdit" data-id="${o.id}"><span class="bar"></span>
        <span class="d">${fmtDate(o.to)}</span>
        <span><span>${o.kind === 'away' ? 'Away' : 'Day off'}</span> <span class="g">· ${esc(doReason(o))}${o.kind === 'away' ? ` · ${shortDate(o.from)} to ${shortDate(o.to)}` : ''}${o.note ? ' · ' + esc(o.note) : ''}</span></span>
        <span class="n">${right}</span></button>`;
      continue;
    }
    const s = it.s;
    const g = groupById(s.groupId);
    const c = sessionCounts(s);
    rows += `<button class="hrow" style="--c:${g ? g.color : '#888'}" data-act="hOpen" data-id="${s.id}"><span class="bar"></span>
      <span class="d">${fmtDate(s.date)}</span>
      <span><span>${esc(s.groupName)}</span> <span class="g">· ${esc(s.variationName)}${s.readiness ? ` · ready ${s.readiness}/5` : ''}</span>${s.easy ? '<span class="tag easy">Easy day</span>' : ''}${s.imported ? '<span class="tag xl">from Excel</span>' : ''}</span>
      <span class="n">${c.done} of ${c.total} done${c.skipped ? `, ${c.skipped} skipped` : ''}</span></button>`;
  }
  const nOff = dos.reduce((n, d) => n + doDays(d), 0);
  return `<div class="page"><h1>History</h1><p class="sub">${ss.length} sessions${nOff ? ` · ${nOff} day${nOff === 1 ? '' : 's'} off` : ''}</p>${filt}${items.length ? foldTools('history') : ''}<div class="hlist">${rows || '<div class="muted">Nothing yet.</div>'}</div></div>`;
}
function renderHistoryDetail() {
  const s = db.sessions.find(x => x.id === ui.hOpen);
  if (!s) { ui.hOpen = null; return renderHistory(); }
  const g = groupById(s.groupId);
  const c = sessionCounts(s);
  const ents = s.entries.map(e => {
    let chips;
    if (e.replaced) chips = '<span class="muted">Did Pilates instead</span>';
    else if (e.hold) chips = '<span class="muted">On hold</span>';
    else if (e.notToday) chips = '<span class="muted">Not today</span>';
    else if (!e.sets.some(x => x.st)) chips = '<span class="muted">Not done</span>';
    else chips = e.sets.filter(x => !(x.b && !x.st)).map((x, k) => {
      if (x.st === 'skip' || x.st === 'pain') {
        const why = (REASONS.find(r => r[0] === x.why) || [0, ''])[1];
        return `<span class="vchip ${x.st === 'pain' ? 'v-red' : 'v-soft'}">${x.st === 'skip' ? 'Skipped' : 'Pain'}${why ? ' · ' + why : ''}</span>`;
      }
      if (x.v == null) return `<span class="vchip v-soft">–</span>`;
      const nv = isTime(e) ? durText : fmtNum;
      const lab = (x.b ? '<small>bonus</small>' : x.t != null ? `<small>/${isTime(e) ? durText(x.t) : x.t}</small>` : '') + (x.x ? ' <small class="xsmall">extra</small>' : '');
      if (e.sides === 'lr' && x.r != null) return `<span class="vchip"><small>L</small><span class="${valClass(x.v, x.t, s.easy, isTime(e))}">${nv(x.v)}</span> <small>R</small><span class="${valClass(x.r, x.t, s.easy, isTime(e))}">${nv(x.r)}</span> ${lab}</span>`;
      return `<span class="vchip"><span class="${valClass(x.v, x.t, s.easy, isTime(e))}">${nv(x.v)}</span> ${lab}</span>`;
    }).join('');
    const load = e.measure === 'springs' ? springsHtml(e.springs || [], '', true, springKg(e.springs, (exById(e.exId) || {}).springType)) : `<span class="muted">${esc(isTime(e) ? 'time held' : loadText(e))}</span>`;
    const eff = e.effort ? `<span class="tag">${(EFFORTS.find(x => x[0] === e.effort) || [0, ''])[1]}</span>` : '';
    const tr = e.tried ? `<span class="tag try">${e.madeActive ? 'tried while on hold, made active' : 'tried while on hold'}</span>` : '';
    return `<div class="entry"><div class="row"><b>${esc(e.name)}</b>${tr}${eff}<span class="spacer"></span>${load}</div>
      <div class="chips">${chips}</div>${e.note ? (s.imported ? `<div class="xlnote">Excel note: ${esc(e.note)}</div>` : `<div class="unote">✎ ${esc(e.note)}</div>`) : ''}</div>`;
  }).join('');
  return `<div class="page hdetail" style="--gc:${g ? g.color : '#888'}"><button class="btn small" data-act="hBack">‹ All sessions</button>
    <div class="row" style="margin-top:14px"><div><h1 style="color:${g ? g.color : 'inherit'}">${esc(s.groupName)}</h1>
    <div class="sub">${fmtDate(s.date, true)} · ${esc(s.variationName)}${s.readiness ? ` · ready ${s.readiness}/5` : ''} · ${c.done} of ${c.total} done${c.skipped ? `, ${c.skipped} skipped` : ''}${s.easy ? '<span class="tag easy">Easy day</span>' : ''}${s.imported ? '<span class="tag xl">from Excel</span>' : ''}</div></div>
    <span class="spacer"></span><button class="btn" data-act="hEdit" data-id="${s.id}">Edit</button><button class="btn danger" data-act="hDelete" data-id="${s.id}">Delete</button></div>
    ${s.note ? `<div class="card snote-show">✎ <b>Session note:</b> ${esc(s.note)}</div>` : ''}
    <div class="card">${ents}</div></div>`;
}

/* ================= Exercises ================= */
function renderExercises() {
  const gs = groupsSorted();
  if (!gs.length) return `<div class="page"><h1>Exercises</h1><p class="sub">No groups yet.</p><button class="btn primary" data-act="newGroup">+ New group</button></div>`;
  if (!ui.exGroup || !groupById(ui.exGroup)) ui.exGroup = gs[0].id;
  const g = groupById(ui.exGroup);
  if (!ui.exVar || !g.variations.find(v => v.id === ui.exVar)) ui.exVar = curVar(g).id;
  const v = g.variations.find(x => x.id === ui.exVar);
  const items = visibleItems(v);
  const rows = items.map(it => {
    const ex = exById(it.exId);
    const tags = (it.hold ? '<span class="tag">on hold</span>' : '') + (it.optional ? '<span class="tag">optional</span>' : '') + (ex.sides === 'lr' ? '<span class="tag">L + R</span>' : '');
    return `<div class="lrow ${it.hold ? 'hold' : ''} ${ui.exSel === it.exId ? 'sel' : ''}" draggable="true" data-drag="${it.exId}" data-act="exSel" data-ex="${it.exId}">
      <span class="grip" title="Drag to reorder">⋮⋮</span><span class="nm">${esc(ex.name)}${tags}${photoTag(ex)}</span><span class="sm">${esc(planText(it, ex))}</span></div>`;
  }).join('');
  const retired = db.exercises.filter(e => e.status === 'retired');
  const ret = `<h2 style="margin-top:28px"><button class="btn small" data-act="toggleRetired">${ui.showRetired ? '▾' : '▸'} Retired (${retired.length})</button></h2>
    ${ui.showRetired ? `<div class="ex-list">${retired.map(e => `<div class="lrow" style="cursor:default"><span class="nm">${esc(e.name)}</span><span class="sm">history kept</span><button class="btn small" data-act="unretire" data-ex="${e.id}">Bring back</button></div>`).join('') || '<div class="muted">None.</div>'}</div>` : ''}`;
  return `<div class="page" style="--gc:${g.color}"><h1>Exercises</h1><p class="sub">Changes only affect future workouts. Past sessions keep their own copy.</p>
    <div class="gtabs">${gs.map(x => `<button class="fpill ${x.id === g.id ? 'on' : ''}" style="--c:${x.color}" data-act="exGroup" data-g="${x.id}">${esc(x.name)}</button>`).join('')}
      <button class="btn small" data-act="newGroup">+ New group</button><button class="btn small" data-act="editGroup">Edit group</button></div>
    <div class="vtabs">${g.variations.map(x => `<button class="vtab ${x.id === v.id ? 'on' : ''}" data-act="exVar" data-v="${x.id}">${esc(x.name)}</button>`).join('')}
      <button class="btn small" data-act="newVar">+ New variation (copy)</button><button class="btn small" data-act="renameVar">Rename</button>
      ${g.variations.length > 1 ? '<button class="btn small danger" data-act="deleteVar">Delete variation</button>' : ''}</div>
    <div class="ex-layout"><div><div class="ex-list" id="dragList">${rows || '<div class="muted">No exercises yet.</div>'}</div>
      <div class="row" style="margin-top:12px"><button class="btn" data-act="addEx">+ Add exercise</button></div>${ret}</div>
      <div class="panel">${editPanel(g, v)}</div></div></div>`;
}
function editPanel(g, v) {
  const it = ui.exSel && v.items.find(x => x.exId === ui.exSel);
  if (!it) return `<div class="card muted">Click an exercise to edit it. Drag the ⋮⋮ handle to change the order.</div>`;
  const ex = exById(it.exId);
  const d = ui.exDraft && ui.exDraft.exId === it.exId ? ui.exDraft : (ui.exDraft = Object.assign(clone(it), {
    name: ex.name, hint: ex.hint || '', measure: ex.measure, sides: ex.sides, perSide: !!ex.perSide, springs: it.springs || [], springType: ex.springType || null }));
  const shared = db.groups.flatMap(gg => gg.variations.filter(vv => vv !== v && vv.items.some(x => x.exId === ex.id)).map(vv => `${gg.short || gg.name} (${vv.name})`));
  const load = d.measure === 'kg' ? `<div class="field"><label>Weight (kg)</label><input type="number" step="0.5" min="0" data-d="weight" value="${d.weight ?? ''}"></div>`
    : d.measure === 'springs' ? `<div class="field"><label>Springs</label>${springsHtml(d.springs, 'data-act="dSpring"', false, springKg(d.springs, d.springType))}</div>
      <div class="field"><label>Spring type (how heavy each spring is, from Settings › Pilates springs)</label><div class="seg">${SPR_TYPES.map(([k, l]) =>
        `<button class="${d.springType === k ? 'on' : ''}" data-act="dSprType" data-k="${k}">${l}</button>`).join('')}</div>
        ${d.springType ? '' : '<div class="muted" style="font-size:13px;margin-top:4px;color:var(--amber)">Choose one so the app can work out the kg.</div>'}</div>` : '';
  return `<div class="card">
    <div class="field"><label>Name</label><input type="text" data-d="name" value="${esc(d.name)}"></div>
    <div class="field"><label>Hint under the name</label><input type="text" data-d="hint" value="${esc(d.hint)}" placeholder="e.g. slow descent"></div>
    <div class="field"><label>Photo (a reminder, shown when you tap the Photo tag)</label><div class="row">
      ${ex.photo ? `<button class="btn small" data-act="photoShow" data-ex="${ex.id}">📷 View</button><button class="btn small" data-act="photoPick" data-ex="${ex.id}">Change photo</button><button class="btn small" data-act="photoRemove" data-ex="${ex.id}">Remove</button>`
        : `<button class="btn small" data-act="photoPick" data-ex="${ex.id}">+ Add photo</button>`}</div></div>
    <div class="field"><label>Measured in</label><div class="seg meas">${[['kg', 'kg'], ['springs', 'Springs'], ['bw', 'Body weight'], ['time', 'Time']].map(([k, l]) =>
      `<button class="${d.measure === k ? 'on' : ''}" data-act="dMeasure" data-k="${k}">${l}</button>`).join('')}</div></div>
    ${load}
    <div class="field"><label>Numbers per set</label><div class="seg">${[['lr', 'L and R'], ['one', 'One number']].map(([k, l]) =>
      `<button class="${d.sides === k ? 'on' : ''}" data-act="dSides" data-k="${k}">${l}</button>`).join('')}</div></div>
    <div class="field"><label>${isTime(d) ? 'Sets and target time per set (type 45 or 1:15)' : 'Sets and target per set'}</label><div class="targets">${d.targets.map((t, k) =>
      `<span class="t"><input data-dt="${k}" value="${isTime(d) ? durIn(t) : t}" ${isTime(d) ? '' : 'inputmode="numeric"'}>${isTime(d) ? `<span class="tu">${durUnit(durIn(t))}</span>` : ''}<button data-act="dDelSet" data-k="${k}" title="Remove set">×</button></span>`).join('')}
      <button class="btn small" data-act="dAddSet">+ set</button></div></div>
    ${d.sides === 'one' ? `<label class="check"><input type="checkbox" data-dc="perSide" ${d.perSide ? 'checked' : ''}> ${isTime(d) ? 'The time is per side' : 'The number is per side'} (counts twice in totals)</label>` : ''}
    <label class="check"><input type="checkbox" data-dc="bonus" ${d.bonus ? 'checked' : ''}> Bonus set at the end (empty unless filled, never a miss)</label>
    <label class="check"><input type="checkbox" data-dc="optional" ${d.optional ? 'checked' : ''}> Optional (shows a "Not today" button)</label>
    ${shared.length ? `<p class="muted" style="font-size:13px">Also in: ${esc(shared.join(', '))}. Name, hint and history are shared. Weight and targets are separate.</p>` : ''}
    <div class="row" style="margin-top:12px"><button class="btn green" data-act="dSave">Save</button><button class="btn" data-act="dClose">Close</button></div>
    <div class="row" style="margin-top:14px;border-top:1px solid var(--line);padding-top:12px">
      <button class="btn small" data-act="dHold">${it.hold ? 'Make active' : 'On hold'}</button>
      <button class="btn small" data-act="dRetire">Retire</button>
      <button class="btn small danger" data-act="dRemove">Remove from variation</button></div></div>`;
}
function saveDraft(g, v) {
  const d = ui.exDraft; const it = v.items.find(x => x.exId === d.exId); const ex = exById(d.exId);
  const tg = d.targets.map(Number).filter(n => n > 0);
  if (!tg.length) { toast(isTime(d) ? 'Add at least one set with a target time, e.g. 30 or 1:15' : 'Add at least one set with a target'); return; }
  if (d.measure === 'springs' && !d.springType) { toast('Choose the spring type: Legs, Arms or Leg split'); return; }
  const base = { groupId: g.id, variationId: v.id, exId: ex.id, name: d.name };
  if (d.measure === 'springs' && d.springType !== ex.springType) logChange(Object.assign({ what: 'spring type', from: ex.springType || '', to: d.springType }, base));
  const wasT = isTime(ex), nowT = isTime(d), flip = wasT !== nowT;
  const used = db.sessions.some(x => !x.deleted && x.entries.some(y => y.exId === ex.id));   // setting up a new exercise is not a change
  if (flip ? used : JSON.stringify(tg) !== JSON.stringify(it.targets)) logChange(Object.assign({ what: 'targets', from: tgText(it.targets, wasT) + (flip && !wasT ? ' reps' : ''), to: tgText(tg, nowT) + (flip && !nowT ? ' reps' : '') }, base));
  const elsewhere = flip && db.groups.some(gg => gg.variations.some(vv => vv.items.some(x => x !== it && x.exId === ex.id)));
  const w = d.weight === '' || d.weight == null ? null : Number(d.weight);
  if (d.measure === 'kg' && w !== it.weight) logChange(Object.assign({ what: 'weight', from: fmtNum(it.weight), to: fmtNum(w) }, base));
  const sp = d.springs.slice().sort();
  if (d.measure === 'springs' && JSON.stringify(sp) !== JSON.stringify(it.springs || [])) logChange(Object.assign({ what: 'springs', from: (it.springs || []).join(' '), to: sp.join(' ') }, base));
  if (d.name.trim() && d.name.trim() !== ex.name) logChange(Object.assign({ what: 'name', from: ex.name, to: d.name.trim() }, base));
  Object.assign(it, { targets: tg, weight: d.measure === 'kg' ? w : null, springs: d.measure === 'springs' ? sp : null, bonus: !!d.bonus, optional: !!d.optional });
  Object.assign(ex, { name: d.name.trim() || ex.name, hint: d.hint.trim(), measure: d.measure, sides: d.sides, perSide: d.sides === 'one' && !!d.perSide, updated: nowISO() });
  if (d.measure === 'springs') ex.springType = d.springType; else delete ex.springType;
  g.updated = nowISO(); v.updated = nowISO();
  ui.exDraft = null;
  save(); render(); toast(elsewhere ? 'Saved. This exercise is also in another list: check its targets there, they are now ' + (nowT ? 'seconds' : 'reps') : 'Saved');
}

/* ================= Settings ================= */
function sprCard() {
  const t = springTable();
  const cell = (k, i) => `<td><input type="number" step="0.5" min="0" id="spr-${k}-${i ? 'y' : 'b'}" value="${t[k][i]}" class="sprin"><span class="muted"> kg</span></td>`;
  return `<div class="card set-sec"><h3>Pilates springs</h3>
    <p class="muted" style="margin-top:0">Pull of each spring, measured with a scale at full stretch. Springs 1 and 4 are blue, 2 and 3 are yellow. Each spring exercise has a type (Exercises page).</p>
    <table class="sprtab"><tr><th></th><th class="cb">Blue</th><th class="cy">Yellow</th></tr>
    ${SPR_TYPES.map(([k, l]) => `<tr><td>${l}</td>${cell(k, 0)}${cell(k, 1)}</tr>`).join('')}</table>
    <div class="row" style="margin-top:10px"><span class="muted">Measured ${fmtDate(t.date, true)}</span><button class="btn small" data-act="sprSave">Save new measurements</button></div></div>`;
}
function renderSettings() {
  const t = db.settings.theme;
  const lb = db.settings.lastBackup;
  const ch = db.changes.slice().reverse().slice(0, 60).map(c => {
    const g = groupById(c.groupId);
    return `<div><span class="muted">${fmtDate(c.date)}</span> · <b>${esc(c.name || (exById(c.exId) || {}).name || '')}</b> <span class="faint">(${esc(g ? g.short || g.name : '')})</span>: ${esc(c.what)} ${esc(c.from || '–')} → ${esc(c.to || '–')}${c.reason ? ` <span class="muted">· why: ${esc(c.reason)}</span>` : ''}</div>`;
  }).join('');
  return `<div class="page"><h1>Settings</h1><p class="sub">&nbsp;</p>
    <div class="card set-sec"><h3>Appearance</h3><div class="seg">${[['dark', 'Dark'], ['light', 'Light'], ['match', 'Match computer']].map(([k, l]) =>
      `<button class="${t === k ? 'on' : ''}" data-act="theme" data-k="${k}">${l}</button>`).join('')}</div></div>
    <div class="card set-sec"><h3>Timer sound</h3><div class="row"><span class="muted">Soft beep · volume</span>
      <input type="range" min="0" max="1" step="0.05" value="${db.settings.volume ?? 0.6}" id="vol" style="width:200px">
      <button class="btn small" data-act="testBeep">Test</button></div></div>
    ${sprCard()}
    <div class="card set-sec"><h3>Backup to OneDrive</h3>
      <p class="muted" style="margin-top:0">Your data lives on this computer. A backup is one file you keep in OneDrive. Restoring merges: it adds and updates, it never deletes.</p>
      <div class="row"><button class="btn primary" data-act="backup">Back up now</button><button class="btn" data-act="restore">Restore or load a data file</button>
      <span class="muted">Last backup: ${lb ? fmtDate(lb.slice(0, 10), true) : 'never'}</span></div></div>
    ${syncCard()}
    <div class="card set-sec"><h3>Change log</h3><p class="muted" style="margin-top:0">Every change to a target, weight or springs is logged here with its date.</p>
      <div class="chlog">${ch || '<div class="muted">No changes yet.</div>'}</div></div>
    <div class="version">My Fitness · version ${VERSION}</div></div>`;
}

/* ================= Backup / restore / merge ================= */
function exportObj() {
  return { app: 'fitness-tracker', kind: 'backup', format: 1, exported: nowISO(), version: VERSION,
    exercises: db.exercises, groups: db.groups, sessions: db.sessions, changes: db.changes, daysoff: db.daysoff || [], current: db.current };
}
async function saveFile(name, blob, types) {
  if (window.showSaveFilePicker) {
    try {
      const h = await showSaveFilePicker({ suggestedName: name, types });
      const w = await h.createWritable(); await w.write(blob); await w.close();
      return true;
    } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}
async function backup() {
  const obj = exportObj(); obj.photos = await photosForBackup();
  const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  const ok = await saveFile(`fitness-backup-${isoDate()}.json`, blob, [{ description: 'Fitness backup', accept: { 'application/json': ['.json'] } }]);
  if (ok) { db.settings.lastBackup = nowISO(); save(); render(); toast('Backup saved. Keep it in your OneDrive folder.'); }
}
function newer(a, b) { return (a.updated || '') > (b.updated || ''); }
function mergeIn(data) {
  if (!data || data.app !== 'fitness-tracker') throw new Error('This is not a My Fitness file.');
  const n = { sessions: 0, exercises: 0, groups: 0 };
  for (const e of data.exercises || []) {
    const i = db.exercises.findIndex(x => x.id === e.id);
    if (i < 0) { db.exercises.push(e); n.exercises++; } else if (newer(e, db.exercises[i])) { db.exercises[i] = e; n.exercises++; }
  }
  for (const g of data.groups || []) {
    const i = db.groups.findIndex(x => x.id === g.id);
    if (i < 0) { db.groups.push(g); n.groups++; } else if (newer(g, db.groups[i])) { db.groups[i] = g; n.groups++; }
  }
  for (const s of data.sessions || []) {
    const i = db.sessions.findIndex(x => x.id === s.id);
    if (i < 0) { db.sessions.push(s); n.sessions++; } else if (newer(s, db.sessions[i])) { db.sessions[i] = s; n.sessions++; }
  }
  if (!db.daysoff) db.daysoff = [];
  for (const d of data.daysoff || []) {
    const i = db.daysoff.findIndex(x => x.id === d.id);
    if (i < 0) db.daysoff.push(d); else if (newer(d, db.daysoff[i])) db.daysoff[i] = d;
  }
  const have = new Set(db.changes.map(c => c.id));
  for (const c of data.changes || []) if (!have.has(c.id)) db.changes.push(c);
  if (!db.current && data.current) db.current = data.current;
  for (const e of db.exercises) if (e.perSide === undefined) e.perSide = e.sides !== 'lr' && /per side/i.test(e.hint || '');
  db.exercises.forEach(guessSprType);
  return n;
}
function readFileText(f) {
  // FileReader works in every browser, including older Safari on a Mac.
  return new Promise((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result || ''));
    r.onerror = () => bad(new Error('The file could not be read. If it is in OneDrive, make sure it has finished downloading to this computer (right-click it and choose "Always keep on this device"), then try again.'));
    r.readAsText(f);
  });
}
function pickRestore() {
  // Safari only reports the chosen file if the picker is part of the page, so add it, then tidy up.
  document.querySelectorAll('input.restore-pick').forEach(x => x.remove());
  const inp = document.createElement('input');
  inp.type = 'file'; inp.className = 'restore-pick'; inp.hidden = true;
  document.body.appendChild(inp);
  inp.addEventListener('change', async () => {
    const f = inp.files && inp.files[0]; inp.remove(); if (!f) return;
    try {
      let text = await readFileText(f);
      text = text.replace(/^\uFEFF/, '').trim();
      if (!text) throw new Error('The file is empty. If it is in OneDrive, it may not have finished downloading yet.');
      let data;
      try { data = JSON.parse(text); } catch (e) { throw new Error(`"${f.name}" is not a My Fitness backup. Choose a file that ends in .json, such as fitness-backup-2026-12-07.json or fitness-data.json.`); }
      const n = mergeIn(data);
      for (const [id, d] of Object.entries(data.photos || {})) if (typeof d === 'string' && d.startsWith('data:image/') && !(await getPhoto(id))) await putPhoto(id, d);
      await flush(); render();
      modal(`<h2>Loaded</h2><p>${n.sessions} sessions, ${n.exercises} exercises and ${n.groups} groups added or updated. Nothing was deleted.</p><div class="actions"><button class="btn primary" data-act="closeModal">OK</button></div>`);
    } catch (e) { modal(`<h2>Could not load that file</h2><p class="muted">${esc(e.message)}</p><div class="actions"><button class="btn" data-act="closeModal">OK</button></div>`); }
  });
  inp.click();
}

/* ================= Sync with Google Sheet (version 3) ================= */
/* The Google Sheet (with its Apps Script web app) sits between the computers. Each record has an id and an
   "updated" time; the newest change wins; deleted things are kept as hidden markers. Each computer remembers
   a fingerprint of every record as last synced, so any change made here is noticed and sent. */
const SYNC_KINDS = [['group', 'groups'], ['exercise', 'exercises'], ['session', 'sessions'], ['change', 'changes'], ['dayoff', 'daysoff']];
const SYNC = { busy: false, again: false, timer: null, last: 0, state: 'idle', err: '', pending: false, pumping: false };
const syncCfg = () => db.sync || null;
const SCRIPT_BASE = (location.hostname === 'localhost' && localStorage.getItem('ft.testBase')) || 'https://script.google.com/macros/s/';
function fp(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36) + '.' + s.length; }
function randomKey() {
  const a = new Uint8Array(24); crypto.getRandomValues(a);
  return btoa(String.fromCharCode.apply(null, a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function syncCodeOf(cfg) { const m = cfg.url.match(/\/s\/([A-Za-z0-9_-]+)\/exec$/); return m ? 'FT~' + m[1] + '~' + cfg.key : cfg.url + '#k=' + cfg.key; }
function parseSyncText(text) {
  const t = String(text || '').replace(/\s+/g, '');
  let m = t.match(/FT~([A-Za-z0-9_-]{10,}?)~([A-Za-z0-9_-]{32})/);
  if (m) return { url: SCRIPT_BASE + m[1] + '/exec', key: m[2] };
  if (/SL~/.test(t)) return { wrong: true };
  m = t.match(/(https:\/\/script\.google\.com\/(?:a\/macros\/[^/]+|macros)\/s\/[A-Za-z0-9_-]+\/exec)(?:\?[^#]*?)?(?:#k=([A-Za-z0-9_-]{32}))?/);
  if (!m && location.hostname === 'localhost') m = t.match(/(http:\/\/localhost:\d+\/macros\/s\/[A-Za-z0-9_-]+\/exec)(?:#k=([A-Za-z0-9_-]{32}))?/);
  return m ? { url: m[1], key: m[2] || null } : null;
}
async function callSync(url, body, keepalive) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow', credentials: 'omit', signal: ctl.signal, keepalive: !!keepalive });
    const txt = await r.text();
    try { const j = JSON.parse(txt); return j && typeof j === 'object' ? j : { ok: false, error: 'notjson' }; } catch (e) { return { ok: false, error: 'notjson' }; }
  } catch (e) {
    return { ok: false, error: navigator.onLine === false ? 'offline' : 'network' };
  } finally { clearTimeout(t); }
}
function syncErrorText(err) {
  return ({
    offline: "You're offline. Changes will sync when you're back online.",
    network: "Couldn't reach Google just now. It will try again shortly.",
    busy: 'Google was busy. It will try again shortly.',
    badkey: "This computer's sync code no longer matches Google. On a computer that is syncing, copy the sync code (Settings), then stop syncing here and connect again with it.",
    unclaimed: 'Sync was reset in Google. Stop syncing on this computer, then connect again.',
    notjson: 'Google sent back a page instead of your data. In Apps Script, check Deploy > Manage deployments: Execute as Me, and Who has access Anyone.'
  })[err] || 'Something went wrong talking to Google (' + err + '). It will try again shortly.';
}
function syncAgo(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 45) return 'just now';
  if (s < 90) return 'a minute ago';
  if (s < 3600) return Math.round(s / 60) + ' minutes ago';
  if (s < 5400) return 'an hour ago';
  if (s < 86400) return Math.round(s / 3600) + ' hours ago';
  return 'on ' + shortDate(isoDate(new Date(t)));
}
function scheduleSync(delay) {
  if (!syncCfg()) return;
  clearTimeout(SYNC.timer);
  SYNC.timer = setTimeout(() => syncNow(), delay == null ? 1500 : delay);
}
function collectPush(cfg) {
  const H = cfg.h || (cfg.h = {}), out = [];
  for (const [kind, arr] of SYNC_KINDS) for (const r of db[arr]) {
    if (!r || typeof r.id !== 'string') continue;
    const k = kind + ':' + r.id, prev = H[k];
    if (prev && prev.f === fp(JSON.stringify(r))) continue;
    // Changed since the last sync. Make sure it carries a newer time than the copy in the sheet.
    if (!r.updated) r.updated = prev ? nowISO() : (kind === 'change' && r.date ? r.date + 'T00:00:00.000Z' : '2000-01-01T00:00:00.000Z');
    else if (prev && r.updated === prev.u) r.updated = nowISO();
    out.push({ kind, k, rec: clone(r) });
  }
  return out;
}
function syncState(state, err) { SYNC.state = state; SYNC.err = err || ''; updateSyncUi(); }
function syncStatusText() {
  const cfg = syncCfg(); if (!cfg) return ['off', 'Sync is off'];
  const st = SYNC.state;
  if (st === 'syncing') return ['busy', 'Syncing…'];
  if (st === 'offline') return ['busy', cfg.last ? 'Offline. Last synced ' + syncAgo(cfg.last) : 'Offline'];
  if (st === 'error') return ['err', 'Sync problem: click for details'];
  if (cfg.last) return ['ok', 'Synced ' + syncAgo(cfg.last)];
  return ['busy', 'Waiting to sync'];
}
function updateSyncUi() {
  const box = $('#syncBox'); if (!box) return;
  const cfg = syncCfg();
  box.hidden = !cfg;
  if (!cfg) return;
  const [cls, text] = syncStatusText();
  box.className = 'syncbox ' + cls;
  box.innerHTML = `<span class="d"></span><span>${esc(text)}</span>`;
  box.title = SYNC.state === 'error' ? syncErrorText(SYNC.err) : 'Click to sync now';
  const el = $('#syncLine'); if (el) el.outerHTML = syncLine();
}
function syncLine() {
  const [cls, text] = syncStatusText();
  const more = SYNC.state === 'error' ? syncErrorText(SYNC.err) : cls === 'ok' ? 'all changes are saved to your sheet' : '';
  return `<div id="syncLine" class="row sync-line ${cls}"><span class="d"></span><b>${esc(text)}</b>${more ? `<span class="muted">· ${esc(more)}</span>` : ''}</div>`;
}
function safeRender() {
  const busy = ui.page === 'workout' || !$('#modal').hidden || (document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName));
  if (busy) { SYNC.pending = true; setTimeout(() => { if (SYNC.pending) safeRender(); }, 3000); return; }
  SYNC.pending = false; render();
}
async function syncNow(manual, hidden) {
  const cfg = syncCfg(); if (!cfg) return;
  if (SYNC.busy) { SYNC.again = true; return; }
  clearTimeout(SYNC.timer);
  SYNC.busy = true; SYNC.last = Date.now();
  if (!hidden) syncState('syncing');
  const push = collectPush(cfg);
  const body = { action: 'sync', key: cfg.key, since: cfg.cursor || 0, tz: (Intl.DateTimeFormat().resolvedOptions().timeZone || ''), records: push.map(p => ({ kind: p.kind, rec: p.rec })) };
  const res = await callSync(cfg.url, body, hidden && JSON.stringify(body).length < 60000);
  SYNC.busy = false;
  if (syncCfg() !== cfg) return;
  let changed = 0;
  if (res.ok) {
    const H = cfg.h;
    for (const p of push) {
      if (p.kind === 'dayoff' && !(res.ver >= 3)) continue;   // an older script drops days off: keep them waiting until it is updated   // an older script drops days off: keep them waiting until it is updated
      const arr = SYNC_KINDS.find(x => x[0] === p.kind)[1];
      const r = db[arr].find(x => x.id === p.rec.id);
      if (r && JSON.stringify(r) === JSON.stringify(p.rec)) H[p.k] = { f: fp(JSON.stringify(r)), u: r.updated };
    }
    for (const x of Array.isArray(res.records) ? res.records : []) {
      const kk = x && SYNC_KINDS.find(k => k[0] === x.kind);
      if (!kk || !x.rec || typeof x.rec.id !== 'string') continue;
      const list = db[kk[1]], i = list.findIndex(r => r.id === x.rec.id), k = x.kind + ':' + x.rec.id;
      if (i < 0) list.push(x.rec);
      else if ((x.rec.updated || '') > (list[i].updated || '')) list[i] = x.rec;
      else if ((x.rec.updated || '') < (list[i].updated || '')) continue;
      else if (JSON.stringify(list[i]) !== JSON.stringify(x.rec)) list[i] = x.rec;
      H[k] = { f: fp(JSON.stringify(x.rec)), u: x.rec.updated };
      if (x.kind === 'exercise' && x.rec.perSide === undefined) x.rec.perSide = x.rec.sides !== 'lr' && /per side/i.test(x.rec.hint || '');
      if (x.kind === 'exercise') guessSprType(x.rec);
      changed++;
    }
    cfg.cursor = Number(res.cursor) || cfg.cursor; cfg.last = Date.now();
    const calBefore = JSON.stringify([cfg.cal || null, !!cfg.oldScript]); cfg.cal = res.cal || null; cfg.oldScript = !(res.ver >= 3);
    if (ui.page === 'settings' && JSON.stringify([cfg.cal, !!cfg.oldScript]) !== calBefore && !changed) { const el = $('#calLine'); if (el) el.outerHTML = calLine(); }
    await IDB.set('db', db).catch(() => {});
    syncState('ok');
    if (changed) safeRender();
    if (!hidden) photoPump();
    if (manual) toast(changed ? `Synced. ${changed} change${changed === 1 ? '' : 's'} brought in.` : 'Synced. Everything is up to date.');
  } else {
    syncState(res.error === 'offline' || res.error === 'network' ? 'offline' : 'error', res.error);
    if (manual) toast(syncErrorText(res.error));
  }
  if (SYNC.again || (res.ok && collectPushCount(cfg))) { SYNC.again = false; scheduleSync(400); }
}
function collectPushCount(cfg) {
  const H = cfg.h || {}; let n = 0;
  for (const [kind, arr] of SYNC_KINDS) for (const r of db[arr]) { const p = r && H[kind + ':' + r.id]; if (!p || p.f !== fp(JSON.stringify(r))) n++; }
  return n;
}
// Photos travel separately: up once from the computer that has them, down to any computer that lacks them.
async function photoPump() {
  const cfg = syncCfg(); if (!cfg || SYNC.pumping) return;
  SYNC.pumping = true;
  try {
    cfg.up = cfg.up || {};
    let got = 0;
    const want = [];
    for (const e of db.exercises) {
      if (!e.photo || e.deleted) continue;
      const d = await getPhoto(e.photo);
      if (!d) { want.push(e.photo); continue; }
      if (cfg.up[e.photo]) continue;
      const r = await callSync(cfg.url, { action: 'photoPut', key: cfg.key, id: e.photo, name: e.name, data: d.split(',')[1] || '' });
      if (syncCfg() !== cfg) return;
      if (r.ok || r.error === 'badphoto' || r.error === 'toobig') cfg.up[e.photo] = 1; else break;
    }
    for (let i = 0; i < want.length; i += 4) {
      const r = await callSync(cfg.url, { action: 'photoGet', key: cfg.key, ids: want.slice(i, i + 4) });
      if (syncCfg() !== cfg || !r.ok) break;
      for (const ph of r.photos || []) if (/^[A-Za-z0-9+/=]+$/.test(ph.data || '')) { await putPhoto(ph.id, 'data:image/jpeg;base64,' + ph.data); cfg.up[ph.id] = 1; got++; }
    }
    await IDB.set('db', db).catch(() => {});
    if (got) safeRender();
  } finally { SYNC.pumping = false; }
}
async function connectSync(text) {
  const p = parseSyncText(text);
  if (p && p.wrong) return 'That is the My Shopping sync code. My Fitness has its own Google Sheet and script; its code starts with FT~.';
  if (!p) return /\/dev\b/.test(text || '') ? 'That is the test link. In Apps Script use Deploy > Manage deployments and copy the Web app link that ends in /exec.' : "That doesn't look like a sync code or link. Paste the sync code from your other computer (it starts with FT~), or for the very first computer the Google Web app link ending in /exec.";
  const key = p.key || randomKey();
  const res = await callSync(p.url, { action: 'claim', key });
  if (!res.ok) {
    if (res.error === 'badkey' && !p.key) return 'This Google link was already used by your first computer, so this one needs the sync code instead. On the computer that is syncing, go to Settings and click Copy sync code for another computer (it starts with FT~), then paste that here.';
    if (res.error === 'badkey') return "That sync code doesn't match Google any more. Copy a fresh one on a computer that is syncing (Settings, Sync with Google Sheet).";
    if (res.error === 'network' || res.error === 'offline') return "Google didn't answer. Check you're online, and in Apps Script check Deploy > Manage deployments: Execute as Me, and Who has access Anyone (not Anyone with a Google account).";
    return syncErrorText(res.error);
  }
  if (res.app !== 'fitness-tracker') return "That link belongs to a different script (perhaps My Shopping's). Use the Web app link from My Fitness's own Google Sheet.";
  db.sync = { url: p.url, key, cursor: 0, last: 0, h: {}, up: {}, sheet: res.sheet || '' };
  await IDB.set('db', db);
  updateSyncUi();
  await syncNow();
  return '';
}
function syncSetupBox() {
  modal(`<h2>Connect to sync</h2>
    <p class="muted" style="margin-top:0"><b>Another computer already syncing?</b> Paste its sync code (on that computer: Settings, Sync with Google Sheet, Copy sync code). It starts with FT~.</p>
    <p class="muted"><b>Very first computer?</b> Paste the Web app link from your My Fitness Google Sheet's Apps Script (it ends in /exec). The guide shows the steps.</p>
    <div class="field"><label>Sync code or link</label><textarea id="syncIn" rows="3" spellcheck="false" autocomplete="off" style="width:100%;font-family:ui-monospace,monospace;font-size:13px"></textarea></div>
    <p id="syncErr" class="sync-err-text"></p>
    <div class="actions"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" id="syncGoBtn" data-act="syncGo">Connect</button></div>`);
  setTimeout(() => { const t = $('#syncIn'); if (t) t.focus(); }, 30);
}
async function syncConnectClick() {
  const b = $('#syncGoBtn'); if (!b || b.disabled) return;
  const text = $('#syncIn').value.trim();
  if (!text) { $('#syncErr').textContent = 'Paste the sync code or link first.'; return; }
  b.disabled = true; b.textContent = 'Connecting…';
  const err = await connectSync(text);
  if (err) { if ($('#syncErr')) { $('#syncErr').textContent = err; b.disabled = false; b.textContent = 'Connect'; } return; }
  closeModal(); render();
  toast('Sync is on. Your data is kept in your Google Sheet.');
}
function calLine() {
  const c = (syncCfg() || {}).cal;
  let t;
  if (!c) t = '<span class="muted">Google Calendar: needs the version 2 script (see the guide). Until then there is no calendar entry.</span>';
  else if (c.error) t = `<span class="sync-err-text">Google Calendar: ${esc(c.error)}. In Apps Script, run dailyCalendar once and allow Calendar access.</span>`;
  else if (c.off) t = '<span class="muted">Google Calendar entry is off (run calendarOn in Apps Script to start it again).</span>';
  else if (c.none) t = '<span class="muted">Google Calendar: nothing up next yet.</span>';
  else t = `<span>📅 Google Calendar: <b>${esc(c.title)}</b> on ${esc(fmtDate(c.day))}. It moves by itself.</span>`;
  if ((syncCfg() || {}).oldScript) t += '<br><span class="sync-err-text">Days off are not syncing yet: update the Google script to version 3 (see the guide, "Update the script"). They are kept here and go across once it is updated.</span>';
  return `<p id="calLine" style="margin:0 0 12px">${t}</p>`;
}
function syncCard() {
  const cfg = syncCfg();
  if (!cfg) return `<div class="card set-sec"><h3>Sync with Google Sheet</h3>
    <p class="muted" style="margin-top:0">Keep the Dell and the MacBook the same. Every change goes to your own Google Sheet within a few seconds, and the other computer picks it up when it opens. Photos sync too. Set up once; the guide shows each step.</p>
    <div class="row"><button class="btn primary" data-act="syncSetup">Connect to sync</button></div></div>`;
  return `<div class="card set-sec"><h3>Sync with Google Sheet</h3>
    ${syncLine()}
    <p class="muted">Every change goes to your Google Sheet within a few seconds. Your other computer picks it up when it opens, and every 30 seconds while open. Photos sync too.</p>
    ${calLine()}
    <div class="row"><button class="btn primary" data-act="syncNow">Sync now</button><button class="btn" data-act="syncCopy">Copy sync code for another computer</button>
      ${cfg.sheet ? '<button class="btn" data-act="syncSheet">Open the sheet</button>' : ''}<button class="btn danger" data-act="syncStop">Stop syncing here</button></div>
    <p class="muted" style="font-size:13px;margin-bottom:0">Treat the sync code like a password: anyone with it can see and change your data.</p></div>`;
}
async function copyText(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); }
  catch (e) {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(done); } catch (e2) { toast('Could not copy. Select the code and copy it.'); }
    ta.remove();
  }
}
window.addEventListener('online', () => scheduleSync(300));
window.addEventListener('offline', () => { if (syncCfg()) syncState('offline', 'offline'); });
document.addEventListener('visibilitychange', () => {
  if (!syncCfg()) return;
  if (document.visibilityState === 'visible') scheduleSync(200);
  else if (!SYNC.busy && collectPushCount(syncCfg())) syncNow(false, true);
});
setInterval(() => {
  if (!syncCfg()) return;
  if (document.visibilityState === 'visible' && Date.now() - SYNC.last > 25000) syncNow();
  else updateSyncUi();
}, 30000);

/* ================= Health summary export (version 4.1) ================= */
/* One Markdown file for John's Claude health project: the app does the sums at the top, the full log follows. */
function sprText(e) { const kg = springKg(e.springs, (exById(e.exId) || {}).springType); return `springs ${(e.springs || []).join(' ')}${kg ? ` (${fmtNum(kg)} kg)` : ''}`; }
function healthMarkdown() {
  const all = liveSessions().sort(sessionSort);
  if (!all.length) return null;
  const today = isoDate(), now = parseISO(today).getTime();
  const L = [];
  const md = s => String(s ?? '').replace(/\|/g, '/').replace(/\s*\n\s*/g, ' / ');
  const fmtD = d => fmtDate(d, true);
  const monthKey = d => d.slice(0, 7);
  const monthName = k => `${MON[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
  const gs = groupsSorted();
  const pct = (a, b) => b ? `${a >= b ? '+' : ''}${Math.round((a - b) / b * 100)}%` : 'n/a';
  const med = v => { if (!v.length) return 0; v = v.slice().sort((x, y) => x - y); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  const round = n => Math.round(n * 10) / 10;

  L.push('# My Fitness: health summary', '');
  const appS = all.filter(s => !s.imported), impS = all.filter(s => s.imported);
  L.push(`Exported ${fmtD(today)} from the My Fitness app. Covers ${fmtD(all[0].date)} to ${fmtD(all[all.length - 1].date)}: ${all.length} sessions.`, '');
  L.push(`- **Recorded in the app:** ${appS.length} session${appS.length === 1 ? '' : 's'}${appS.length ? ` (${fmtD(appS[0].date)} to ${fmtD(appS[appS.length - 1].date)})` : ''}. These are reliable and are the only ones used in the headline, the pain and skip counts and the month-by-month pain and skip columns.`);
  if (impS.length) L.push(`- **Imported from John's old Excel log:** ${impS.length} sessions (${fmtD(impS[0].date)} to ${fmtD(impS[impS.length - 1].date)}). That log was filled in inconsistently: notes were often copied forward from one session to the next, and dropped exercises (for example Pull Ups) stayed listed as skipped. They are kept for long-term trends in the per-exercise table and listed at the end under "Imported history".`);
  L.push('');

  L.push('## How to read this', '');
  L.push('- **Goal:** putting on weight and muscle, so more total work over time is the aim. Please also look for injury, pain or overuse patterns.');
  L.push(`- **Groups:** ${gs.map(g => `${g.name}${g.between ? ' (core work done between the other days; aim is to maintain, not increase)' : ''}`).join('; ')}. Each group has its own exercise list.`);
  const st = springTable();
  L.push(`- **Units:** kg = dumbbell or kettlebell weight. Springs = which of the four AeroPilates springs were on (1 and 4 blue, 2 and 3 yellow). Spring kg = the pull of those springs measured with a scale at full stretch on ${fmtD(st.date)} (blue/yellow: ${SPR_TYPES.map(([k, l]) => `${l} ${st[k][0]}/${st[k][1]} kg`).join(', ')}). It is an index for comparing sessions, not true lifted weight. Body weight exercises have no load. Timed exercises (for example Plank) are measured by how long each set was held, in seconds ("45 s") or minutes:seconds ("1:15").`);
  L.push('- **Reps:** arm exercises are recorded per arm as L and R. Exercises marked "per side" record one number that was done on EACH side. All totals below count both sides.');
  L.push('- **Total work** = reps × kg for weighted exercises, reps × spring kg for Pilates spring exercises, and reps only for body weight exercises. Timed exercises are kept apart: their seconds are never added to reps or total work, and in the per-exercise table their "work" is the time held per session.');
  L.push('- **Set results:** "15/15" = done 15, target 15. P = stopped because of pain, S = skipped, with the reason given. "extra" = a set added on the day beyond the plan; "bonus" = an optional extra set.');
  L.push('- **Tried while on hold:** an exercise that is on hold in the plan but John chose to do on the day (felt good). Recorded and counted like any other; it stays on hold in the plan unless the line says it was made active again (also in the Changes list). Column tried_on_hold = yes in the sets CSV.');
  L.push('- **Easy day** = a lighter day chosen at the start; shortfalls are not misses. **Readiness** = how ready John felt, 1 (flat) to 5 (great).');
  L.push('- **Source:** every session in the logs is marked "app" or "from Excel".');
  L.push('- **Companion files:** fitness-health-sets-DATE.csv (one row per set, per side for L and R) and fitness-health-sessions-DATE.csv (one row per session, plus one row per day off with day_type day_off or away) hold the same data for calculations, linked by session_id. Empty columns are things the app does not record yet.');
  L.push('- **How sets are done:** one weight per exercise for the whole session. Sets are taken to or close to failure, so later sets having fewer reps than the first is expected and is not a decline. Effort per set (reps in reserve) is not recorded; treat it as about 0 to 1. A heavier weight with fewer reps can look like less total work at first.');
  L.push('- **Days off:** a day John chose not to train is recorded with a reason (injury, sick, other activity such as a hike, rest/tired, other) and an optional note. "Skipped" = the workout that was due counted as used and the order moved on (for example a long hike on leg day, so no legs that day or the next). "Moved" = the same workout waited until the next day. **Away** = several days without equipment (holiday) or ill, one entry with a start and end date; workouts done while away are not logged one by one, the note may summarise them. Days with no session and no day off are ordinary rest days.');
  L.push('- **Pain recording:** low-level pain is normal for John during most exercises and is not logged, on purpose, to keep workouts quick. Only pain that gets worse or stops a set is recorded (set status pain, with where and what in the note). So the pain_ and dizzy columns in the sessions CSV are left empty, and a session with no pain marks means nothing out of the ordinary, not zero pain.');
  L.push('');

  // days off, one item per day (an away period gives one per day)
  const offDays = [];
  for (const d of liveDaysOff()) for (let x = d.from; x <= d.to; x = addDays(x, 1)) offDays.push({ date: x, rec: d });
  // ---- headline: last 4 weeks vs the 4 before
  const inWin = (s, a, b) => { const t = parseISO(s.date).getTime(); return t > now - a * DAY && t <= now - b * DAY; };
  const A = appS.filter(s => inWin(s, 28, -1)), B = appS.filter(s => inWin(s, 56, 28));
  const reps = ss => ss.reduce((n, s) => n + sessionReps(s), 0);
  const work = ss => ss.reduce((n, s) => n + s.entries.reduce((m, e) => m + (e.replaced || isTime(e) ? 0 : entryWork(e, exById(e.exId)).work), 0), 0);
  const heldS = ss => ss.reduce((n, s) => n + sessionHeld(s), 0);
  const painSets = ss => ss.reduce((n, s) => n + s.entries.reduce((m, e) => m + e.sets.filter(x => x.st === 'pain').length, 0), 0);
  const skipSets = ss => ss.reduce((n, s) => n + s.entries.reduce((m, e) => m + e.sets.filter(x => x.st === 'skip').length, 0), 0);
  L.push('## Headline: last 4 weeks compared with the 4 weeks before (app sessions only)', '');
  if (!B.length) L.push(`Not enough app data for a fair comparison yet: the app has ${A.length} session${A.length === 1 ? '' : 's'} in the last 4 weeks and none in the 4 weeks before. The comparison fills in as more sessions are recorded.`, '');
  L.push('| | Last 4 weeks | 4 weeks before | Change |', '|---|---|---|---|');
  L.push(`| Sessions | ${A.length} | ${B.length} | ${pct(A.length, B.length)} |`);
  for (const g of gs) { const a = A.filter(s => s.groupId === g.id).length, b = B.filter(s => s.groupId === g.id).length; L.push(`| ${md(g.name)} sessions | ${a} | ${b} | ${pct(a, b)} |`); }
  const grow = ss => ss.filter(s => { const g = groupById(s.groupId); return !(g && g.between); }), hold = ss => ss.filter(s => { const g = groupById(s.groupId); return g && g.between; });
  const gN = 'Growth', hN = gs.filter(g => g.between).map(g => g.short || g.name).join(' + ');
  L.push(`| **${md(gN)} (aim: grow)** total reps | ${reps(grow(A))} | ${reps(grow(B))} | ${pct(reps(grow(A)), reps(grow(B)))} |`);
  L.push(`| **${md(gN)} (aim: grow)** total work (reps × kg, weights and springs) | ${Math.round(work(grow(A)))} | ${Math.round(work(grow(B)))} | ${pct(work(grow(A)), work(grow(B)))} |`);
  if (hN) {
    L.push(`| **${md(hN)} (aim: hold steady)** total reps | ${reps(hold(A))} | ${reps(hold(B))} | ${pct(reps(hold(A)), reps(hold(B)))} |`);
    L.push(`| **${md(hN)} (aim: hold steady)** total work | ${Math.round(work(hold(A)))} | ${Math.round(work(hold(B)))} | ${pct(work(hold(A)), work(hold(B)))} |`);
  }
  if (heldS(all)) L.push(`| Time held (timed exercises, all groups) | ${durText(heldS(A))} | ${durText(heldS(B))} | ${pct(heldS(A), heldS(B))} |`);
  L.push(`| Easy days | ${A.filter(s => s.easy).length} | ${B.filter(s => s.easy).length} | |`);
  L.push(`| Days off (recorded, incl. away) | ${offDays.filter(o => inWin(o, 28, -1)).length} | ${offDays.filter(o => inWin(o, 56, 28)).length} | |`);
  const rd = ss => { const v = ss.filter(s => s.readiness).map(s => s.readiness); return v.length ? round(v.reduce((a, b) => a + b, 0) / v.length) : '–'; };
  L.push(`| Average readiness (1 to 5) | ${rd(A)} | ${rd(B)} | |`);
  L.push(`| Sets stopped for pain | ${painSets(A)} | ${painSets(B)} | |`);
  L.push(`| Sets skipped | ${skipSets(A)} | ${skipSets(B)} | |`, '');
  L.push(`"Growth" = ${md(gs.filter(g => !g.between).map(g => g.name).join(' and '))} together. Core work and the growth work are kept apart on purpose: the core group only needs to hold steady, so its numbers are not added into the growth totals.`, '');

  // ---- per exercise progression
  const { sections, rest } = progressList();
  L.push('## Are you doing more? Each exercise', '');
  L.push('Verdict = middle (median) total work per session in the last 4 weeks against the 4 weeks before, Easy days left out. "Up" is more than +5%, "down a little" -5 to -15%, "down" below -15%. Core work only needs to hold. "n = 3 vs 2" = how many sessions (Easy days left out) each side of the comparison is based on; with n of 1 or 2, treat the verdict as a hint, not a trend.', '');
  const months = [...new Set(all.map(s => monthKey(s.date)))];
  const recentMonths = months.slice(-6);
  L.push(`| Exercise | Group | First record | Latest | Load then → now | Median work per session by month (${recentMonths.map(monthName).join(', ')}) | Verdict |`);
  L.push('|---|---|---|---|---|---|---|');
  const rowFor = (ex, g, it) => {
    const ser = seriesFor(ex.id);
    if (!ser.length) return;
    const f = ser[0], l = ser[ser.length - 1];
    const load = e => e.measure === 'kg' ? (e.weight != null ? fmtNum(e.weight) + ' kg' : '?') : e.measure === 'springs' ? sprText(e) : isTime(e) ? 'timed hold' : 'body weight';
    const sets = p => p.e.sets.filter(x => x.st === 'done').map(x => setText(x, p.e.sides, isTime(p.e))).join(' / ');
    const byM = recentMonths.map(k => { const v = ser.filter(p => monthKey(p.date) === k && !p.easy).map(p => p.work); return v.length ? (isTime(ex) ? durText(med(v)) : fmtNum(round(med(v)))) : '–'; }).join(', ');
    const planWork = it && g && g.between ? it.targets.reduce((a, b) => a + b, 0) * (ex.sides === 'lr' || exPerSide(ex) ? 2 : 1) * (ex.measure === 'kg' && it.weight ? it.weight : 1) : 0;
    const v = verdict(ser, g && g.between, planWork);
    L.push(`| ${md(ex.name)}${ex.status !== 'active' ? ` (${ex.status === 'retired' ? 'retired' : 'on hold'})` : ''} | ${md(g ? g.name : 'other')} | ${shortDate(f.date)} ${f.date.slice(0, 4)}: ${md(sets(f))} | ${shortDate(l.date)}: ${md(sets(l))} | ${md(load(f.e))} → ${md(load(l.e))} | ${byM} | ${md(v.txt.replace(/[↗↘→✓]\s?/g, ''))}${v.ch != null ? ` (${pct(1 + v.ch, 1)})` : ''}${v.nA != null ? `, n = ${v.nA} vs ${v.nB}` : ''} |`);
  };
  for (const sec of sections) for (const { ex, it } of sec.items) rowFor(ex, sec.g, it);
  for (const ex of rest) rowFor(ex, null, null);
  L.push('');

  // ---- changes
  const ch = [];
  for (const ex of db.exercises) for (const m of markersFor(seriesFor(ex.id), ex.id)) ch.push({ date: m.date, txt: `${ex.name}: ${m.txt}` });
  for (const c of db.changes) if (c.what === 'status' || c.what === 'added') ch.push({ date: c.date, txt: `${c.name || (exById(c.exId) || {}).name || 'Exercise'}: ${c.what === 'added' ? 'added to ' + c.to : c.from + ' → ' + c.to}${c.reason ? ' (why: ' + c.reason + ')' : ''}` });
  ch.sort((a, b) => a.date < b.date ? -1 : 1);
  if (ch.length) {
    L.push('## Changes to weights, springs, targets and exercises', '');
    for (const c of ch) L.push(`- ${fmtD(c.date)}: ${md(c.txt)}`);
    L.push('');
  }

  // ---- pain, skips, stops
  L.push('## Pain, skips and stops (app sessions, oldest first)', '');
  L.push('| Date | Group | Exercise | What happened | Reason | Note |', '|---|---|---|---|---|---|');
  let nIss = 0;
  const PAINRX = /pain|sore|hurt|back|shoulder|knee|elbow|wrist|neck|hip|injur|strain|twinge|ache|dizz|stiff/i;
  for (const s of appS) {
    if (s.note && PAINRX.test(s.note)) { nIss++; L.push(`| ${fmtD(s.date)} | ${md(s.groupName)} | (whole session) | Session note | | ${md(s.note)} |`); }
    for (const e of s.entries) {
    const what = [];
    e.sets.forEach((x, k) => { if (x.st === 'pain' || x.st === 'skip') what.push(`${x.st === 'pain' ? 'Pain' : 'Skipped'} set ${k + 1}`); });
    if (e.notToday) what.push('Not done today (optional exercise)');
    if (e.replaced) what.push('Did Pilates instead');
    const why = [...new Set(e.sets.map(x => x.why).filter(Boolean))].map(w => (REASONS.find(r => r[0] === w) || [0, w])[1]).join(', ');
    const painNote = e.note && PAINRX.test(e.note);
    if (!what.length && !painNote) continue;
    nIss++;
    L.push(`| ${fmtD(s.date)} | ${md(s.groupName)} | ${md(e.name)} | ${md(what.join('; ') || 'Completed, note only')} | ${md(why)} | ${md(e.note || '')} |`);
  } }
  if (!nIss) L.push('| | | | none recorded in the app yet | | |');
  L.push('', 'Notes on completed exercises are listed here when they mention pain or a body part; every note is also in the full log. Pain and skips from the Excel period are not counted here; they can be read in "Imported history".');
  const onHold = [];
  for (const g of gs) for (const v of g.variations) for (const it of v.items) if (it.hold) { const ex = exById(it.exId); if (ex && ex.status !== 'retired') onHold.push(`${ex.name} (${g.name})`); }
  const retired = db.exercises.filter(e => e.status === 'retired').map(e => e.name);
  L.push('');
  if (onHold.length) L.push(`**On hold now:** ${md([...new Set(onHold)].join(', '))}.`, '');
  if (retired.length) L.push(`**Retired (stopped for good):** ${md(retired.join(', '))}.`, '');

  // ---- days off and away
  L.push('## Days off and away (oldest first)', '');
  const dl = liveDaysOff().sort((a, b) => a.from < b.from ? -1 : 1);
  if (!dl.length) L.push('None recorded yet. Days off can be recorded from version 4.2 of the app (December 2026); earlier gaps are simply rest days or unknown.', '');
  else {
    L.push('| Date | Type | Days | Workout that was due | What happened to it | Reason | Note |', '|---|---|---|---|---|---|---|');
    for (const d of dl) {
      const g = groupById(d.groupId);
      L.push(`| ${d.kind === 'away' ? `${fmtD(d.from)} to ${fmtD(d.to)}` : fmtD(d.from)} | ${d.kind === 'away' ? 'Away' : 'Day off'} | ${doDays(d)} | ${d.kind === 'away' ? '' : md(g ? g.name : '')} | ${d.kind === 'away' ? 'order waited' : d.choice === 'skip' ? 'skipped (order moved on)' : 'moved to the next day'} | ${md(doReason(d))} | ${md(d.note || '')} |`);
    }
    const by = {}; for (const o of offDays) { const r = doReason(o.rec); by[r] = (by[r] || 0) + 1; }
    L.push('', `**Total:** ${offDays.length} day${offDays.length === 1 ? '' : 's'} off (${Object.entries(by).map(([k, n]) => `${k.toLowerCase()} ${n}`).join(', ')}).`, '');
  }

  // ---- monthly overview
  // ---- week by week (last 12 weeks, Monday to Sunday)
  const wkStart = d => { const t = parseISO(d); t.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return t; };
  const thisMon = wkStart(isoDate());
  L.push('## Week by week (last 12 weeks, Monday to Sunday, newest first)', '');
  L.push('Pain and skipped sets count app sessions only ("–" = all sessions that week came from Excel).', '');
  L.push(`| Week starting | Source | Sessions | ${gs.map(g => md(g.short || g.name)).join(' | ')} | ${md(gN)} reps | ${md(gN)} work | ${hN ? md(hN) + ' reps | ' : ''}Easy days | Days off | Pain sets | Skipped sets |`);
  L.push('|' + '---|'.repeat(gs.length + 9 + (hN ? 1 : 0)));
  for (let w = 0; w < 12; w++) {
    const st0 = new Date(thisMon); st0.setDate(st0.getDate() - 7 * w);
    const en0 = new Date(st0); en0.setDate(en0.getDate() + 7);
    const ss = all.filter(s => { const t = parseISO(s.date); return t >= st0 && t < en0; });
    const ap = ss.filter(s => !s.imported), nImp = ss.length - ap.length;
    const src = !ss.length ? '–' : !nImp ? 'app' : !ap.length ? 'Excel' : `${ap.length} app, ${nImp} Excel`;
    const lbl = `${st0.getDate()} ${MON[st0.getMonth()]} ${st0.getFullYear()}`;
    L.push(`| ${lbl}${w === 0 ? ' (this week, so far)' : ''} | ${src} | ${ss.length} | ${gs.map(g => ss.filter(s => s.groupId === g.id).length).join(' | ')} | ${reps(grow(ss))} | ${Math.round(work(grow(ss)))} | ${hN ? reps(hold(ss)) + ' | ' : ''}${ss.filter(s => s.easy).length} | ${offDays.filter(o => { const t = parseISO(o.date); return t >= st0 && t < en0; }).length} | ${ap.length ? painSets(ap) : '–'} | ${ap.length ? skipSets(ap) : '–'} |`);
  }
  L.push('');

  L.push('## Month by month', '');
  L.push('Pain and skipped sets count app sessions only ("–" = all sessions that month came from Excel).', '');
  L.push(`| Month | Source | Sessions | ${gs.map(g => md(g.short || g.name)).join(' | ')} | Easy days | Days off | Avg readiness | Total reps | Pain sets | Skipped sets | Longest gap (days) |`);
  L.push('|' + '---|'.repeat(gs.length + 10));
  for (const k of months) {
    const ss = all.filter(s => monthKey(s.date) === k);
    let gap = 0; const ds = [...new Set(ss.map(s => s.date))];
    for (let i = 1; i < ds.length; i++) gap = Math.max(gap, daysBetween(ds[i - 1], ds[i]));
    const ap = ss.filter(s => !s.imported), nImp = ss.length - ap.length;
    const src = !nImp ? 'app' : !ap.length ? 'Excel' : `${ap.length} app, ${nImp} Excel`;
    L.push(`| ${monthName(k)} | ${src} | ${ss.length} | ${gs.map(g => ss.filter(s => s.groupId === g.id).length).join(' | ')} | ${ss.filter(s => s.easy).length} | ${offDays.filter(o => monthKey(o.date) === k).length} | ${rd(ss)} | ${reps(ss)} | ${ap.length ? painSets(ap) : '–'} | ${ap.length ? skipSets(ap) : '–'} | ${gap || '–'} |`);
  }
  L.push('');

  // ---- full log
  const logSession = s => {
    const c = sessionCounts(s);
    L.push(`### ${fmtD(s.date)} · ${md(s.groupName)}${s.imported ? '' : ` (${md(s.variationName)})`} · ${s.imported ? 'from Excel' : 'app'}${s.readiness ? ` · readiness ${s.readiness}/5` : ''}${s.easy ? ' · Easy day' : ''} · ${c.done} of ${c.total} done · ${sessionReps(s)} reps${sessionHeld(s) ? ` · ${durText(sessionHeld(s))} held` : ''}`);
    if (s.note) L.push(`- **Session note:** ${md(s.note)}`);
    for (const e of s.entries) {
      const ex = exById(e.exId);
      if (e.hold) continue;
      const ld = e.measure === 'springs' ? sprText(e) : loadText(e);
      let body;
      if (e.replaced) body = 'did Pilates instead';
      else if (e.notToday) body = 'not today';
      else if (!e.sets.some(x => x.st)) body = 'not done';
      else body = e.sets.filter(x => x.st || !x.b).map(x => {
        if (x.st === 'pain' || x.st === 'skip') { const w = (REASONS.find(r => r[0] === x.why) || [0, ''])[1]; return `${x.st === 'pain' ? 'P' : 'S'}${w ? ' (' + w.toLowerCase() + ')' : ''}`; }
        if (x.v == null) return '–';
        const val = setText({ v: x.v, r: x.r }, e.sides, isTime(e));
        return val + (x.t != null && !x.b ? '/' + (isTime(e) ? durText(x.t) : x.t) : '') + (x.b ? ' bonus' : '') + (x.x ? ' extra' : '');
      }).join(', ') + (e.sides !== 'lr' && exPerSide(ex) ? ' (each side)' : '');
      const eff = e.effort ? ` · felt ${(EFFORTS.find(x => x[0] === e.effort) || [0, ''])[1].toLowerCase()}` : '';
      const tried = e.tried ? ` (tried while on hold${e.madeActive ? ', then made active again' : ''})` : '';
      L.push(`- ${md(e.name)}${tried}${ld ? ', ' + md(ld) : ''}: ${md(body)}${eff}${e.note ? ` · ${s.imported ? 'Excel note' : 'note'}: ${md(e.note)}` : ''}`);
    }
    L.push('');
  };
  L.push('## Full log: app sessions (newest first)', '');
  L.push('Each line: exercise, load, then sets as done/target. L and R per arm. "each side" = number done on each side.', '');
  if (!appS.length) L.push('No sessions recorded in the app yet.', '');
  appS.slice().reverse().forEach(logSession);
  if (impS.length) {
    L.push(`## Imported history (from Excel, ${fmtD(impS[0].date)} to ${fmtD(impS[impS.length - 1].date)}, newest first)`, '');
    L.push('For reference only. Excel notes were often copied forward from earlier sessions, so a note may not describe the day it sits under. Skipped sets include exercises that had already been dropped.', '');
    impS.slice().reverse().forEach(logSession);
  }
  return L.join('\n');
}
function csvText(rows) {
  const q = v => { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  return rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
}
const hhmm = ms => { if (!ms) return ''; const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
function healthCsvSets() {
  const head = ['date', 'session_id', 'source', 'group', 'exercise', 'set', 'side', 'load_kg', 'springs', 'resistance_profile', 'resistance_kg', 'reps_done', 'reps_target', 'rir', 'status', 'reason', 'note', 'set_type', 'tried_on_hold', 'seconds_held', 'seconds_target'];
  const rows = [head];
  for (const s of liveSessions().sort(sessionSort)) {
    const src = s.imported ? 'excel' : 'app';
    for (const e of s.entries) {
      const ex = exById(e.exId);
      const base = [s.date, s.id, src, s.groupName, e.name];
      const load = e.measure === 'kg' ? (e.weight ?? '') : '', spr = e.measure === 'springs' ? (e.springs || []).join(' ') : '';
      const sprType = e.measure === 'springs' && ex && ex.springType ? (SPR_TYPES.find(x => x[0] === ex.springType) || [0, ''])[1] : '';
      const sprKg = e.measure === 'springs' ? springKg(e.springs, ex && ex.springType) ?? '' : '';
      const whole = st => rows.push([...base, '', '', load, spr, sprType, sprKg, '', '', '', st, '', e.note || '', '', '', '', '']);
      if (e.hold) { whole('on_hold'); continue; }
      if (e.replaced) { whole('substituted'); continue; }
      if (e.notToday) { whole('not_today'); continue; }
      let n = 0, noteOnce = false;          // the exercise note goes on its first row only
      e.sets.forEach(x => {
        if (x.b && !x.st && x.v == null) return;            // empty bonus set: never a miss
        n++;
        const status = x.st === 'done' ? 'done' : x.st === 'pain' ? 'pain' : x.st === 'skip' ? 'skipped' : 'not_done';
        const reason = x.why ? (REASONS.find(r => r[0] === x.why) || [0, x.why])[1].toLowerCase() : '';
        const type = x.b ? 'bonus' : x.x ? 'extra' : 'normal';
        const tm = isTime(e), got = v => status === 'done' ? v ?? '' : '', goal = x.b ? '' : x.t ?? '';
        const row = (side, v) => { rows.push([...base, n, side, load, spr, sprType, sprKg, tm ? '' : got(v), tm ? '' : goal, '', status, reason, noteOnce ? '' : e.note || '', type, e.tried ? 'yes' : '', tm ? got(v) : '', tm ? goal : '']); noteOnce = true; };
        if (e.sides === 'lr' && (x.r != null || x.st !== 'done')) { row('L', x.v); row('R', x.r); }
        else if (e.sides === 'lr') row('each arm', x.v);       // old Excel: one number = each arm
        else if (exPerSide(ex)) row('each side', x.v);
        else row('', x.v);
      });
    }
  }
  return csvText(rows);
}
function healthCsvSessions() {
  const head = ['date', 'session_id', 'source', 'start_time', 'readiness', 'easy_day', 'pain_L_elbow', 'pain_R_elbow', 'pain_L_wrist', 'pain_R_wrist', 'pain_low_back', 'pain_neck', 'dizzy', 'session_note', 'group', 'variation', 'total_reps', 'day_type', 'day_off_reason', 'day_off_workout', 'seconds_held'];
  const rows = [];
  for (const s of liveSessions().sort(sessionSort))
    rows.push([s.date, s.id, s.imported ? 'excel' : 'app', s.imported ? '' : hhmm(s.startedAt), s.readiness ?? '', s.easy ? 'yes' : 'no', '', '', '', '', '', '', '', s.note || '', s.groupName, s.variationName, sessionReps(s), 'workout', '', '', sessionHeld(s) || '']);
  // days off: one row per day (an away period gives one row for each day), linked by session_id = the day-off id
  for (const d of liveDaysOff()) {
    const g = groupById(d.groupId);
    for (let x = d.from; x <= d.to; x = addDays(x, 1))
      rows.push([x, d.id, 'app', '', '', '', '', '', '', '', '', '', '', d.note || '', d.kind === 'day' && g ? g.name : '', '', '', d.kind === 'away' ? 'away' : 'day_off', doReason(d).toLowerCase(), d.kind === 'away' ? 'order waited' : d.choice === 'skip' ? 'skipped' : 'moved', '']);
  }
  rows.sort((a, b) => a[0] === b[0] ? 0 : a[0] < b[0] ? -1 : 1);
  return csvText([head].concat(rows));
}
async function healthExport() {
  const txt = healthMarkdown();
  if (!txt) { toast('Nothing to export yet'); return; }
  const d = isoDate();
  const files = [
    [`fitness-health-summary-${d}.md`, new Blob([txt], { type: 'text/markdown' })],
    [`fitness-health-sets-${d}.csv`, new Blob([healthCsvSets()], { type: 'text/csv' })],
    [`fitness-health-sessions-${d}.csv`, new Blob([healthCsvSessions()], { type: 'text/csv' })]];
  if (window.showDirectoryPicker) {          // Edge and Chrome: choose the folder once, all three go in it
    try {
      const dir = await showDirectoryPicker({ id: 'health', mode: 'readwrite' });
      for (const [name, blob] of files) { const h = await dir.getFileHandle(name, { create: true }); const w = await h.createWritable(); await w.write(blob); await w.close(); }
      toast('Saved 3 files: the summary and two spreadsheets. Upload all three to your health project.'); return;
    } catch (e) { if (e.name === 'AbortError') return; }
  }
  for (const [name, blob] of files) {        // Brave and Safari: three downloads
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    await new Promise(r => setTimeout(r, 400));
  }
  toast('3 files downloaded: the summary and two spreadsheets. Upload all three to your health project.');
}

/* ================= Export to Excel (.xlsx, no outside libraries) ================= */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zip(files) {
  const enc = new TextEncoder(); const parts = []; const central = []; let off = 0;
  for (const [name, text] of files) {
    const nb = enc.encode(name), data = enc.encode(text), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nb.length, true);
    parts.push(new Uint8Array(h.buffer), nb, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nb);
    off += 30 + nb.length + data.length;
  }
  const cs = central.reduce((a, b) => a + b.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function xlsx(rows) {
  const x = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const col = n => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const sheet = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    if (v == null || v === '') return '';
    const ref = col(ci) + (ri + 1);
    const st = ri === 0 ? ' s="1"' : '';
    return typeof v === 'number' ? `<c r="${ref}"${st}><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${x(v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="History" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="12" customWidth="1"/><col min="2" max="3" width="18" customWidth="1"/><col min="6" max="6" width="38" customWidth="1"/><col min="7" max="8" width="12" customWidth="1"/></cols><sheetData>${sheet}</sheetData></worksheet>`]
  ]);
}
function exportXlsx() {
  const max = Math.max(4, ...liveSessions().flatMap(s => s.entries.map(e => e.sets.length)));
  const head = ['Date', 'Group', 'Variation', 'Readiness', 'Easy day', 'Exercise', 'Weight', 'Springs', 'Targets'];
  for (let i = 1; i <= max; i++) head.push(`Set ${i}`);
  head.push('Reasons', 'Effort', 'Status', 'Note');
  const rows = [head];
  for (const s of liveSessions().sort(sessionSort)) {
    for (const e of s.entries) {
      const r = [s.date, s.groupName, s.variationName, s.readiness ?? '', s.easy ? 'yes' : '', e.name,
        e.measure === 'kg' ? (e.weightText || e.weight) : e.measure === 'bw' ? 'BW' : isTime(e) ? 'time held' : '', e.measure === 'springs' ? (e.springs || []).join(' ') : '',
        e.sets.filter(x => !x.b).map(x => isTime(e) && x.t != null ? durText(x.t) : x.t ?? '').join(isTime(e) ? ' / ' : '-')];
      for (let i = 0; i < max; i++) {
        const x = e.sets[i];
        if (!x) { r.push(''); continue; }
        const t = setText(x, e.sides, isTime(e));
        r.push(t === '-' ? '' : /^\d+(\.\d+)?$/.test(t) ? Number(t) : (!isTime(e) && e.sides === 'lr' && x.r != null && x.st === 'done' ? `L${fmtNum(x.v)} R${fmtNum(x.r)}` : t));
      }
      r.push([...new Set(e.sets.map(x => x.why).filter(Boolean))].join(', '), (EFFORTS.find(x => x[0] === e.effort) || [0, ''])[1],
        e.hold ? 'on hold' : e.notToday ? 'not today' : e.replaced ? 'did Pilates instead' : e.tried ? 'tried while on hold' : '', e.note || '');
      rows.push(r);
    }
  }
  saveFile(`fitness-history-${isoDate()}.xlsx`, xlsx(rows), [{ description: 'Excel workbook', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }]);
}

/* ================= modal / toast ================= */
function modal(html) { const m = $('#modal'); m.innerHTML = `<div class="modal">${html}</div>`; m.hidden = false; }
function closeModal() { const m = $('#modal'); m.hidden = true; m.innerHTML = ''; }
let toastT = null, undoFn = null;
function toast(msg, undo) {
  const t = $('#toast'); undoFn = undo || null;
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button data-act="undo">Undo</button>' : ''}`;
  t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; undoFn = null; }, undo ? 8000 : 3000);
}
function ask(title, text, okLabel, fn, danger) {
  ui.askFn = fn;
  modal(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><div class="actions"><button class="btn" data-act="closeModal">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-act="askOk">${esc(okLabel)}</button></div>`);
}
/* like ask(), with an optional one-line reason that goes into the change log and the health export (4.1) */
function reasonAsk(title, text, okLabel, fn) {
  ui.askFn = () => fn(($('#reasonIn') || {}).value ? $('#reasonIn').value.trim() : '');
  modal(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p>
    <div class="field"><label for="reasonIn">Why? <span class="muted">(optional, one line, e.g. left elbow flaring)</span></label><input type="text" id="reasonIn" maxlength="160" placeholder="Leave blank to skip"></div>
    <div class="actions"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="askOk">${esc(okLabel)}</button></div>`);
  setTimeout(() => $('#reasonIn') && $('#reasonIn').focus(), 30);
}
function prompt2(title, label, value, fn) {
  ui.askFn = () => fn($('#p2').value.trim());
  modal(`<h2>${esc(title)}</h2><div class="field"><label>${esc(label)}</label><input type="text" id="p2" value="${esc(value || '')}"></div>
    <div class="actions"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="askOk">OK</button></div>`);
  setTimeout(() => $('#p2') && $('#p2').focus(), 30);
}

/* ================= actions ================= */
const A = {
  closeModal, undo() { if (undoFn) { undoFn(); undoFn = null; $('#toast').hidden = true; } },
  askOk() {
    // read the box's fields before clearing it (fixes Add exercise, New variation, Rename, New group)
    const f = ui.askFn; ui.askFn = null; const m = $('#modal'); m.hidden = true;
    try { if (f) f(); } finally { if (m.hidden) m.innerHTML = ''; }
  },
  start(b) { startFlow(b.dataset.g); },
  pickGroup(b) { startFlow(b.dataset.g); },
  switchVar(b) {
    const g = groupById(b.dataset.g);
    modal(`<h2>Choose a variation</h2><div class="ex-list">${g.variations.map(v => `<button class="ex-row" data-act="setVar" data-g="${g.id}" data-v="${v.id}"><span class="nm">${esc(v.name)}</span><span class="sm">${visibleItems(v).filter(i => !i.hold).length} exercises</span></button>`).join('')}</div>
      <div class="actions"><button class="btn" data-act="closeModal">Cancel</button></div>`);
  },
  setVar(b) { const g = groupById(b.dataset.g); g.lastVariation = b.dataset.v; g.updated = nowISO(); save(); closeModal(); render(); },
  ready(b) { begin(b.dataset.g, Number(b.dataset.n)); },
  startNoReady(b) { begin(b.dataset.g, null); },
  resume() { ui.page = 'workout'; if (ui.open < 0) ui.open = firstOpen(db.current); render(); },
  startEmpty() {
    const mk = (id, name, short, color, between, order) => ({ id, name, short, color, between, order, updated: nowISO(), lastVariation: id + '-1',
      variations: [{ id: id + '-1', name: 'Standard', updated: nowISO(), items: [] }] });
    db.groups = [mk('core', 'Core-Abs', 'Core-Abs', SWATCHES[0], true, 1), mk('ub', 'Upper Body', 'Upper Body', SWATCHES[1], false, 2), mk('legs', 'Legs + Upper Body', 'Legs + UB', SWATCHES[2], false, 3)];
    save(); go('exercises');
  },
  openEx(b) { ui.open = Number(b.dataset.i); ui.skipMenu = null; ui.wEdit = null; ui.noteEdit = null; render(); },
  fold() { ui.open = -1; ui.skipMenu = null; ui.wEdit = null; ui.noteEdit = null; render(); },
  readyPick() { readyPickModal(); },
  readySet(b) { const s = W(); if (!s) return; const n = Number(b.dataset.n); s.readiness = n || null; touch(s); closeModal(); render(); },
  toggleEasy() { const s = W(); s.easy = !s.easy; touch(s); render(); },
  timer(b) { startTimer(Number(b.dataset.sec)); },
  stopTimer() { stopTimer(); },
  resetTimer() { stopTimer(); },
  addSet(b) {
    const s = W(), i = Number(b.dataset.i), e = s.entries[i];
    const req = entryRequired(e), last = req[req.length - 1];
    const ns = { t: last ? last.t : null, v: null, r: null, st: null, why: null, x: true };
    const bi = e.sets.findIndex(x => x.b);
    if (bi >= 0) e.sets.splice(bi, 0, ns); else e.sets.push(ns);
    ui.open = i; touch(s); render();
  },
  removeSet(b) {
    const s = W(), i = Number(b.dataset.i), k = Number(b.dataset.k), e = s.entries[i];
    const st = e.sets[k]; if (!st || !st.x) return;
    e.sets.splice(k, 1); touch(s); render();
    toast('Extra set removed', () => { e.sets.splice(k, 0, st); touch(s); ui.open = i; render(); });
  },
  noteEdit(b) { ui.noteEdit = Number(b.dataset.i); render(); setTimeout(() => { const n = $('#noteIn'); if (n) { n.focus(); n.select(); } }, 20); },
  noteCancel() { ui.noteEdit = null; render(); },
  noteSave(b) {
    const s = W(), i = b ? Number(b.dataset.i) : ui.noteEdit, e = s.entries[i];
    const v = ($('#noteIn') || {}).value; e.note = (v || '').trim() || undefined;
    if (!e.note) delete e.note;
    ui.noteEdit = null; touch(s); render();
  },
  pm(b) {
    const s = W(), e = s.entries[b.dataset.i], st = e.sets[b.dataset.k], side = b.dataset.side;
    const cur = st[side] ?? st.t ?? 0;
    st[side] = Math.max(0, Number(cur) + Number(b.dataset.d));
    touch(s); render();
  },
  setDone(b) {
    const s = W(), i = Number(b.dataset.i), e = s.entries[i], st = e.sets[b.dataset.k];
    if (st.st === 'done') { st.st = null; touch(s); render(); return; }
    if (st.v == null) { if (st.t == null) { toast('Type the number first'); return; } st.v = st.t; }
    if (e.sides === 'lr' && st.r == null) st.r = st.t ?? st.v;
    st.st = 'done'; st.why = null;
    touch(s); afterSetChange(s, i); render();
  },
  skipMenu(b) { ui.skipMenu = { i: Number(b.dataset.i), k: Number(b.dataset.k), kind: null }; render(); },
  skipCancel() { ui.skipMenu = null; render(); },
  skipKind(b) { ui.skipMenu.kind = b.dataset.kind; render(); },
  skipWhy(b) {
    const s = W(), m = ui.skipMenu, e = s.entries[m.i], st = e.sets[m.k];
    st.st = m.kind; st.why = b.dataset.why; st.v = null; st.r = null;
    ui.skipMenu = null; touch(s); afterSetChange(s, m.i); render();
  },
  unskip(b) { const s = W(), st = s.entries[b.dataset.i].sets[b.dataset.k]; st.st = null; st.why = null; touch(s); render(); },
  effort(b) { const s = W(), i = Number(b.dataset.i); s.entries[i].effort = b.dataset.k; touch(s); moveNext(s, i); render(); },
  next(b) { const s = W(); moveNext(s, Number(b.dataset.i)); render(); },
  tryHold(b) { const s = W(), i = Number(b.dataset.i), e = s.entries[i]; e.hold = false; e.tried = true; ui.open = i; touch(s); render(); },
  backHold(b) {
    const s = W(), i = Number(b.dataset.i), e = s.entries[i];
    e.hold = true; delete e.tried; delete e.madeActive; ui.open = firstOpen(s); touch(s); render();
  },
  makeActive(b) {
    const s = W(), i = Number(b.dataset.i), e = s.entries[i], p = planItem(s, e);
    if (!p) return;
    setPlanHold(p, false, e.name, 'felt good when tried in a workout');
    e.madeActive = true; touch(s); save(); render();
    toast(`${e.name} is active again from the next workout`, () => {
      p.it.hold = false; setPlanHold(p, true, e.name, 'undo'); e.madeActive = false; touch(s); save(); render();
    });
  },
  notToday(b) { const s = W(), i = Number(b.dataset.i); s.entries[i].notToday = true; touch(s); moveNext(s, i); render(); toast('Marked "Not today"', () => { s.entries[i].notToday = false; touch(s); ui.open = i; render(); }); },
  allPlanned() {
    const s = W();
    for (const e of s.entries) {
      if (e.hold || e.notToday) continue;
      for (const st of entryRequired(e)) if (!st.st) { if (st.v == null) st.v = st.t; if (e.sides === 'lr' && st.r == null) st.r = st.t; st.st = 'done'; }
    }
    ui.open = -1; touch(s); render(); toast('All ticked. Open any exercise to change it.');
  },
  wEdit(b) { ui.wEdit = ui.wEdit === Number(b.dataset.i) ? null : Number(b.dataset.i); render(); setTimeout(() => $('#wInput') && $('#wInput').focus(), 20); },
  wStep(b) { const inp = $('#wInput'); inp.value = fmtNum(Math.max(0, (Number(inp.value) || 0) + Number(b.dataset.d))); },
  wCancel() { ui.wEdit = null; render(); },
  wSave(b) {
    const s = W(), e = s.entries[b.dataset.i];
    const raw = $('#wInput').value; const w = raw === '' ? null : Number(raw);
    const old = e.weight; e.weight = w; delete e.weightText;
    if (b.dataset.keep === '1') rememberItem(s, e, 'weight', fmtNum(old), fmtNum(w), it => { it.weight = w; });
    ui.wEdit = null; touch(s); render();
  },
  spring(b) {
    const s = W(), e = s.entries[b.dataset.i], n = Number(b.dataset.n);
    const old = (e.springs || []).join(' ');
    e.springs = e.springs.includes(n) ? e.springs.filter(x => x !== n) : [...e.springs, n].sort();
    if (!ui.editDraft) rememberItem(s, e, 'springs', old, e.springs.join(' '), it => { it.springs = e.springs.slice(); });
    touch(s); render();
  },
  finish() {
    const s = db.current;
    const left = s.entries.filter(e => !entryComplete(e)).length;
    if (left) ask('Finish now?', `${left} exercise${left > 1 ? 's are' : ' is'} not recorded yet. They will be saved as not done.`, 'Finish anyway', finishWorkout);
    else finishWorkout();
  },
  cancelWorkout() { ask('Cancel this workout?', 'Nothing from this workout will be saved.', 'Cancel workout', () => { db.current = null; stopTimer(true); save(); go('today'); }, true); },
  applySugg(b) {
    const g = groupById(b.dataset.g), v = g.variations.find(x => x.id === b.dataset.v), it = v.items.find(x => x.exId === b.dataset.ex), ex = exById(it.exId);
    const base = { groupId: g.id, variationId: v.id, exId: ex.id, name: ex.name };
    if (b.dataset.kind === 'w') { logChange(Object.assign({ what: 'weight', from: fmtNum(it.weight), to: fmtNum(it.weight + 2.5) }, base)); it.weight += 2.5; }
    else { const tm = isTime(ex), add = (b.dataset.kind === 'r1' ? 1 : 2) * (tm ? 5 : 1); const old = tgText(it.targets, tm); it.targets[0] += add; logChange(Object.assign({ what: 'targets', from: old, to: tgText(it.targets, tm) }, base)); }
    g.updated = nowISO(); save();
    b.parentElement.innerHTML = '<span class="v-on">✓ Changed for next time</span>';
  },
  // progress
  pEx(b) { ui.pEx = b.dataset.ex; render(); },
  hdFold(b) {
    const f = db.settings.fold = db.settings.fold || {}; const sc = f[b.dataset.scope] = f[b.dataset.scope] || {};
    sc[b.dataset.key] = !folded(b.dataset.scope, b.dataset.key, b.dataset.def === '1'); flush(); render();
  },
  foldAll(b) {
    const f = db.settings.fold = db.settings.fold || {}; const sc = f[b.dataset.scope] = {};
    document.querySelectorAll(`.hd[data-scope="${b.dataset.scope}"]`).forEach(h => { sc[h.dataset.key] = b.dataset.v === '1'; });
    flush(); render();
  },
  pLR() { ui.pLR = !ui.pLR; render(); },
  pOpenSession(b) { ui.hOpen = b.dataset.id; ui.page = 'history'; render(); $('#main').scrollTop = 0; },
  // history
  hFilter(b) { ui.hFilter = b.dataset.g; render(); },
  hOpen(b) { ui.hOpen = b.dataset.id; render(); $('#main').scrollTop = 0; },
  hBack() { ui.hOpen = null; render(); },
  hDelete(b) {
    const s = db.sessions.find(x => x.id === b.dataset.id);
    s.deleted = true; s.updated = nowISO(); save(); ui.hOpen = null; render();
    toast(`Deleted ${s.groupName}, ${fmtDate(s.date)}`, () => { s.deleted = false; s.updated = nowISO(); save(); render(); });
  },
  hEdit(b) {
    if (db.current) { toast('Finish or cancel the workout in progress first'); return; }
    ui.editDraft = clone(db.sessions.find(x => x.id === b.dataset.id));
    ui.open = -1; ui.page = 'workout'; render(); $('#main').scrollTop = 0;
  },
  saveEdit() {
    const d = ui.editDraft; d.updated = nowISO();
    const i = db.sessions.findIndex(x => x.id === d.id); db.sessions[i] = d;
    ui.editDraft = null; ui.hOpen = d.id; save(); go('history'); toast('Changes saved');
  },
  cancelEdit() { const id = ui.editDraft.id; ui.editDraft = null; ui.hOpen = id; go('history'); },
  exportXlsx,
  healthExport,
  // days off (4.2)
  dayOff() { dayOffOpen(); },
  dayOffAdd() { const t = isoDate(); dayOffOpen({ fromHistory: true, date: addDays(t, -1), awayMode: 'was' }); },
  doSet(b) { dayOffRead(); const o = ui.dOff; o[b.dataset.k] = b.dataset.v; if (b.dataset.k === 'tab' && o.tab === 'day' && !o.fromHistory) o.date = isoDate(); dayOffModal(); },
  doNote(b) { dayOffRead(); ui.dOff.note = b.dataset.v + ', '; dayOffModal(); const i = $('#modal [data-dof=note]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } },
  doSave() { dayOffSave(); },
  doDelete() { if (ui.dOff && ui.dOff.id) dayOffDelete(ui.dOff.id); },
  doEdit(b) { dayOffEdit(b.dataset.id); },
  backEarly() { backEarly(); },
  // exercises
  exGroup(b) { ui.exGroup = b.dataset.g; ui.exVar = null; ui.exSel = null; ui.exDraft = null; render(); },
  exVar(b) { ui.exVar = b.dataset.v; ui.exSel = null; ui.exDraft = null; render(); },
  exSel(b, ev) { if (ev.target.closest('.grip')) return; ui.exSel = b.dataset.ex; ui.exDraft = null; render(); },
  dMeasure(b) {
    readDraftInputs();
    const d = ui.exDraft, was = isTime(d); d.measure = b.dataset.k;
    if (was !== isTime(d)) {        // reps are not seconds: keep each set of targets, start new ones at 30 s or 10
      const other = d.otherTargets; d.otherTargets = d.targets;
      d.targets = other || d.targets.map(() => isTime(d) ? 30 : 10);
    }
    render();
  },
  dSprType(b) { readDraftInputs(); ui.exDraft.springType = b.dataset.k; render(); },
  sprSave() {
    const old = springTable(), t = { date: isoDate() };
    for (const [k] of SPR_TYPES) {
      const bl = Number($(`#spr-${k}-b`).value), ye = Number($(`#spr-${k}-y`).value);
      if (!(bl > 0) || !(ye > 0)) { toast('Each box needs a number of kg'); return; }
      t[k] = [bl, ye];
    }
    const txt = x => SPR_TYPES.map(([k, l]) => `${l} ${x[k][0]}/${x[k][1]}`).join(', ');
    if (txt(old) === txt(t)) { toast('No change'); return; }
    logChange({ what: 'spring measurements', name: 'Pilates springs (blue/yellow kg)', from: txt(old), to: txt(t), table: t });
    save(); render(); toast('Saved. All spring sessions now use these numbers.');
  },
  dSides(b) { readDraftInputs(); ui.exDraft.sides = b.dataset.k; render(); },
  dSpring(b) { readDraftInputs(); const d = ui.exDraft, n = Number(b.dataset.n); d.springs = d.springs.includes(n) ? d.springs.filter(x => x !== n) : [...d.springs, n].sort(); render(); },
  dAddSet() { readDraftInputs(); const t = ui.exDraft.targets; t.push(t.length ? t[t.length - 1] : isTime(ui.exDraft) ? 30 : 10); render(); },
  dDelSet(b) { readDraftInputs(); ui.exDraft.targets.splice(Number(b.dataset.k), 1); render(); },
  dClose() { ui.exSel = null; ui.exDraft = null; render(); },
  dSave() { readDraftInputs(); const [g, v] = gv(); saveDraft(g, v); },
  dHold() {
    const [g, v] = gv(); const it = v.items.find(x => x.exId === ui.exSel); const ex = exById(it.exId);
    const go = reason => {
      it.hold = !it.hold; g.updated = nowISO();
      logChange(Object.assign({ groupId: g.id, variationId: v.id, exId: it.exId, name: ex ? ex.name : '', what: 'status', from: it.hold ? 'active' : 'on hold', to: it.hold ? 'on hold' : 'active' }, reason ? { reason } : {}));
      ui.exDraft = null; save(); render();
    };
    if (it.hold) go(''); else reasonAsk('Put on hold?', `${ex ? ex.name : 'This exercise'} stays in the list but is not part of workouts until you make it active again.`, 'Put on hold', go);
  },
  dRetire() {
    const ex = exById(ui.exSel);
    reasonAsk('Retire this exercise?', `${ex.name} will be hidden everywhere. Its history is kept and you can bring it back from the Retired list.`, 'Retire', reason => {
      ex.status = 'retired'; ex.updated = nowISO(); logChange(Object.assign({ exId: ex.id, name: ex.name, what: 'status', from: 'active', to: 'retired' }, reason ? { reason } : {}));
      ui.exSel = null; ui.exDraft = null; save(); render();
      toast(`${ex.name} retired`, () => { ex.status = 'active'; ex.updated = nowISO(); save(); render(); });
    });
  },
  dRemove() {
    const [g, v] = gv(); const idx = v.items.findIndex(x => x.exId === ui.exSel); const it = v.items[idx];
    v.items.splice(idx, 1); g.updated = nowISO(); ui.exSel = null; ui.exDraft = null; save(); render();
    toast(`Removed from ${v.name}`, () => { v.items.splice(idx, 0, it); g.updated = nowISO(); save(); render(); });
  },
  toggleRetired() { ui.showRetired = !ui.showRetired; render(); },
  unretire(b) { const ex = exById(b.dataset.ex); ex.status = 'active'; ex.updated = nowISO(); logChange({ exId: ex.id, name: ex.name, what: 'status', from: 'retired', to: 'active' }); save(); render(); toast(`${ex.name} is back`); },
  addEx() {
    const [g, v] = gv(); const inV = new Set(v.items.map(i => i.exId));
    const opts = db.exercises.filter(e => e.status !== 'retired' && !inV.has(e.id)).sort((a, b) => a.name.localeCompare(b.name));
    ui.askFn = () => {
      const sel = $('#addSel').value, nm = $('#addNew').value.trim();
      let ex;
      if (nm) { ex = { id: 'ex-' + uid(), name: nm, hint: '', measure: 'bw', sides: 'one', status: 'active', updated: nowISO() }; db.exercises.push(ex); }
      else if (sel) ex = exById(sel);
      if (!ex) return;
      const other = db.groups.flatMap(x => x.variations).flatMap(x => x.items).find(x => x.exId === ex.id);
      v.items.push(other ? Object.assign(clone(other), { hold: false, optional: false }) : { exId: ex.id, targets: [10, 10], weight: null, springs: ex.measure === 'springs' ? [1, 2, 3, 4] : null, bonus: false, optional: false, hold: false });
      g.updated = nowISO(); logChange({ groupId: g.id, variationId: v.id, exId: ex.id, name: ex.name, what: 'added', from: '', to: v.name });
      ui.exSel = ex.id; ui.exDraft = null; save(); render();
    };
    modal(`<h2>Add exercise to ${esc(g.short || g.name)} · ${esc(v.name)}</h2>
      <div class="field"><label>From your library (shares its history)</label><select id="addSel"><option value="">Choose…</option>${opts.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Or a new exercise</label><input type="text" id="addNew" placeholder="Name"></div>
      <div class="actions"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="askOk">Add</button></div>`);
  },
  newVar() {
    const [g, v] = gv();
    prompt2('New variation', `Copy of "${v.name}". Name it:`, v.name + ' copy', name => {
      if (!name) return;
      const nv = clone(v); nv.id = g.id + '-' + uid(); nv.name = name; nv.updated = nowISO();
      g.variations.push(nv); g.updated = nowISO(); ui.exVar = nv.id; ui.exSel = null; save(); render();
    });
  },
  renameVar() { const [g, v] = gv(); prompt2('Rename variation', 'Name', v.name, name => { if (name) { v.name = name; g.updated = nowISO(); save(); render(); } }); },
  deleteVar() {
    const [g, v] = gv();
    ask('Delete this variation?', `"${v.name}" will be removed. Past sessions stay in History.`, 'Delete', () => {
      const idx = g.variations.indexOf(v); g.variations.splice(idx, 1); if (g.lastVariation === v.id) g.lastVariation = g.variations[0].id;
      g.updated = nowISO(); ui.exVar = null; save(); render();
      toast('Variation deleted', () => { g.variations.splice(idx, 0, v); g.updated = nowISO(); save(); render(); });
    }, true);
  },
  newGroup() { groupDialog(null); },
  editGroup() { groupDialog(groupById(ui.exGroup)); },
  pickSwatch(b) { document.querySelectorAll('.swatch').forEach(x => x.classList.toggle('on', x === b)); },
  // settings
  theme(b) { db.settings.theme = b.dataset.k; applyTheme(); save(); render(); },
  testBeep() { softBeep(); },
  backup, restore: pickRestore,
  photoShow(b) { showPhoto(b.dataset.ex); },
  syncSetup() { syncSetupBox(); },
  syncGo() { syncConnectClick(); },
  syncNow() { if (syncCfg()) syncNow(true); else go('settings'); },
  syncCopy() { const c = syncCfg(); if (c) copyText(syncCodeOf(c), 'Sync code copied. Paste it on the other computer.'); },
  syncSheet() { const c = syncCfg(); if (c && c.sheet) window.open(c.sheet, '_blank', 'noopener'); },
  syncStop() { ask('Stop syncing on this computer?', 'Your data stays on this computer and in the Google Sheet. Changes made here will no longer reach the other computer until you connect again.', 'Stop syncing', () => { db.sync = null; flush(); updateSyncUi(); render(); toast('Sync is off on this computer.'); }, true); },
  photoPick(b) { pickPhoto(b.dataset.ex); },
  photoRemove(b) { removePhoto(b.dataset.ex); },
  dismissInstall() { $('#installNote').hidden = true; sessionStorage.setItem('ft-noinstall', '1'); }
};
function gv() { const g = groupById(ui.exGroup); return [g, g.variations.find(x => x.id === ui.exVar)]; }
function begin(gid, readiness) {
  const g = groupById(gid);
  const easy = !!($('#easyStart') && $('#easyStart').checked);
  closeModal();
  cancelDayOffForWorkout();
  db.current = newSession(g, readiness, easy);
  ui.open = firstOpen(db.current);
  save(); ui.page = 'workout'; render(); $('#main').scrollTop = 0;
}
function rememberItem(s, e, what, from, to, fn) {
  const g = groupById(s.groupId); const v = g && g.variations.find(x => x.id === s.variationId);
  const it = v && v.items.find(x => x.exId === e.exId);
  if (!it || from === to) return;
  fn(it); g.updated = nowISO();
  logChange({ groupId: g.id, variationId: v.id, exId: e.exId, name: e.name, what, from, to });
}
function readDraftInputs() {
  const d = ui.exDraft; if (!d) return;
  document.querySelectorAll('[data-d]').forEach(i => { d[i.dataset.d] = i.value; });
  document.querySelectorAll('[data-dt]').forEach(i => { d.targets[Number(i.dataset.dt)] = isTime(d) ? parseDur(i.value) ?? '' : i.value === '' ? '' : Number(i.value); });
  document.querySelectorAll('[data-dc]').forEach(i => { d[i.dataset.dc] = i.checked; });
}
function groupDialog(g) {
  const col = g ? g.color : SWATCHES.find(c => !db.groups.some(x => x.color === c)) || SWATCHES[3];
  ui.askFn = () => {
    const name = $('#gName').value.trim(), short = $('#gShort').value.trim() || name;
    const color = (document.querySelector('.swatch.on') || {}).dataset?.c || col;
    const between = $('#gBetween').checked;
    if (!name) return;
    if (between) db.groups.forEach(x => { if (x !== g) { x.between = false; x.updated = nowISO(); } });
    if (g) Object.assign(g, { name, short, color, between, updated: nowISO() });
    else {
      const id = 'g-' + uid();
      db.groups.push({ id, name, short, color, between, order: db.groups.length + 1, updated: nowISO(), lastVariation: id + '-1',
        variations: [{ id: id + '-1', name: 'Standard', updated: nowISO(), items: [] }] });
      ui.exGroup = id; ui.exVar = null;
    }
    save(); render();
  };
  modal(`<h2>${g ? 'Edit group' : 'New group'}</h2>
    <div class="field"><label>Name</label><input type="text" id="gName" value="${esc(g ? g.name : '')}"></div>
    <div class="field"><label>Short name (for the small buttons)</label><input type="text" id="gShort" value="${esc(g ? g.short : '')}"></div>
    <div class="field"><label>Colour</label><div class="swatches">${SWATCHES.map(c => `<button class="swatch ${c === col ? 'on' : ''}" style="background:${c}" data-c="${c}" data-act="pickSwatch"></button>`).join('')}</div></div>
    <label class="check"><input type="checkbox" id="gBetween" ${g && g.between ? 'checked' : ''}> Comes in between the others (like Core-Abs)</label>
    <div class="actions"><button class="btn" data-act="closeModal">Cancel</button><button class="btn primary" data-act="askOk">Save</button></div>`);
}

/* ================= events ================= */
document.addEventListener('click', ev => {
  const nav = ev.target.closest('[data-nav]');
  if (nav) { go(nav.dataset.nav); return; }
  const b = ev.target.closest('[data-act]');
  if (!b) { if (ev.target.id === 'modal') closeModal(); return; }
  const f = A[b.dataset.act];
  if (f) { ev.preventDefault(); f(b, ev); }
});
document.addEventListener('input', ev => {
  const t = ev.target;
  if (t.dataset.in) {
    const [i, k, side] = t.dataset.in.split(':');
    const s = W(), e = s.entries[i], st = e.sets[k];
    const n = isTime(e) ? parseDur(t.value) : t.value.trim() === '' ? null : Number(t.value.replace(',', '.'));
    st[side] = Number.isFinite(n) ? n : null;
    t.className = st[side] != null ? valClass(st[side], st.t, s.easy, isTime(e)) : '';
    if (isTime(e)) t.nextElementSibling.textContent = durUnit(t.value || t.placeholder);
    touch(s);
  } else if (t.id === 'vol') { db.settings.volume = Number(t.value); save(); }
});
document.addEventListener('change', ev => {
  const bx = ev.target;
  if (bx.dataset && bx.dataset.in && bx.closest('.box.tm')) {      // tidy what was typed: 75 becomes 1:15
    const n = parseDur(bx.value);
    if (n == null && bx.value.trim()) toast('Type the time as seconds (45) or minutes and seconds (1:15)');
    bx.value = durIn(n); bx.nextElementSibling.textContent = durUnit(bx.value || bx.placeholder);
  }
  if (ev.target.id === 'vol') softBeep();
  const k = ev.target.dataset && ev.target.dataset.dof;
  if (k && ui.dOff && ev.target.type === 'date' || k === 'groupId') {
    dayOffRead();
    if (k === 'until') ui.dOff.awayMode = 'until'; else if (k === 'from' || k === 'to') ui.dOff.awayMode = 'was';
    dayOffModal();
  }
});
document.addEventListener('keydown', ev => {
  if (timer.ringing && (ev.key === 'Escape' || ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); stopTimer(); return; }
  if (ev.key === 'Escape' && !$('#modal').hidden) { closeModal(); return; }
  const t = ev.target;
  if (ev.key === 'Enter' && t.dataset && t.dataset.in) {
    const [i, k] = t.dataset.in.split(':');
    const btn = document.querySelector(`[data-act="setDone"][data-i="${i}"][data-k="${k}"]`);
    if (btn && !btn.classList.contains('on')) btn.click();
  }
  if (ev.key === 'Enter' && t.id === 'p2') A.askOk();
  if (t.id === 'noteIn') { if (ev.key === 'Enter') A.noteSave(); else if (ev.key === 'Escape') A.noteCancel(); }
});
/* drag to reorder (Exercises page) */
let dragId = null;
document.addEventListener('dragstart', ev => {
  const r = ev.target.closest && ev.target.closest('[data-drag]'); if (!r) return;
  dragId = r.dataset.drag; ev.dataTransfer.effectAllowed = 'move';
  setTimeout(() => { r.classList.add('dragging'); r.querySelector('.nm').insertAdjacentHTML('beforeend', ' <span class="movetag">Moving</span>'); }, 0);
});
document.addEventListener('dragover', ev => {
  const r = ev.target.closest && ev.target.closest('[data-drag]'); if (!r || !dragId) return;
  ev.preventDefault();
  document.querySelectorAll('.drop-before,.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
  if (r.dataset.drag === dragId) return;
  const box = r.getBoundingClientRect();
  r.classList.add(ev.clientY < box.top + box.height / 2 ? 'drop-before' : 'drop-after');
});
document.addEventListener('drop', ev => {
  const r = ev.target.closest && ev.target.closest('[data-drag]'); if (!r || !dragId) return;
  ev.preventDefault();
  const before = r.classList.contains('drop-before');
  const [g, v] = gv();
  const from = v.items.findIndex(x => x.exId === dragId);
  const it = v.items.splice(from, 1)[0];
  let to = v.items.findIndex(x => x.exId === r.dataset.drag);
  if (!before) to++;
  if (to >= 0) v.items.splice(to, 0, it); else v.items.splice(from, 0, it);
  g.updated = nowISO(); v.updated = nowISO(); save();
});
document.addEventListener('dragend', () => { dragId = null; if (ui.page === 'exercises') render(); });

/* ================= starter screen (4.5.0) ================= */
/* Shows at least 2.4 s from launch (about 2.1 s of hold), then fades in 0.3 s. A tap or click skips it. */
function hideSplash() {
  const s = $('#splash'); if (!s || s.dataset.going) return;
  s.dataset.going = '1';
  const go = () => { s.classList.add('out'); setTimeout(() => { s.remove(); const c = $('#splashCss'); if (c) c.remove(); }, 320); };
  const wait = Math.max(0, 2100 - performance.now());
  s.addEventListener('click', go, { once: true });
  setTimeout(go, wait);
}

/* ================= start ================= */
(async function init() {
  try {
    await IDB.open();
    const saved = await IDB.get('db');
    if (saved) db = Object.assign(blankDb(), saved, { settings: Object.assign(blankDb().settings, saved.settings || {}) });
    if (!Array.isArray(db.daysoff)) db.daysoff = [];
  } catch (e) { console.error(e); }
  for (const e of db.exercises) if (e.perSide === undefined) e.perSide = e.sides !== 'lr' && /per side/i.test(e.hint || '');
  db.exercises.forEach(guessSprType);
  applyTheme();
  if (db.current) { ui.page = 'workout'; ui.open = firstOpen(db.current); }
  render();
  hideSplash();
  tidyPhotos().catch(() => {});
  updateSyncUi(); scheduleSync(300);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const standalone = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone;
  if (!standalone && !sessionStorage.getItem('ft-noinstall')) {
    const n = $('#installNote');
    n.innerHTML = `<span>Opened in a browser tab. For the best result, install it as an app: click the install icon at the right of the address bar (in Brave also: menu, Save and share, Install).</span><button data-act="dismissInstall">OK</button>`;
    n.hidden = false;
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
