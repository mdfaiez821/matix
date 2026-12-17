// MATIX student app (Checkpoint A: local-first, single device profile).
import * as store from './store.js';
import { expectedText } from './checker.js';
import { stageTex, symTex } from './lfs.js';
import {
  vkey, routeKey, subLabel, itemFields, parentModel, validateParent, checkParent, summarize, readonlyValue, BADGES, badgeIndex, moduleAccuracy,
} from './model.js';
import { groupParts, kindOf, twoRadars, accuracyBars, accPct } from './viz.js';
import { esc, medal, modal, setChrome } from './ui.js';
import { FIREBASE_ENABLED as FB, IS_PROD } from './firebase-config.js';
// local design preview only (http://localhost/?preview): runs without login, data stays in the browser
const FIREBASE_ENABLED = FB && !(location.hostname === 'localhost' && new URLSearchParams(location.search).has('preview'));
import { runSync } from './sync.js';

export const APP_BUILD = '17B.5';
let PROFILE = 'local-demo';
let session = null;   // { kind:'student', matric, name, classId, semester } | { kind:'staff', role, email, ... }
let cloud = null;     // lazily imported Firebase layer
const $app = document.getElementById('app');

// ---------------- data ----------------
let manifest = null;
const modCache = new Map();
async function getManifest() {
  if (!manifest) manifest = await (await fetch('data/manifest.json')).json();
  return manifest;
}
async function getModule(id) {
  if (!modCache.has(id)) {
    const m = (await getManifest()).modules.find((x) => x.id === id);
    if (!m) throw new Error('Unknown module');
    modCache.set(id, fetch(`data/${m.file}?v=${m.hash}`).then((r) => r.json()));
  }
  return modCache.get(id);
}
function moduleOfParent(pid) { return pid.split('::')[0]; }

// ---------------- router ----------------
window.addEventListener('hashchange', route);
window.addEventListener('online', netStatus);
window.addEventListener('offline', netStatus);
function netStatus() {
  const el = document.getElementById('net'); if (!el) return;
  el.textContent = navigator.onLine ? '' : 'Offline — practice continues';
}
function studentChrome(active) {
  const nav = [['/', 'Home', '⌂'], ['/progress', 'My Progress', '★', 'Progress'], ['/about', 'Help', '?']];
  setChrome({
    title: 'Student Portal',
    sub: session ? `${session.name || session.matric} · ${session.className || session.classId || ''}` : 'Preview mode — saved on this device only',
    nav, active, foot: `${session ? `MAT112 · ${session.semester || ''}` : 'MAT112 · preview'} · build ${APP_BUILD}${IS_PROD ? '' : ' · TEST'}`,
    actions: `${session ? `<span class="${syncClass()}" id="syncstate">${esc(syncText())}</span>` : ''}${session ? '<button type="button" class="btn" id="tbSync">Sync</button><button type="button" class="btn" id="tbOut">Logout</button>' : ''}`,
  });
  document.getElementById('tbSync')?.addEventListener('click', () => syncNow(true));
  document.getElementById('tbOut')?.addEventListener('click', doLogout);
  netStatus();
}
async function route() {
  const h = decodeURIComponent(location.hash.slice(1) || '/');
  try {
    if (FIREBASE_ENABLED && !session) { setChrome({ guest: true }); await viewLogin(); return; }
    if (session?.kind === 'staff') { const staff = await import('./staff.js'); await staff.route(h, { $app, cloud, session, getManifest, getModule, logout: doLogout }); return; }
    if (h.startsWith('/m/')) { studentChrome('/'); await viewModule(h.slice(3)); }
    else if (h.startsWith('/p/')) { studentChrome('/'); await viewParent(h.slice(3)); }
    else if (h === '/progress') { studentChrome('/progress'); await viewProgress(); }
    else if (h === '/about') { studentChrome('/about'); await viewAbout(); }
    else { studentChrome('/'); await viewDashboard(); }
  } catch (e) {
    console.error(e);
    $app.innerHTML = `<div class="card stack"><h2>Something went wrong</h2><p class="muted">${esc(e.message)}</p><div><a class="btn" href="#/">Back to home</a></div></div>`;
  }
  $app.focus({ preventScroll: true });
  if (!h.startsWith('/p/')) document.querySelector('.actionbar')?.remove();
}

