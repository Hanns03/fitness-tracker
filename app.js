/* Fitness Tracker, version 1. All data stays on this computer (IndexedDB) and in backup files John keeps in OneDrive. */
'use strict';
const VERSION = '1.0.2';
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
  }
};
function blankDb() {
  return { format: 1, exercises: [], groups: [], sessions: [], changes: [], current: null,
    settings: { theme: 'dark', volume: 0.6, lastBackup: null } };
}
let db = blankDb();
let saveTimer = null;
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 250); }
function flush() { clearTimeout(saveTimer); saveTimer = null; return IDB.set('db', db).catch(e => toast('Could not save: ' + e.message)); }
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

function upNext() {
  const gs = groupsSorted().filter(g => g.variations.length);
  if (!gs.length) return null;
  const ss = liveSessions().sort(sessionSort);
  const last = ss[ss.length - 1];
  const between = gs.find(g => g.between);
  const others = gs.filter(g => !g.between);
  const oldest = list => list.slice().sort((a, b) => (lastDone(a.id) || '') < (lastDone(b.id) || '') ? -1 : 1)[0];
  if (!last) return between || gs[0];
  const lg = groupById(last.groupId);
  if (between && (!lg || !lg.between)) return between;
  return oldest(others.length ? others : gs);
}
function streak() {
  const days = new Set(liveSessions().map(s => s.date));
  let d = new Date();
  if (!days.has(isoDate(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(isoDate(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

/* value colours from the Excel file */
function valClass(v, t, easy) {
  if (v == null || v === '' || t == null) return '';
  const d = Number(v) - Number(t);
  if (d > 0) return 'v-above';
  if (d === 0) return 'v-on';
  if (easy) return 'v-soft';
  return d >= -2 ? 'v-amber' : 'v-red';
}
function setText(s, sides) {
  if (s.st === 'skip') return 'S';
  if (s.st === 'pain') return 'P';
  if (s.v == null) return '-';
  if (sides === 'lr' && s.r != null && s.r !== s.v) return `L${fmtNum(s.v)} R${fmtNum(s.r)}`;
  return fmtNum(s.v);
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
  let t = it.targets.join(' ');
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
  if (inWk) tickTimer();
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
      <div class="card"><b>No data file?</b><p class="muted" style="margin:6px 0 10px">You can also start with three empty groups and add exercises on the Exercises page.</p>
      <button class="btn" data-act="startEmpty">Start with empty groups</button></div></div>`;
  }
  const g = upNext();
  const v = curVar(g);
  const items = visibleItems(v).filter(it => !it.hold);
  const ld = lastDone(g.id);
  const st = streak();
  const pills = groupsSorted().filter(x => x.id !== g.id).map(x =>
    `<button class="pill" style="--c:${x.color}" data-act="pickGroup" data-g="${x.id}">${esc(x.short || x.name)} · ${agoText(lastDone(x.id))}</button>`).join('');
  const vBtn = g.variations.length > 1
    ? `<button class="vname switch" data-act="switchVar" data-g="${g.id}" title="Switch variation">${esc(v.name)} ▾</button>`
    : `<div class="vname">${esc(v.name)}</div>`;
  const lb = db.settings.lastBackup;
  const needBackup = db.sessions.length && (!lb || daysBetween(lb.slice(0, 10), isoDate()) >= 7);
  return `<div class="page today">
    <div class="upnext">UP NEXT</div>
    <div class="ring" style="--c:${g.color}">
      <div class="gname">${esc(g.name)}</div>${vBtn}
      <button class="start" data-act="start" data-g="${g.id}">Start</button>
    </div>
    <div class="meta">${items.length} exercises · last done ${ld ? fmtDate(ld) : 'never'}</div>
    ${pills ? `<div class="choose">or choose another</div><div class="pills">${pills}</div>` : ''}
    ${st > 1 ? `<div class="streak">★ ${st} days in a row</div>` : ''}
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
function firstOpen(s) { const i = s.entries.findIndex(e => !entryComplete(e)); return i; }
function renderWorkout() {
  const s = W();
  if (!s) { ui.page = 'today'; return renderToday(); }
  const editing = !!ui.editDraft;
  const g = groupById(s.groupId) || { color: '#888', between: false };
  const counted = s.entries.filter(e => !e.hold);
  const nDone = counted.filter(entryComplete).length;
  const pct = counted.length ? Math.round(nDone / counted.length * 100) : 0;
  const timers = editing ? '' : `<span id="timerSlot"></span>
      <button class="chip" data-act="timer" data-sec="120">2 min</button><button class="chip" data-act="timer" data-sec="180">3 min</button>`;
  const head = `<div class="wk-head" style="--gc:${g.color}"><div class="inner">
    <div><div class="wk-title">${editing ? 'Editing ' + fmtDate(s.date) + ' · ' : ''}${esc(s.groupName)}</div><div class="wk-var">${esc(s.variationName)}</div></div>
    <div><div class="wk-count">${nDone} of ${counted.length} done</div><div class="wk-bar"><i style="width:${pct}%"></i></div></div>
    <button class="chip ${s.easy ? 'on' : ''}" data-act="toggleEasy">${s.easy ? '✓ ' : ''}Easy day</button>
    <span class="spacer"></span>${timers}
    ${editing ? `<button class="btn" data-act="cancelEdit">Cancel</button><button class="btn green" data-act="saveEdit">Save changes</button>`
      : `<button class="btn green" data-act="finish">Finish</button>`}
  </div></div>`;
  const allPlan = g.between && s.entries.some(e => !entryComplete(e))
    ? `<button class="allplan" data-act="allPlanned">✓ All done as planned <span class="muted" style="font-weight:400">(then change only what was different)</span></button>` : '';
  const list = s.entries.map((e, i) => i === ui.open && !e.hold ? openCard(s, e, i, g) : rowHtml(s, e, i)).join('');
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
    sm = [loadText(e), e.sets.filter(x => x.st || !x.b).map(x => setText(x, e.sides)).join(' / ')].filter(Boolean).join(' · ');
  } else {
    const t = e.sets.filter(x => !x.b).map(x => x.t ?? '').join(' ');
    sm = [loadText(e), t + (e.sets.some(x => x.b) ? ' + bonus' : '')].filter(Boolean).join(' · ');
    if (e.optional) tags = '<span class="tag">optional</span>';
  }
  return `<button class="ex-row ${e.hold ? 'hold' : ''}" ${e.hold ? 'disabled' : `data-act="openEx" data-i="${i}"`}>${dot}<span class="nm">${esc(e.name)}${tags}</span><span class="sm">${esc(sm)}</span></button>`;
}
function openCard(s, e, i, g) {
  const editing = !!ui.editDraft;
  let load = '';
  if (e.measure === 'kg') load = `<button class="wpill" data-act="wEdit" data-i="${i}">${esc(e.weightText || (e.weight != null ? fmtNum(e.weight) + ' kg' : 'set kg'))} ▾</button>`;
  else if (e.measure === 'springs') load = springsHtml(e.springs || [], `data-act="spring" data-i="${i}"`);
  else load = '<span class="muted" style="font-size:13.5px">body weight</span>';
  const lt = lastTime(e.exId, s.id);
  let lastLine = '';
  if (lt) {
    const vals = lt.entry.sets.filter(x => x.st).map(x => setText(x, lt.entry.sides)).join(' / ');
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
  const sets = e.sets.map((st, k) => setCard(s, e, i, st, k)).join('');
  let foot = '';
  if (entryRequired(e).every(x => x.st)) {
    const eff = !g.between ? `<span class="muted">How did it feel?</span><span class="effort row">${EFFORTS.map(([k, l]) =>
      `<button class="${e.effort === k ? 'on' : ''}" data-act="effort" data-i="${i}" data-k="${k}">${l}</button>`).join('')}</span>` : '';
    foot = `<div class="ex-foot">${eff}<span class="spacer"></span><button class="btn primary" data-act="next" data-i="${i}">Next exercise ›</button></div>`;
  }
  return `<div class="ex-open" data-card="${i}">
    <div class="top"><div style="flex:1"><div class="name">${esc(e.name)}</div>
      ${e.hint ? `<div class="hint">${esc(e.hint)}</div>` : ''}
      ${lastLine ? `<div class="last">${lastLine}</div>` : '<div class="last">No earlier record yet</div>'}</div>
      <div class="row">${e.optional ? `<button class="btn small" data-act="notToday" data-i="${i}">Not today</button>` : ''}${load}
      <button class="btn small" data-act="fold" title="Close">✕</button></div></div>
    ${wpop}<div class="sets">${sets}</div>${foot}</div>`;
}
function springsHtml(on, attrs, ro) {
  return `<span class="springs ${ro ? 'ro' : ''}"><span class="lbl">springs</span>${[4, 3, 2, 1].map(n =>
    `<button class="spring ${on.includes(n) ? 'on' : ''}" ${ro ? 'tabindex="-1"' : `${attrs} data-n="${n}"`}>${n}</button>`).join('')}</span>`;
}
function setCard(s, e, i, st, k) {
  const n = entryRequired(e).length;
  const title = st.b ? 'Bonus set' : `Set ${k + 1}${st.t != null ? ' · target ' + st.t : ''}`;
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
      const cls = st.st === 'done' || val != null ? valClass(val, st.t, s.easy) : '';
      return `<div class="box">${e.sides === 'lr' ? `<span class="lr">${side === 'v' ? 'L' : 'R'}</span>` : ''}
        <input class="${cls}" inputmode="numeric" data-in="${i}:${k}:${side}" value="${val ?? ''}" placeholder="${st.t ?? ''}" aria-label="Set ${k + 1} ${side}">
        <span class="pm"><button data-act="pm" data-i="${i}" data-k="${k}" data-side="${side}" data-d="-1">−</button><button data-act="pm" data-i="${i}" data-k="${k}" data-side="${side}" data-d="1">+</button></span></div>`;
    };
    body = `<div class="boxes">${box('v', st.v)}${e.sides === 'lr' ? box('r', st.r) : ''}</div>
      <button class="done-btn ${st.st === 'done' ? 'on' : ''}" data-act="setDone" data-i="${i}" data-k="${k}">${st.st === 'done' ? '✓ Done' : st.b ? 'Tick if done' : 'Tick when done'}</button>
      ${st.b ? '' : `<button class="skiplink" data-act="skipMenu" data-i="${i}" data-k="${k}">··· skip / pain</button>`}`;
  }
  return `<div class="set ${st.b ? 'bonus' : ''}"><div class="st">${title}</div>${body}</div>`;
}

function moveNext(s, from) {
  ui.skipMenu = null; ui.wEdit = null;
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
const timer = { end: 0, id: null };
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
function startTimer(sec) { audio(); timer.end = Date.now() + sec * 1000; clearInterval(timer.id); timer.id = setInterval(tickTimer, 250); tickTimer(); }
function stopTimer() { clearInterval(timer.id); timer.id = null; timer.end = 0; tickTimer(); }
function tickTimer() {
  const slot = document.getElementById('timerSlot');
  if (!timer.end) { if (slot) slot.innerHTML = ''; return; }
  const left = Math.max(0, Math.ceil((timer.end - Date.now()) / 1000));
  if (slot) slot.innerHTML = `<span class="timer-run">⏱ ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}<button class="stop" data-act="stopTimer" title="Stop">■</button></span>`;
  if (left <= 0) {
    clearInterval(timer.id); timer.id = null; timer.end = 0;
    if (slot) slot.innerHTML = '';
    softBeep();
    modal(`<h2>Rest over</h2><p class="muted">Time for the next set.</p><div class="actions"><button class="btn primary" data-act="closeModal">OK</button></div>`);
    setTimeout(() => { if ($('#modal').innerHTML.includes('Rest over')) closeModal(); }, 10000);
  }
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
  stopTimer();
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
      <button class="btn small" data-act="applySugg" data-ex="${e.exId}" data-v="${v.id}" data-g="${g.id}" data-kind="r1">Set 1 target +1 (${it.targets[0] + 1})</button>
      <button class="btn small" data-act="applySugg" data-ex="${e.exId}" data-v="${v.id}" data-g="${g.id}" data-kind="r2">+2 (${it.targets[0] + 2})</button>
      ${kg ? `<button class="btn small" data-act="applySugg" data-ex="${e.exId}" data-v="${v.id}" data-g="${g.id}" data-kind="w">Next weight (${fmtNum(it.weight + 2.5)} kg)</button>` : ''}
      </div></div>`;
  }).join('');
  ui.page = 'today'; ui.open = -1;
  render();
  modal(`<h2>Well done</h2><p>${esc(s.groupName)} saved: ${c.done} of ${c.total} done${c.skipped ? `, ${c.skipped} skipped` : ''}.</p>
    ${sh ? `<h3 style="margin:14px 0 4px">Suggestions</h3><p class="muted" style="margin:0">Nothing changes unless you click.</p>${sh}` : ''}
    <div class="actions"><button class="btn primary" data-act="closeModal">Done</button></div>`);
}

/* ================= Progress (v2) ================= */
function renderProgress() {
  return `<div class="page"><h1>Progress</h1><div class="card ph"><h2 style="margin-top:0">Coming in version 2</h2>
    <p class="muted">Graphs per exercise, verdict arrows, the training calendar and reps per week.<br>Everything you record now is already being kept for it.</p></div></div>`;
}

/* ================= History ================= */
function renderHistory() {
  if (ui.hOpen) return renderHistoryDetail();
  const gs = groupsSorted();
  const filt = `<div class="filters"><button class="fpill ${ui.hFilter === 'all' ? 'on' : ''}" data-act="hFilter" data-g="all">All</button>${gs.map(g =>
    `<button class="fpill ${ui.hFilter === g.id ? 'on' : ''}" style="--c:${g.color}" data-act="hFilter" data-g="${g.id}">${esc(g.short || g.name)}</button>`).join('')}
    <span class="spacer"></span><button class="btn small" data-act="exportXlsx">Export to Excel</button></div>`;
  const ss = liveSessions().filter(s => ui.hFilter === 'all' || s.groupId === ui.hFilter).sort(sessionSort).reverse();
  let lastM = '', rows = '';
  for (const s of ss) {
    const d = parseISO(s.date), m = `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    if (m !== lastM) { rows += `<div class="month">${m}</div>`; lastM = m; }
    const g = groupById(s.groupId);
    const c = sessionCounts(s);
    rows += `<button class="hrow" style="--c:${g ? g.color : '#888'}" data-act="hOpen" data-id="${s.id}"><span class="bar"></span>
      <span class="d">${fmtDate(s.date)}</span>
      <span><span>${esc(s.groupName)}</span> <span class="g">· ${esc(s.variationName)}${s.readiness ? ` · ready ${s.readiness}/5` : ''}</span>${s.easy ? '<span class="tag easy">Easy day</span>' : ''}${s.imported ? '<span class="tag xl">from Excel</span>' : ''}</span>
      <span class="n">${c.done} of ${c.total} done${c.skipped ? `, ${c.skipped} skipped` : ''}</span></button>`;
  }
  return `<div class="page"><h1>History</h1><p class="sub">${ss.length} sessions</p>${filt}<div class="hlist">${rows || '<div class="muted">Nothing yet.</div>'}</div></div>`;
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
      const lab = x.b ? '<small>bonus</small>' : x.t != null ? `<small>/${x.t}</small>` : '';
      if (e.sides === 'lr' && x.r != null) return `<span class="vchip"><small>L</small><span class="${valClass(x.v, x.t, s.easy)}">${fmtNum(x.v)}</span> <small>R</small><span class="${valClass(x.r, x.t, s.easy)}">${fmtNum(x.r)}</span> ${lab}</span>`;
      return `<span class="vchip"><span class="${valClass(x.v, x.t, s.easy)}">${fmtNum(x.v)}</span> ${lab}</span>`;
    }).join('');
    const load = e.measure === 'springs' ? springsHtml(e.springs || [], '', true) : `<span class="muted">${esc(loadText(e))}</span>`;
    const eff = e.effort ? `<span class="tag">${(EFFORTS.find(x => x[0] === e.effort) || [0, ''])[1]}</span>` : '';
    return `<div class="entry"><div class="row"><b>${esc(e.name)}</b>${eff}<span class="spacer"></span>${load}</div>
      <div class="chips">${chips}</div>${e.note ? `<div class="xlnote">Excel note: ${esc(e.note)}</div>` : ''}</div>`;
  }).join('');
  return `<div class="page hdetail" style="--gc:${g ? g.color : '#888'}"><button class="btn small" data-act="hBack">‹ All sessions</button>
    <div class="row" style="margin-top:14px"><div><h1 style="color:${g ? g.color : 'inherit'}">${esc(s.groupName)}</h1>
    <div class="sub">${fmtDate(s.date, true)} · ${esc(s.variationName)}${s.readiness ? ` · ready ${s.readiness}/5` : ''} · ${c.done} of ${c.total} done${c.skipped ? `, ${c.skipped} skipped` : ''}${s.easy ? '<span class="tag easy">Easy day</span>' : ''}${s.imported ? '<span class="tag xl">from Excel</span>' : ''}</div></div>
    <span class="spacer"></span><button class="btn" data-act="hEdit" data-id="${s.id}">Edit</button><button class="btn danger" data-act="hDelete" data-id="${s.id}">Delete</button></div>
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
      <span class="grip" title="Drag to reorder">⋮⋮</span><span class="nm">${esc(ex.name)}${tags}</span><span class="sm">${esc(planText(it, ex))}</span></div>`;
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
    name: ex.name, hint: ex.hint || '', measure: ex.measure, sides: ex.sides, springs: it.springs || [] }));
  const shared = db.groups.flatMap(gg => gg.variations.filter(vv => vv !== v && vv.items.some(x => x.exId === ex.id)).map(vv => `${gg.short || gg.name} (${vv.name})`));
  const load = d.measure === 'kg' ? `<div class="field"><label>Weight (kg)</label><input type="number" step="0.5" min="0" data-d="weight" value="${d.weight ?? ''}"></div>`
    : d.measure === 'springs' ? `<div class="field"><label>Springs (numbered right to left)</label>${springsHtml(d.springs, 'data-act="dSpring"')}</div>` : '';
  return `<div class="card">
    <div class="field"><label>Name</label><input type="text" data-d="name" value="${esc(d.name)}"></div>
    <div class="field"><label>Hint under the name</label><input type="text" data-d="hint" value="${esc(d.hint)}" placeholder="e.g. slow descent"></div>
    <div class="field"><label>Measured in</label><div class="seg">${[['kg', 'kg'], ['springs', 'Springs'], ['bw', 'Body weight']].map(([k, l]) =>
      `<button class="${d.measure === k ? 'on' : ''}" data-act="dMeasure" data-k="${k}">${l}</button>`).join('')}</div></div>
    ${load}
    <div class="field"><label>Numbers per set</label><div class="seg">${[['lr', 'L and R'], ['one', 'One number']].map(([k, l]) =>
      `<button class="${d.sides === k ? 'on' : ''}" data-act="dSides" data-k="${k}">${l}</button>`).join('')}</div></div>
    <div class="field"><label>Sets and target per set</label><div class="targets">${d.targets.map((t, k) =>
      `<span class="t"><input data-dt="${k}" value="${t}" inputmode="numeric"><button data-act="dDelSet" data-k="${k}" title="Remove set">×</button></span>`).join('')}
      <button class="btn small" data-act="dAddSet">+ set</button></div></div>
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
  if (!tg.length) { toast('Add at least one set with a target'); return; }
  const base = { groupId: g.id, variationId: v.id, exId: ex.id, name: d.name };
  if (JSON.stringify(tg) !== JSON.stringify(it.targets)) logChange(Object.assign({ what: 'targets', from: it.targets.join('-'), to: tg.join('-') }, base));
  const w = d.weight === '' || d.weight == null ? null : Number(d.weight);
  if (d.measure === 'kg' && w !== it.weight) logChange(Object.assign({ what: 'weight', from: fmtNum(it.weight), to: fmtNum(w) }, base));
  const sp = d.springs.slice().sort();
  if (d.measure === 'springs' && JSON.stringify(sp) !== JSON.stringify(it.springs || [])) logChange(Object.assign({ what: 'springs', from: (it.springs || []).join(' '), to: sp.join(' ') }, base));
  if (d.name.trim() && d.name.trim() !== ex.name) logChange(Object.assign({ what: 'name', from: ex.name, to: d.name.trim() }, base));
  Object.assign(it, { targets: tg, weight: d.measure === 'kg' ? w : null, springs: d.measure === 'springs' ? sp : null, bonus: !!d.bonus, optional: !!d.optional });
  Object.assign(ex, { name: d.name.trim() || ex.name, hint: d.hint.trim(), measure: d.measure, sides: d.sides, updated: nowISO() });
  g.updated = nowISO(); v.updated = nowISO();
  ui.exDraft = null;
  save(); render(); toast('Saved');
}

/* ================= Settings ================= */
function renderSettings() {
  const t = db.settings.theme;
  const lb = db.settings.lastBackup;
  const ch = db.changes.slice().reverse().slice(0, 60).map(c => {
    const g = groupById(c.groupId);
    return `<div><span class="muted">${fmtDate(c.date)}</span> · <b>${esc(c.name || (exById(c.exId) || {}).name || '')}</b> <span class="faint">(${esc(g ? g.short || g.name : '')})</span>: ${esc(c.what)} ${esc(c.from || '–')} → ${esc(c.to || '–')}</div>`;
  }).join('');
  return `<div class="page"><h1>Settings</h1><p class="sub">&nbsp;</p>
    <div class="card set-sec"><h3>Appearance</h3><div class="seg">${[['dark', 'Dark'], ['light', 'Light'], ['match', 'Match computer']].map(([k, l]) =>
      `<button class="${t === k ? 'on' : ''}" data-act="theme" data-k="${k}">${l}</button>`).join('')}</div></div>
    <div class="card set-sec"><h3>Timer sound</h3><div class="row"><span class="muted">Soft beep · volume</span>
      <input type="range" min="0" max="1" step="0.05" value="${db.settings.volume ?? 0.6}" id="vol" style="width:200px">
      <button class="btn small" data-act="testBeep">Test</button></div></div>
    <div class="card set-sec"><h3>Backup to OneDrive</h3>
      <p class="muted" style="margin-top:0">Your data lives on this computer. A backup is one file you keep in OneDrive. Restoring merges: it adds and updates, it never deletes.</p>
      <div class="row"><button class="btn primary" data-act="backup">Back up now</button><button class="btn" data-act="restore">Restore or load a data file</button>
      <span class="muted">Last backup: ${lb ? fmtDate(lb.slice(0, 10), true) : 'never'}</span></div></div>
    <div class="card set-sec"><h3>Sync with phone and Google Calendar</h3><p class="muted" style="margin:0">Coming in version 3.</p></div>
    <div class="card set-sec"><h3>Change log</h3><p class="muted" style="margin-top:0">Every change to a target, weight or springs is logged here with its date.</p>
      <div class="chlog">${ch || '<div class="muted">No changes yet.</div>'}</div></div>
    <div class="version">Fitness Tracker · version ${VERSION}</div></div>`;
}

/* ================= Backup / restore / merge ================= */
function exportObj() {
  return { app: 'fitness-tracker', kind: 'backup', format: 1, exported: nowISO(), version: VERSION,
    exercises: db.exercises, groups: db.groups, sessions: db.sessions, changes: db.changes, current: db.current };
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
  const blob = new Blob([JSON.stringify(exportObj())], { type: 'application/json' });
  const ok = await saveFile(`fitness-backup-${isoDate()}.json`, blob, [{ description: 'Fitness backup', accept: { 'application/json': ['.json'] } }]);
  if (ok) { db.settings.lastBackup = nowISO(); save(); render(); toast('Backup saved. Keep it in your OneDrive folder.'); }
}
function newer(a, b) { return (a.updated || '') > (b.updated || ''); }
function mergeIn(data) {
  if (!data || data.app !== 'fitness-tracker') throw new Error('This is not a Fitness Tracker file.');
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
  const have = new Set(db.changes.map(c => c.id));
  for (const c of data.changes || []) if (!have.has(c.id)) db.changes.push(c);
  if (!db.current && data.current) db.current = data.current;
  return n;
}
function pickRestore() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.json,application/json';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      const n = mergeIn(JSON.parse(await f.text()));
      await flush(); render();
      modal(`<h2>Loaded</h2><p>${n.sessions} sessions, ${n.exercises} exercises and ${n.groups} groups added or updated. Nothing was deleted.</p><div class="actions"><button class="btn primary" data-act="closeModal">OK</button></div>`);
    } catch (e) { modal(`<h2>Could not load that file</h2><p class="muted">${esc(e.message)}</p><div class="actions"><button class="btn" data-act="closeModal">OK</button></div>`); }
  };
  inp.click();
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
  head.push('Reasons', 'Effort', 'Status', 'Excel note');
  const rows = [head];
  for (const s of liveSessions().sort(sessionSort)) {
    for (const e of s.entries) {
      const r = [s.date, s.groupName, s.variationName, s.readiness ?? '', s.easy ? 'yes' : '', e.name,
        e.measure === 'kg' ? (e.weightText || e.weight) : e.measure === 'bw' ? 'BW' : '', e.measure === 'springs' ? (e.springs || []).join(' ') : '',
        e.sets.filter(x => !x.b).map(x => x.t ?? '').join('-')];
      for (let i = 0; i < max; i++) {
        const x = e.sets[i];
        if (!x) { r.push(''); continue; }
        const t = setText(x, e.sides);
        r.push(t === '-' ? '' : /^\d+(\.\d+)?$/.test(t) ? Number(t) : (e.sides === 'lr' && x.r != null && x.st === 'done' ? `L${fmtNum(x.v)} R${fmtNum(x.r)}` : t));
      }
      r.push([...new Set(e.sets.map(x => x.why).filter(Boolean))].join(', '), (EFFORTS.find(x => x[0] === e.effort) || [0, ''])[1],
        e.hold ? 'on hold' : e.notToday ? 'not today' : e.replaced ? 'did Pilates instead' : '', e.note || '');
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
  openEx(b) { ui.open = Number(b.dataset.i); ui.skipMenu = null; ui.wEdit = null; render(); },
  fold() { ui.open = -1; ui.skipMenu = null; ui.wEdit = null; render(); },
  toggleEasy() { const s = W(); s.easy = !s.easy; touch(s); render(); },
  timer(b) { startTimer(Number(b.dataset.sec)); },
  stopTimer() { stopTimer(); },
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
  cancelWorkout() { ask('Cancel this workout?', 'Nothing from this workout will be saved.', 'Cancel workout', () => { db.current = null; stopTimer(); save(); go('today'); }, true); },
  applySugg(b) {
    const g = groupById(b.dataset.g), v = g.variations.find(x => x.id === b.dataset.v), it = v.items.find(x => x.exId === b.dataset.ex), ex = exById(it.exId);
    const base = { groupId: g.id, variationId: v.id, exId: ex.id, name: ex.name };
    if (b.dataset.kind === 'w') { logChange(Object.assign({ what: 'weight', from: fmtNum(it.weight), to: fmtNum(it.weight + 2.5) }, base)); it.weight += 2.5; }
    else { const add = b.dataset.kind === 'r1' ? 1 : 2; const old = it.targets.join('-'); it.targets[0] += add; logChange(Object.assign({ what: 'targets', from: old, to: it.targets.join('-') }, base)); }
    g.updated = nowISO(); save();
    b.parentElement.innerHTML = '<span class="v-on">✓ Changed for next time</span>';
  },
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
  // exercises
  exGroup(b) { ui.exGroup = b.dataset.g; ui.exVar = null; ui.exSel = null; ui.exDraft = null; render(); },
  exVar(b) { ui.exVar = b.dataset.v; ui.exSel = null; ui.exDraft = null; render(); },
  exSel(b, ev) { if (ev.target.closest('.grip')) return; ui.exSel = b.dataset.ex; ui.exDraft = null; render(); },
  dMeasure(b) { readDraftInputs(); ui.exDraft.measure = b.dataset.k; render(); },
  dSides(b) { readDraftInputs(); ui.exDraft.sides = b.dataset.k; render(); },
  dSpring(b) { readDraftInputs(); const d = ui.exDraft, n = Number(b.dataset.n); d.springs = d.springs.includes(n) ? d.springs.filter(x => x !== n) : [...d.springs, n].sort(); render(); },
  dAddSet() { readDraftInputs(); const t = ui.exDraft.targets; t.push(t.length ? t[t.length - 1] : 10); render(); },
  dDelSet(b) { readDraftInputs(); ui.exDraft.targets.splice(Number(b.dataset.k), 1); render(); },
  dClose() { ui.exSel = null; ui.exDraft = null; render(); },
  dSave() { readDraftInputs(); const [g, v] = gv(); saveDraft(g, v); },
  dHold() {
    const [g, v] = gv(); const it = v.items.find(x => x.exId === ui.exSel);
    it.hold = !it.hold; g.updated = nowISO(); logChange({ groupId: g.id, variationId: v.id, exId: it.exId, what: 'status', from: it.hold ? 'active' : 'on hold', to: it.hold ? 'on hold' : 'active' });
    ui.exDraft = null; save(); render();
  },
  dRetire() {
    const ex = exById(ui.exSel);
    ask('Retire this exercise?', `${ex.name} will be hidden everywhere. Its history is kept and you can bring it back from the Retired list.`, 'Retire', () => {
      ex.status = 'retired'; ex.updated = nowISO(); logChange({ exId: ex.id, name: ex.name, what: 'status', from: 'active', to: 'retired' });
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
  dismissInstall() { $('#installNote').hidden = true; sessionStorage.setItem('ft-noinstall', '1'); }
};
function gv() { const g = groupById(ui.exGroup); return [g, g.variations.find(x => x.id === ui.exVar)]; }
function begin(gid, readiness) {
  const g = groupById(gid);
  const easy = !!($('#easyStart') && $('#easyStart').checked);
  closeModal();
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
  document.querySelectorAll('[data-dt]').forEach(i => { d.targets[Number(i.dataset.dt)] = i.value === '' ? '' : Number(i.value); });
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
    const n = t.value.trim() === '' ? null : Number(t.value.replace(',', '.'));
    st[side] = Number.isFinite(n) ? n : null;
    t.className = st[side] != null ? valClass(st[side], st.t, s.easy) : '';
    touch(s);
  } else if (t.id === 'vol') { db.settings.volume = Number(t.value); save(); }
});
document.addEventListener('change', ev => { if (ev.target.id === 'vol') softBeep(); });
document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && !$('#modal').hidden) { closeModal(); return; }
  const t = ev.target;
  if (ev.key === 'Enter' && t.dataset && t.dataset.in) {
    const [i, k] = t.dataset.in.split(':');
    const btn = document.querySelector(`[data-act="setDone"][data-i="${i}"][data-k="${k}"]`);
    if (btn && !btn.classList.contains('on')) btn.click();
  }
  if (ev.key === 'Enter' && t.id === 'p2') A.askOk();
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

/* ================= start ================= */
(async function init() {
  try {
    await IDB.open();
    const saved = await IDB.get('db');
    if (saved) db = Object.assign(blankDb(), saved, { settings: Object.assign(blankDb().settings, saved.settings || {}) });
  } catch (e) { console.error(e); }
  applyTheme();
  if (db.current) { ui.page = 'workout'; ui.open = firstOpen(db.current); }
  render();
  $('#loading').remove();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const standalone = matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone;
  if (!standalone && !sessionStorage.getItem('ft-noinstall')) {
    const n = $('#installNote');
    n.innerHTML = `<span>Opened in a browser tab. For the best result, install it as an app: click the install icon at the right of the address bar (in Brave also: menu, Save and share, Install).</span><button data-act="dismissInstall">OK</button>`;
    n.hidden = false;
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