// ---------------- home ----------------
async function progressData() {
  const man = await getManifest();
  const attempts = await store.allAttempts(PROFILE);
  const byMod = {};
  let tot = { comp: 0, compCorrect: 0, fin: 0, finCorrect: 0, pending: 0 };
  for (const [pid, a] of Object.entries(attempts)) {
    const m = moduleOfParent(pid); byMod[m] = (byMod[m] || 0) + 1;
    const s = summarize(a.results); for (const k in tot) tot[k] += s[k];
  }
  const done = Object.keys(attempts).length;
  const acc = moduleAccuracy(attempts);
  return { man, attempts, byMod, done, total: man.total_parents, tot, acc };
}
const pctTxt = (x, n) => (n ? `${Math.round((100 * x) / n)}%` : '—');
const modTag = (m) => (m.id.startsWith('C') ? `Chapter ${m.id.slice(1)}` : m.id.startsWith('FINAL') ? 'Final Exam' : `Assessment ${m.id.slice(-1)}`);
const modName = (m) => m.title.split(': ').slice(1).join(': ') || m.title;
const covText = (p) => p.covers.map((c) => `<span class="tag">${esc(c)}</span>`).join('');
function chapterCard(m, d) {
  const p = Math.round((100 * d) / m.parents), full = d === m.parents;
  return `<a class="card mc" href="#/m/${m.id}"><div class="hd"><div class="chno">${String(m.id.slice(1)).padStart(2, '0')}</div><div><div class="eyebrow">Chapter ${esc(m.id.slice(1))}</div><h3>${esc(modName(m))}</h3></div></div>
    <div class="meta"><span>${d} / ${m.parents} questions</span><span>${p}%</span></div><div class="bar"><i style="width:${p}%"></i></div>
    <div class="foot">${full ? '<span class="pill on">✓ Completed</span>' : d ? '<span class="pill blue">In progress</span>' : '<span class="pill">Not started</span>'}<span class="btn primary">${full ? 'Review' : d ? 'Continue' : 'Start'}</span></div></a>`;
}
function examCard(m, d, part) {
  const p = Math.round((100 * d) / m.parents), full = d === m.parents, fin = kindOf(m.id) === 'f';
  const label = full ? 'Review' : d ? 'Continue' : fin ? 'Start final exercise' : 'Start assessment';
  return `<a class="${fin ? 'finc' : 'asmc'}" href="#/m/${m.id}"><div class="ico">${fin ? '🏆' : 'A' + esc(m.id.slice(-1))}</div>
    <div><div class="eyebrow">${fin ? 'Final Exam Exercise' : esc(modTag(m))}</div><h2>${esc(fin ? 'Final Exam Practice' : modName(m))}</h2>
      <div class="sub">${m.parents} questions · ${fin ? 'full exam format covering every chapter' : 'exam-style practice'}</div><div class="tags">${covText(part)}</div></div>
    <div class="side2"><div class="meta"><span>${d} / ${m.parents}</span><span>${p}%</span></div><div class="bar"><i style="width:${p}%"></i></div><span class="btn ${fin ? 'goldbtn' : 'amber'}">${label}</span></div></a>`;
}
async function viewDashboard() {
  const { man, byMod, done, total, tot } = await progressData();
  const pct = (100 * done) / total; const bi = badgeIndex(done, total);
  let next = null;
  for (const m of man.modules) if ((byMod[m.id] || 0) < m.parents) { next = m; break; }
  const nextBadge = bi >= 9 ? null : bi < 0 ? 1 : (bi + 1) * 10;
  $app.innerHTML = `
  <div class="hero"><div><div class="eyebrow">${esc(session?.semester || 'MAT112 · Business Mathematics')}${session ? ' · ' + esc(session.className || session.classId || '') : ''}</div><h1>My Learning</h1>
    <p>${session ? `${esc(session.name || session.matric)} · ${esc(session.matric)}` : 'Preview mode — answers are saved on this device only'}</p>
    <span class="badgepill">${medal(bi, 'xs')} ${bi < 0 ? 'Unranked — check your first question' : `Level ${bi + 1} · ${BADGES[bi]}`}</span></div>
    <div class="ring" style="--p:${pct.toFixed(1)}%"><div><b>${Math.floor(pct)}%</b><small>complete</small></div></div></div>
  <div class="stats">
    <div class="card stat"><small>Questions done</small><strong>${done}</strong><small>of ${total}</small></div>
    <div class="card stat"><small>Correct on check</small><strong>${pctTxt(tot.compCorrect, tot.comp)}</strong><small>${tot.compCorrect} / ${tot.comp} answers</small></div>
    <div class="card stat"><small>Next badge</small><strong>${nextBadge ? `${nextBadge}%` : '—'}</strong><small>${nextBadge ? `${BADGES[bi + 1]} at ${nextBadge}% complete` : 'Top badge reached'}</small></div>
  </div>
  ${next ? `<div class="card row between"><div><div class="eyebrow">${done ? 'Continue where you stopped' : 'Start here'}</div><b>${esc(modTag(next))} · ${esc(modName(next))}</b> <span class="muted">— ${byMod[next.id] || 0} of ${next.parents} done</span></div><a class="btn primary" href="#/m/${next.id}">${done ? 'Continue →' : 'Start →'}</a></div>` : ''}
  <div class="path">${groupParts(man.modules).map((part) => `<div class="parthead">${esc(part.label)}</div>
    ${part.chapters.length ? `<div class="chgrid">${part.chapters.map((m) => chapterCard(m, byMod[m.id] || 0)).join('')}</div>` : ''}
    ${part.end ? examCard(part.end, byMod[part.end.id] || 0, part) : ''}`).join('')}</div>`;
  document.title = 'MATIX · Home';
  idlePrefetch();
}
function idlePrefetch() { // warm the offline cache for every module once
  (window.requestIdleCallback || setTimeout)(async () => { for (const m of (await getManifest()).modules) getModule(m.id).catch(() => {}); });
}
async function viewProgress() {
  const { man, byMod, done, total, tot, acc } = await progressData(); const bi = badgeIndex(done, total);
  const me = Object.fromEntries(man.modules.map((m) => [m.id, accPct(acc[m.id])]));
  $app.innerHTML = `
  <div class="sectionhead"><div><div class="eyebrow">My Progress</div><h1>My Performance</h1></div></div>
  <div class="card row">${medal(bi)}<div style="flex:1;min-width:200px"><div class="eyebrow">Current badge</div><h2>${bi < 0 ? 'Unranked' : BADGES[bi]}</h2>
    <small>${done} of ${total} questions completed (${((100 * done) / total).toFixed(1)}%)</small><div class="bar" style="margin-top:6px"><i style="width:${(100 * done) / total}%"></i></div></div></div>
  ${twoRadars(man.modules, me)}
  <p class="small muted" style="text-align:center">Accuracy = answers correct when checked ÷ answers checked. Theory answers awaiting lecturer review are not counted.</p>
  <div class="two"><div class="card stack"><h3>Accuracy by module</h3>${accuracyBars(man.modules, me)}</div>
  <div class="card stack"><h3>Completion by module</h3><div class="abars">${man.modules.map((m) => { const d = byMod[m.id] || 0, k = kindOf(m.id);
    return `<div class="abar ${k}"><b><a href="#/m/${m.id}">${esc(modTag(m))}</a></b><div class="t"><i style="width:${(100 * d) / m.parents}%"></i></div><span class="v">${d} / ${m.parents}</span></div>`; }).join('')}</div>
    <small class="muted">${tot.pending ? `${tot.pending} theory answer(s) awaiting lecturer review.` : ''}</small></div></div>
  <div class="card stack"><h2>Badges</h2><small>Badges follow the share of questions you have completed, not accuracy.</small>
    <div class="badgegrid">${BADGES.map((n, j) => `<div class="badgebox">${medal(j <= bi ? j : -1)}<b>${n}</b><span class="muted">${j === 0 ? '1–9' : j === 9 ? '90–100' : `${j * 10}–${j * 10 + 9}`}%</span></div>`).join('')}</div></div>`;
  document.title = 'MATIX · My Progress';
}

// ---------------- module ----------------
function previewText(p) {
  const b = p.blocks[0]; return (b?.text || '').replace(/\s+/g, ' ').slice(0, 160);
}
async function viewModule(id) {
  const mod = await getModule(id); const man = await getManifest(); const mm = man.modules.find((x) => x.id === id);
  const attempts = await store.allAttempts(PROFILE);
  const drafts = await Promise.all(mod.parents.map((p) => store.getDraft(PROFILE, p.id)));
  const done = mod.parents.filter((p) => attempts[p.id]).length; const k = kindOf(id);
  const part = groupParts(man.modules).find((p) => p.end?.id === id);
  const p = Math.round((100 * done) / mod.parents.length);
  $app.innerHTML = `
  <div class="mhead ${k}"><div style="min-width:0"><div class="eyebrow">${esc(modTag(mm))}${part ? ' · covers ' + esc(part.covers.join(', ')) : ''}</div><h1>${esc(k === 'f' ? 'Final Exam Practice' : modName(mm))}</h1>
    <div class="small ${k === 'f' ? '' : 'muted'}">${mod.parents.length} questions · each question can be checked once</div></div>
    <div class="mprog"><div class="meta"><span>${done} / ${mod.parents.length} done</span><span>${p}%</span></div><div class="bar"><i style="width:${p}%"></i></div><a class="btn" href="#/">‹ Back</a></div></div>
  <div class="qlist">
  ${mod.parents.map((pp, i) => {
    const a = attempts[pp.id]; const s = a ? summarize(a.results) : null;
    const draft = drafts[i] && Object.keys(drafts[i].values || {}).length;
    const cls = a ? 'ok' : draft ? 'wip' : '';
    const pill = a ? (s.pending ? '<span class="pill warn">Submitted</span>' : '<span class="pill on">✓ Checked</span>') : draft ? '<span class="pill blue">Draft saved</span>' : '<span class="pill">Not attempted</span>';
    return `<a class="qrow ${cls}" href="#/p/${encodeURIComponent(pp.id)}"><div class="n">${pp.n}</div><div style="min-width:0"><b>Question ${pp.n}</b><small>${esc(previewText(pp))}</small></div>${pill}
      <span class="btn sm ${a ? '' : 'primary'}">${a ? 'Review' : draft ? 'Continue' : 'Open'}</span></a>`;
  }).join('')}
  </div>`;
  document.title = `MATIX · ${mod.title}`;
}

// ---------------- parent question ----------------
let current = null; // { mod, parent, model, values, attempt, errors, saveTimer }

function sourceTable(v) {
  if (!v) return '';
  const t = v.source_table || v;
  const headers = t.headers || t.columns;
  if (headers && t.rows) {
    return `<div class="tablewrap"><table class="src"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  if (v.type === 'promissory_note') {
    return `<div class="card" style="background:#fbfaf5;border-style:dashed">
      <div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(v.amount)}</b><span>${esc(v.date)}</span></div>
      ${v.number ? `<div class="small muted">No. ${esc(v.number)}</div>` : ''}
      <p style="margin:8px 0">${esc(v.body)}</p>${v.due ? `<div class="small">Due: ${esc(v.due)}</div>` : ''}
      <div style="text-align:right;font-style:italic">${esc(v.signature || '')}</div></div>`;
  }
  return '';
}

function marksFor(parent, uid) {
  const m = parent.marks.find((x) => x.uid === uid);
  const n = m?.printed_terminal_marks ?? m?.printed_marks;
  return n ? `<span class="marks">(${n} mark${n > 1 ? 's' : ''})</span>` : '';
}

const WORDY = /^[a-z]{3,}(_[a-z]+)+$|^[a-z]{5,}$/i;
function prettyName(f) {
  if (f.policy === 'THEORY_REVIEW') return esc(f.prompt);
  const id = f.id;
  if (id === 'formula_choice' || id === 'formula') return 'Formula';
  if (WORDY.test(id)) { const t = id.replace(/_/g, ' '); return esc(t.charAt(0).toUpperCase() + t.slice(1)); }
  return `<span class="sym" data-tex="${esc(symTex(id))}">${esc(id)}</span>`;
}
function cleanUnit(u) { return String(u || '').replace(/\s*\((C2 locked|stored ISO)\)/g, '').trim(); }
function fieldLabel(f) {
  const u = cleanUnit(f.unit);
  const unit = u && !['choice', 'free text', 'source name', 'date', 'DD/MM/YYYY'].includes(u) ? `<span class="unit">${esc(u)}</span>` : '';
  return `${prettyName(f)}${f.final ? ' <span class="chip done" style="font-size:10px">final</span>' : ''}${unit}`;
}
function renderSyms(root = $app) {
  if (!window.katex) return;
  for (const el of root.querySelectorAll('.sym[data-tex]')) { window.katex.render(el.dataset.tex, el, { throwOnError: false, strict: 'ignore' }); el.removeAttribute('data-tex'); }
}

function resultHtml(f, res, value) {
  if (!res) return '';
  if (res.status === 'pending_review') {
    return `<div class="result pend"><span class="tag">Awaiting lecturer review</span></div>${f.reference ? `<div class="ref"><b>Reference:</b> ${esc(f.reference)}</div>` : ''}`;
  }
  const ok = res.status === 'correct';
  return `<div class="result ${ok ? 'ok' : 'bad'}"><span class="tag">${ok ? '✓ Correct' : '✗ Incorrect'}</span>${ok ? '' : `<span>Answer: <b>${esc(expectedText(f))}</b></span>`}</div>`;
}

function inputHtml(uid, f, values, locked) {
  const k = vkey(uid, f.id); const v = values[k]; const dis = locked ? 'disabled' : '';
  const id = 'f_' + btoa(unescape(encodeURIComponent(k))).replace(/[^A-Za-z0-9]/g, '');
  switch (f.type) {
    case 'choice':
      return { id, html: `<div class="choices" role="radiogroup" aria-labelledby="${id}_l">${f.options.map((o) =>
        `<label><input type="radio" name="${id}" value="${esc(o.id)}" data-k="${esc(k)}" ${v === o.id ? 'checked' : ''} ${dis}> ${esc(o.label)}</label>`).join('')}</div>` };
    case 'duration_exact':
      return { id, html: `<div class="duo"><input id="${id}" type="text" inputmode="numeric" data-k="${esc(k)}" data-part="y" value="${esc(v?.y)}" ${dis} aria-label="years"> years
        <input type="text" inputmode="numeric" data-k="${esc(k)}" data-part="m" value="${esc(v?.m)}" ${dis} aria-label="months"> months</div>` };
    case 'free_text_or_formula': case 'manual_review':
      return { id, html: `<textarea id="${id}" data-k="${esc(k)}" ${dis} placeholder="Write your answer">${esc(v)}</textarea>` };
    case 'date':
      return { id, html: `<input id="${id}" type="text" inputmode="numeric" autocomplete="off" placeholder="DD/MM/YYYY" data-k="${esc(k)}" value="${esc(v)}" ${dis}>` };
    default:
      return { id, html: `<input id="${id}" type="text" inputmode="${f.type === 'integer' ? 'numeric' : 'decimal'}" autocomplete="off" spellcheck="false" data-k="${esc(k)}" value="${esc(v)}" ${dis}>` };
  }
}

function fieldRow(uid, f, st) {
  const k = vkey(uid, f.id);
  const res = st.attempt?.results?.[k];
  const err = st.errors?.[k];
  const wide = ['free_text_or_formula', 'manual_review'].includes(f.type);
  if (!f.check) { // read-only shared reference: the student's own earlier value, never a key
    const ov = readonlyValue(st.values, f);
    return `<div class="field"><span class="lab">${fieldLabel(f)}</span><div class="ro" data-ro="${esc(k)}">${ov ? `<b>${esc(ov)}</b> <span class="small">(your answer above)</span>` : 'Filled from your earlier answer'}</div></div>`;
  }
  const inp = inputHtml(uid, f, st.values, !!st.attempt);
  const cls = res ? (res.status === 'correct' ? 'ok' : res.status === 'pending_review' ? 'pend' : 'bad') : '';
  return `<div class="field ${wide ? 'full' : ''} ${cls} ${err ? 'has-err' : ''}" data-field="${esc(k)}">
    ${f.type === 'choice' || f.type === 'duration_exact' ? `<span class="lab" id="${inp.id}_l">${fieldLabel(f)}</span>` : `<label for="${inp.id}">${fieldLabel(f)}</label>`}
    ${inp.html}
    ${err ? `<div class="err">${err === 'blank' ? 'Required' : 'Use a plain number (e.g. 15500 or 0.065)' + (f.type === 'date' ? ' — date as DD/MM/YYYY' : f.type === 'integer' ? ' — whole number' : '')}</div>` : ''}
    ${resultHtml(f, res)}
  </div>`;
}

function lfsHtml(items, st) {
  const parts = [];
  for (const it of items) for (const s of it.stages) {
    if (!s.eq || String(s.kind).startsWith('manual')) continue;
    parts.push(`<div class="eq" data-stage="${esc(it.uid)}|${esc(s.out)}"></div>`);
  }
  for (const it of items) if (it.route?.kind === 'method_select') parts.push(`<div class="eq" data-route-eq="${esc(it.uid)}"></div>`);
  if (!parts.length) return '';
  return `<div class="lfs" aria-live="polite"><div class="cap">YOUR WORKING (LIVE)</div>${parts.join('')}</div>`;
}

function renderLfs() {
  const st = current; if (!st || !window.katex) return;
  const get = (uid, fid) => st.values[vkey(uid, fid)];
  for (const el of $app.querySelectorAll('[data-stage]')) {
    const [uid, out] = el.dataset.stage.split('|');
    const it = st.mod.items[uid]; const s = it.stages.find((x) => x.out === out);
    let r = null;
    try { r = stageTex(s, (u, f) => {
      const fld = st.mod.items[u]?.fields.find((x) => x.id === f);
      return fld && !fld.check ? readonlyValue(st.values, fld) : get(u, f);
    }, s.choice_field ? get(uid, s.choice_field) : undefined); } catch (e) { r = null; }
    if (!r) { el.remove(); continue; }
    if (r.pending) { el.innerHTML = '<span class="hint">Choose a formula above to see it here.</span>'; continue; }
    window.katex.render(r.tex, el, { throwOnError: false, displayMode: true, strict: 'ignore', trust: false });
  }
  for (const el of $app.querySelectorAll('[data-route-eq]')) {
    const uid = el.dataset.routeEq; const it = st.mod.items[uid]; const sel = get(uid, '__route');
    if (!sel) { el.innerHTML = '<span class="hint">Choose a method above to see its formula.</span>'; continue; }
    let s;
    if (sel === 'retrospective') {
      const refs = it.route.retrospective.readonly_refs;
      s = { eq: it.route.retrospective.eq, out: 'B', operands: ['A0', 'R', 'k', 'm', 'n_paid'].map((sym) => refs[sym] ? { sym, uid: refs[sym].uid, fid: refs[sym].field_id } : { sym, uid, fid: sym }) };
    } else {
      const ch = get(uid, 'formula_choice'); if (!ch) { el.innerHTML = '<span class="hint">Choose a formula above to see it here.</span>'; continue; }
      s = { eq: it.route.prospective.eq_choice[ch], out: 'B', operands: ['R', 'k', 'm', 'n'].map((sym) => ({ sym, uid, fid: sym })) };
    }
    const r = stageTex(s, (u, f) => { const fld = st.mod.items[u]?.fields.find((x) => x.id === f); return fld && !fld.check ? readonlyValue(st.values, fld) : get(u, f); });
    if (r?.tex) window.katex.render(r.tex, el, { throwOnError: false, displayMode: true, strict: 'ignore' });
  }
}

function itemPanel(it, st, opts = {}) {
  const fields = itemFields(it, st.values);
  const sched = (st.parent.schedule || []).find((s) => s.source_uid === it.uid);
  const schedIds = new Set(sched ? sched.rows.flatMap((r) => r.field_ids) : []);
  let routeSel = '';
  if (it.route?.kind === 'method_select') {
    const k = routeKey(it.uid); const v = st.values[k];
    routeSel = `<div class="field ${st.errors?.[k] ? 'has-err' : ''}"><span class="lab">Method <span class="unit">your choice (not marked)</span></span>
      <div class="choices">${it.route.options.map((o) => `<label><input type="radio" name="${esc(k)}" value="${o.id}" data-k="${esc(k)}" ${v === o.id ? 'checked' : ''} ${st.attempt ? 'disabled' : ''}> ${esc(o.label)}</label>`).join('')}</div>
      ${st.errors?.[k] ? '<div class="err">Choose a method</div>' : ''}</div>`;
  }
  let prior = '';
  if (it.route?.kind === 'prior_choice') {
    const pv = st.values[vkey(it.route.prior.uid, it.route.prior.field_id)];
    prior = `<div class="field"><span class="lab">Bank chosen in (c)</span><div class="ro">${pv ? `<b>${esc(pv)}</b>` : 'Answer (c) first'}</div></div>`;
  }
  return `<div class="panel" data-item="${esc(it.uid)}">
    ${opts.title ? `<h3><span>${esc(opts.title)}</span>${opts.marks || ''}</h3>` : ''}
    <div class="fields">${routeSel}${prior}${fields.filter(({ f }) => !schedIds.has(f.id)).map(({ uid, f }) => fieldRow(uid, f, st)).join('')}</div>
    ${sched ? scheduleHtml(it, sched, st) : ''}
  </div>`;
}

function scheduleHtml(it, sched, st) {
  const byId = Object.fromEntries(it.fields.map((f) => [f.id, f]));
  return `<div class="tablewrap"><table class="src schedule"><thead><tr>${sched.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>
  ${sched.rows.map((r) => `<tr><td><b>${r.year}</b></td>${r.field_ids.map((fid) => {
    const f = byId[fid]; const k = vkey(it.uid, fid); const res = st.attempt?.results?.[k];
    const cls = res ? (res.status === 'correct' ? 'ok' : 'bad') : '';
    return `<td class="${cls}" data-field="${esc(k)}"><input type="text" inputmode="decimal" aria-label="Year ${r.year} ${esc(fid)}" data-k="${esc(k)}" value="${esc(st.values[k])}" ${st.attempt ? 'disabled' : ''} ${st.errors?.[k] ? 'style="border-color:var(--bad)"' : ''}>
      ${res && res.status !== 'correct' ? `<div class="exp">Answer: ${esc(expectedText(f))}</div>` : ''}</td>`;
  }).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function lockedLayoutPanel(st) {
  const lay = st.parent.layout;
  const fieldsByUid = Object.fromEntries(st.model.items.map((it) => [it.uid, Object.fromEntries(it.fields.map((f) => [f.id, f]))]));
  const rows = lay.order.map(({ uid, fid }) => fieldsByUid[uid]?.[fid] ? fieldRow(uid, fieldsByUid[uid][fid], st) : '').join('');
  return `<div class="panel"><div class="fields">${rows}</div></div>`;
}

function parentBody(st) {
  const { parent, mod } = st;
  const visuals = parent.visuals.map((v) => sourceTable(mod.visuals[v])).join('');
  let html = '';
  if (parent.layout) {
    for (const b of parent.blocks) html += b.kind === 'prompt' ? `<p class="prompt">${esc(b.text)} ${marksFor(parent, b.uid)}</p>` : `<div class="qtext qbox"><p>${esc(b.text)}</p></div>`;
    return html + visuals + lockedLayoutPanel(st) + lfsHtml(st.model.items, st);
  }
  let visualsShown = false;
  const showVisuals = () => { if (visualsShown) return ''; visualsShown = true; return visuals; };
  for (const b of parent.blocks) {
    if (b.kind === 'text') { html += `<div class="qtext qbox"><p>${esc(b.text)} ${marksFor(parent, b.uid)}</p></div>${showVisuals()}${itemPanel(mod.items[b.uid], st)}${lfsHtml([mod.items[b.uid]], st)}`; }
    else if (b.kind === 'context') { html += `<div class="qtext qbox"><p>${esc(b.text)}</p></div>${showVisuals()}`; }
    else if (b.kind === 'prompt') { html += `<p class="prompt">${esc(b.text)} ${marksFor(parent, b.uid)}</p>${itemPanel(mod.items[b.uid], st)}${lfsHtml([mod.items[b.uid]], st)}`; }
    else if (b.kind === 'block') {
      html += `<div class="qtext qbox"><p>${esc(b.text)}</p></div>${showVisuals()}`;
      for (const u of b.members) html += itemPanel(mod.items[u], st, { title: `Part ${subLabel(u)}`, marks: b.marks_in_text ? '' : marksFor(parent, u) }) + lfsHtml([mod.items[u]], st);
    }
  }
  return html + showVisuals();
}

async function viewParent(pid) {
  const mod = await getModule(moduleOfParent(pid));
  const idx = mod.parents.findIndex((p) => p.id === pid);
  if (idx < 0) throw new Error('Question not found');
  const parent = mod.parents[idx];
  const attempt = await store.getAttempt(PROFILE, pid);
  const draft = attempt ? null : await store.getDraft(PROFILE, pid);
  current = { mod, parent, model: parentModel(mod, parent), values: { ...(attempt?.values || draft?.values || {}) }, attempt, errors: null };
  drawParent(idx);
  document.title = `MATIX · ${mod.title.split(':')[0]} Q${parent.n}`;
}

function drawParent(idx = current.mod.parents.findIndex((p) => p.id === current.parent.id)) {
  const st = current; const { mod, parent } = st;
  const prev = mod.parents[idx - 1], next = mod.parents[idx + 1];
  const s = st.attempt ? summarize(st.attempt.results) : null;
  $app.innerHTML = `
  <div class="sectionhead"><div><div class="eyebrow">${esc(modTag(mod))} · ${esc(modName(mod))}</div><h1>Question ${parent.n} <small style="font-size:14px;letter-spacing:0">of ${mod.parents.length}</small></h1></div>
    <div class="row">${st.attempt ? '<span class="pill on">Completed</span>' : '<span class="pill blue">One Check Answer</span>'}<a class="btn" href="#/m/${mod.id}">Back</a></div></div>
  ${s ? `<div class="summary">
      ${s.fin ? `<span class="pill ${s.finCorrect === s.fin ? 'on' : 'warn'}">Final answer ${s.finCorrect}/${s.fin}</span>` : ''}
      <span class="pill ${s.compCorrect === s.comp ? 'on' : 'warn'}">Components ${s.compCorrect}/${s.comp}</span>
      ${s.pending ? `<span class="pill warn">${s.pending} awaiting review</span>` : ''}</div>` : ''}
  <section class="card stack" id="qbody">${parentBody(st)}</section>
  <div class="navrow">${prev ? `<a class="btn" href="#/p/${encodeURIComponent(prev.id)}">‹ Previous</a>` : '<span></span>'}
    ${next ? `<a class="btn" href="#/p/${encodeURIComponent(next.id)}">Next ›</a>` : `<a class="btn" href="#/m/${mod.id}">Back to module</a>`}</div>`;
  let bar = document.querySelector('.actionbar');
  if (!bar) { bar = document.createElement('div'); bar.className = 'actionbar'; document.body.appendChild(bar); }
  bar.innerHTML = st.attempt
    ? `<div class="inner"><span class="status">Checked ${new Date(st.attempt.committedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span>${next ? `<a class="btn primary" href="#/p/${encodeURIComponent(next.id)}">Next ›</a>` : `<a class="btn primary" href="#/m/${mod.id}">Done</a>`}</div>`
    : `<div class="inner"><span class="status" id="savestate">Draft saved on this device</span><button class="btn primary" id="checkBtn">Check Answer</button></div>`;
  bar.querySelector('#checkBtn')?.addEventListener('click', onCheck);
  renderSyms();
  renderLfs();
}

// input handling (event delegation)
$app.addEventListener('input', (e) => {
  const el = e.target; const k = el.dataset?.k; if (!k || !current || current.attempt) return;
  if (el.dataset.part) current.values[k] = { ...(current.values[k] || {}), [el.dataset.part]: el.value };
  else current.values[k] = el.type === 'radio' ? (el.checked ? el.value : current.values[k]) : el.value;
  if (current.errors?.[k]) { delete current.errors[k]; el.closest('[data-field]')?.classList.remove('has-err'); el.closest('[data-field]')?.querySelector('.err')?.remove(); }
  if (el.type === 'radio' && (k.endsWith('|__route'))) { drawParent(); }
  else {
    for (const ro of $app.querySelectorAll('[data-ro]')) {
      const [u, f] = ro.dataset.ro.split('|'); const fld = itemFields(current.mod.items[u], current.values).find((x) => x.f.id === f)?.f;
      const ov = fld ? readonlyValue(current.values, fld) : null;
      ro.innerHTML = ov ? `<b>${esc(ov)}</b> <span class="small">(your answer above)</span>` : 'Filled from your earlier answer';
    }
    requestAnimationFrame(renderLfs);
  }
  scheduleSave();
});
$app.addEventListener('change', (e) => { if (e.target.type === 'radio') e.target.dispatchEvent(new Event('input', { bubbles: true })); });

function scheduleSave() {
  clearTimeout(current.saveTimer);
  const st = current; const el = document.getElementById('savestate'); if (el) el.textContent = 'Saving draft…';
  st.saveTimer = setTimeout(async () => { await store.putDraft(PROFILE, st.parent.id, { values: st.values }); const e2 = document.getElementById('savestate'); if (e2) e2.textContent = 'Draft saved on this device'; }, 400);
}


async function onCheck() {
  const st = current;
  const errors = validateParent(st.model, st.values);
  if (Object.keys(errors).length) {
    st.errors = errors; drawParent();
    document.querySelector('.has-err')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const el = document.getElementById('savestate'); if (el) el.textContent = `${Object.keys(errors).length} item(s) to complete — attempt not used`;
    return;
  }
  const go = await modal(`<h2>Check your answers?</h2><p>You have <b>one</b> Check Answer for this question. After checking, your answers are locked and the correct answers are shown.</p>
    <div class="row"><button class="btn" data-r="no">Not yet</button><button class="btn primary" data-r="ok">Check Answer</button></div>`);
  if (go?.r !== 'ok') return;
  const r = checkParent(st.model, st.values);
  if (!r.ok) { st.errors = r.errors; drawParent(); return; }
  const attempt = { values: st.values, results: r.results, committedAt: Date.now(), attemptId: crypto.randomUUID(), bank: (await getManifest()).bank_version };
  const c = await store.commitAttempt(PROFILE, st.parent.id, attempt);
  st.attempt = c.ok ? attempt : c.existing; st.values = { ...st.attempt.values }; st.errors = null;
  await store.deleteDraft(PROFILE, st.parent.id).catch(() => {});
  drawParent();
  syncNow();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------------- about / badges ----------------
async function viewAbout() {
  const { done, total } = await progressData(); const bi = badgeIndex(done, total);
  $app.innerHTML = `
  <div class="sectionhead"><div><div class="eyebrow">MATIX</div><h1>Help</h1></div></div>
  <section class="card"><h2>How checking works</h2><ul class="small">
    <li>Each question has <b>one</b> Check Answer. Incomplete or badly formatted answers are not counted — fix them and try again.</li>
    <li>Type plain numbers only: <code>15500</code>, <code>0.065</code>. No commas, no "RM".</li>
    <li>Rates are decimals unless the box says %. Calculated rates/times and money values need at least 4 decimal places; final answers at least 2 (rounded or truncated).</li>
    <li>Dates as DD/MM/YYYY. Each box is checked on its own; a wrong earlier value does not change how later boxes are checked.</li></ul></section>
  ${session ? `<section class="card"><h2>Account</h2><p class="small">${esc(session.name || '')} · ${esc(session.matric)}</p><p class="small muted">${syncText()}</p>
    <button class="btn" id="syncBtn">Sync now</button> <button class="btn danger" id="logoutBtn">Sign out</button></section>`
  : `<section class="card"><h2>This device</h2><p class="muted small">Preview data is stored only in this browser.</p>
    <button class="btn danger" id="resetBtn">Clear my local test data</button></section>`}`;
  document.getElementById('syncBtn')?.addEventListener('click', () => syncNow(true));
  document.getElementById('logoutBtn')?.addEventListener('click', doLogout);
  document.getElementById('resetBtn')?.addEventListener('click', async () => {
    const ok = await modal('<h2>Clear local test data?</h2><p>This removes all drafts and checked answers saved in this browser. Testing only.</p><div class="row"><button class="btn" data-r="no">Cancel</button><button class="btn danger" data-r="ok">Clear</button></div>');
    if (ok?.r === 'ok') { await store.clearProfile(PROFILE); location.hash = '#/'; }
  });
}

// ---------------- login / session / sync (Checkpoint B) ----------------
let syncInfo = { at: null, pending: 0, error: null, running: false };
function syncText() {
  if (syncInfo.running) return 'Syncing…';
  if (syncInfo.error) return `Not synced yet (${syncInfo.error}) — your answers are safe on this device`;
  if (syncInfo.pending) return `${syncInfo.pending} answer(s) waiting to sync`;
  return syncInfo.at ? `All answers synced · ${new Date(syncInfo.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : 'Not synced yet';
}
function renderUserChip() {
  const el = document.querySelector('.topbar-right a[href="#/about"]');
  if (el) el.setAttribute('aria-label', session ? 'Account and settings' : 'About and settings');
}
async function syncNow(manual = false) {
  if (!cloud || session?.kind !== 'student' || syncInfo.running) return;
  if (!navigator.onLine) { const all = await store.allAttempts(PROFILE); syncInfo.pending = Object.values(all).filter((a) => !a.synced).length; updateSyncText(); return; }
  syncInfo.running = true; updateSyncText();
  try {
    const man = await getManifest();
    const r = await runSync({ profile: PROFILE, matric: session.matric, classId: session.classId, modules: man.modules.map((m) => m.id), store, cloud, moduleOf: moduleOfParent });
    const { done, byMod, tot, total, acc } = await progressData();
    await cloud.writeProgress(session.matric, { classId: session.classId, name: session.name || '', done, total, byModule: byMod, accByModule: acc, ...tot, badge: badgeIndex(done, total), bank: man.bank_version });
    syncInfo = { at: Date.now(), pending: 0, error: null, running: false };
    if (r.conflicts || r.adopt.length || r.remove.length) { if (location.hash.startsWith('#/p/') && current) { const pid = current.parent.id; const a = await store.getAttempt(PROFILE, pid); if ((a?.attemptId) !== (current.attempt?.attemptId)) route(); } else if (!location.hash.startsWith('#/p/')) route(); }
  } catch (e) {
    console.warn('sync', e); const all = await store.allAttempts(PROFILE);
    syncInfo = { ...syncInfo, running: false, error: navigator.onLine ? `will retry: ${e.code || e.message || e}`.slice(0, 120) : 'offline', pending: Object.values(all).filter((a) => !a.synced).length };
  }
  updateSyncText();
}
function syncClass() { return syncInfo.running ? 'sync run' : syncInfo.error || syncInfo.pending ? 'sync warn' : syncInfo.at ? 'sync ok' : 'sync'; }
function updateSyncText() { for (const el of document.querySelectorAll('#syncstate')) { el.textContent = syncText(); el.className = syncClass(); } }
window.addEventListener('online', () => syncNow());
setInterval(() => syncNow(), 120000);

async function startSession(user) {
  if (!user) { session = null; localStorage.removeItem('matix.session'); return; }
  const cached = JSON.parse(localStorage.getItem('matix.session') || 'null');
  if (cloud.isStudentEmail(user.email)) {
    const matric = cloud.matricOf(user.email);
    let s = cached && cached.matric === matric ? cached : null;
    if (navigator.onLine || !s) {
      try {
        const r = await cloud.getRoster(matric); const cfg = await cloud.getConfig();
        if (!r || !r.active) { await cloud.logout(); session = null; localStorage.removeItem('matix.session'); return; }
        const cls = (await cloud.listClasses().catch(() => [])).find((c) => c.id === r.classId);
        s = { kind: 'student', matric, name: r.name, classId: r.classId, className: cls?.name || r.classId, semester: cfg.semester || 'S' };
      } catch (e) { if (!s) throw e; }
    }
    session = s; PROFILE = `${s.semester}:${s.matric}`;
    localStorage.setItem('matix.session', JSON.stringify(s));
    syncNow();
  } else {
    const role = await cloud.staffRole(user);
    session = { kind: 'staff', ...role, emailVerified: user.emailVerified };
  }
}
async function doLogout() {
  if (session?.kind === 'student') {
    const all = await store.allAttempts(PROFILE);
    const unsynced = Object.values(all).filter((a) => !a.synced).length;
    if (unsynced) {
      const ok = await modal(`<h2>Sign out?</h2><p>${unsynced} checked answer(s) have not reached the server yet. They stay on this device and sync next time you sign in here.</p><div class="row"><button class="btn" data-r="no">Stay</button><button class="btn danger" data-r="ok">Sign out</button></div>`);
      if (ok?.r !== 'ok') return;
    }
  }
  await cloud.logout(); session = null; localStorage.removeItem('matix.session'); location.hash = '#/'; route();
}

let loginRole = 'student';
async function viewLogin(msg = '') {
  document.querySelector('.actionbar')?.remove();
  const stu = loginRole === 'student';
  $app.innerHTML = `<div class="login"><div class="card">
    <div class="eyebrow">Business Mathematics</div><h1>MAT112<br>Smart Intervention</h1><p class="muted">MATIX · Student &amp; Lecturer Portal</p>
    <div class="role"><button type="button" class="${stu ? 'active' : ''}" data-role="student">Student</button><button type="button" class="${stu ? '' : 'active'}" data-role="staff">Lecturer</button></div>
    <form class="stack" id="loginForm" autocomplete="on">
      ${stu ? `<label>Matric Number<input id="matric" type="text" inputmode="numeric" autocomplete="username" required></label>`
        : `<label>Email<input id="semail" type="email" autocomplete="email" required></label><label>Password<input id="spass" type="password" autocomplete="current-password" required minlength="8"></label>`}
      <button class="btn primary" type="submit">Login</button>
      ${stu ? '' : '<div class="row"><button class="btn soft" type="button" id="signupBtn">Create staff account</button><button class="btn" type="button" id="forgotBtn">Forgot password</button></div>'}
    </form>
    <div id="loginMsg" class="small" role="alert" style="color:var(--bad)">${esc(msg)}</div>
    <small>${stu ? 'Only registered MAT112 students. Your matric number is your password.' : 'Staff accounts need a verified email and must be added by the admin.'}</small>
  </div></div>`;
  const m = document.getElementById('loginMsg');
  const say = (t, bad = true) => { m.textContent = t; m.style.color = bad ? 'var(--bad)' : 'var(--ok)'; };
  for (const b of $app.querySelectorAll('[data-role]')) b.addEventListener('click', () => { loginRole = b.dataset.role === 'student' ? 'student' : 'staff'; viewLogin(); });
  const form = document.getElementById('loginForm');
  const busy = (on) => form.querySelectorAll('button').forEach((x) => { x.disabled = on; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); busy(true); say('Signing in…', false); m.style.color = 'var(--muted)';
    try {
      if (stu) await cloud.studentLogin(document.getElementById('matric').value);
      else await cloud.staffLogin(document.getElementById('semail').value, document.getElementById('spass').value);
      m.textContent = '';
    } catch (err) { say(err.message); busy(false); }
  });
  document.getElementById('signupBtn')?.addEventListener('click', async () => {
    try { await cloud.staffSignup(document.getElementById('semail').value, document.getElementById('spass').value); say('Account created. Check your email and click the verification link, then log in.', false); }
    catch (err) { say(err.message); }
  });
  document.getElementById('forgotBtn')?.addEventListener('click', async () => {
    try { await cloud.resetStaffPassword(document.getElementById('semail').value); say('Password reset email sent (if the account exists).', false); }
    catch (err) { say(err.message); }
  });
  document.title = 'MATIX · Login';
}

// ---------------- boot ----------------
netStatus();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // When a new version takes over, reload once so the page runs the new code (not the old cached copy).
  const hadController = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').then((r) => r.update()).catch(() => {});
}
if (FIREBASE_ENABLED) {
  $app.innerHTML = '<div class="loading">Loading…</div>';
  import('./cloud.js').then((c) => {
    cloud = c;
    let first = true;
    c.onAuth(async (user) => {
      try { await startSession(user); } catch (e) { console.error(e); session = null; }
      if (first || true) { first = false; route(); }
    });
  }).catch((e) => { console.error(e); $app.innerHTML = '<div class="card"><h2>Cannot start</h2><p class="muted">Please check your connection and reload.</p></div>'; });
} else route();
