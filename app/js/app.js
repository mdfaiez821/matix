// MATIX student app (Checkpoint A: local-first, single device profile).
import * as store from './store.js';
import { expectedText } from './checker.js';
import { stageTex, symTex } from './lfs.js';
import {
  vkey, routeKey, subLabel, itemFields, parentModel, validateParent, checkParent, summarize, readonlyValue, BADGES, badgeIndex,
} from './model.js';
import { esc, medal, modal } from './ui.js';
import { FIREBASE_ENABLED } from './firebase-config.js';
import { runSync } from './sync.js';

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
  const el = document.getElementById('net');
  el.textContent = navigator.onLine ? '' : 'Offline — practice continues';
  el.className = 'net' + (navigator.onLine ? '' : ' off');
}
async function route() {
  const h = decodeURIComponent(location.hash.slice(1) || '/');
  renderUserChip();
  try {
    if (FIREBASE_ENABLED && !session) { await viewLogin(); return; }
    if (session?.kind === 'staff') { const staff = await import('./staff.js'); await staff.route(h, { $app, cloud, session, getManifest, getModule, logout: doLogout }); return; }
    if (h.startsWith('/m/')) await viewModule(h.slice(3));
    else if (h.startsWith('/p/')) await viewParent(h.slice(3));
    else if (h === '/about') await viewAbout();
    else await viewDashboard();
  } catch (e) {
    console.error(e);
    $app.innerHTML = `<div class="card"><h2>Something went wrong</h2><p class="muted">${esc(e.message)}</p><a class="btn" href="#/">Back to dashboard</a></div>`;
  }
  $app.focus({ preventScroll: true });
  if (!h.startsWith('/p/')) document.querySelector('.actionbar')?.remove();
}

// ---------------- dashboard ----------------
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
  return { man, attempts, byMod, done, total: man.total_parents, tot };
}
async function viewDashboard() {
  const { man, byMod, done, total, tot, attempts } = await progressData();
  const pct = (100 * done) / total; const bi = badgeIndex(done, total);
  const pctTxt = (x, n) => (n ? `${Math.round((100 * x) / n)}%` : '—');
  let next = null;
  for (const m of man.modules) if ((byMod[m.id] || 0) < m.parents) { next = m; break; }
  $app.innerHTML = `
  ${session ? `<div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 16px">
     <div><b>${esc(session.name || session.matric)}</b><div class="small muted">${esc(session.matric)} · ${esc(session.className || session.classId || '')}</div></div>
     <div class="small muted" id="syncstate">${syncText()}</div></div>`
    : '<div class="notice">Preview mode — answers are saved on this device only.</div>'}
  <section class="card hero">
    <div class="row">${medal(bi)}
      <div style="flex:1">
        <small>YOUR ACHIEVEMENT</small>
        <h1>${bi < 0 ? 'Unranked' : BADGES[bi]}</h1>
        <div>${done} / ${total} questions completed · ${pct.toFixed(1)}%</div>
        <div class="bar" role="progressbar" aria-valuenow="${pct.toFixed(0)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
      </div>
    </div>
    <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
      ${next ? `<a class="btn gold" href="#/m/${next.id}">${done ? 'Continue' : 'Start'}: ${esc(next.title.split(':')[0])}</a>` : ''}
      <a class="btn ghost" href="#/about">Badges</a>
    </div>
  </section>
  <div class="stats">
    <div class="stat"><b>${done}</b><span>Questions completed</span></div>
    <div class="stat"><b>${pctTxt(tot.finCorrect, tot.fin)}</b><span>Final answer accuracy (${tot.finCorrect}/${tot.fin})</span></div>
    <div class="stat"><b>${pctTxt(tot.compCorrect, tot.comp)}</b><span>Component accuracy (${tot.compCorrect}/${tot.comp})</span></div>
    <div class="stat"><b>${tot.pending}</b><span>Awaiting lecturer review</span></div>
  </div>
  <h2>Modules</h2>
  <div class="modules">
  ${man.modules.map((m, i) => {
    const d = byMod[m.id] || 0, p = (100 * d) / m.parents;
    const [tag, rest] = m.title.split(': ');
    return `<a class="module ${m.id.startsWith('ASSESS') || m.id.startsWith('FINAL') ? 'assess' : ''}" href="#/m/${m.id}">
      <span class="num">${m.id.startsWith('C') ? m.id : m.id.startsWith('FINAL') ? 'FE' : 'A' + m.id.slice(-1)}</span>
      <span><b>${esc(rest || tag)}</b><div class="meta">${esc(tag)} · ${m.parents} questions</div><div class="bar"><i style="width:${p}%"></i></div></span>
      <span class="pct">${d}/${m.parents}</span></a>`;
  }).join('')}
  </div>`;
  document.title = 'MATIX · Dashboard';
  idlePrefetch();
}
function idlePrefetch() { // warm the offline cache for every module once
  (window.requestIdleCallback || setTimeout)(async () => { for (const m of (await getManifest()).modules) getModule(m.id).catch(() => {}); });
}

// ---------------- module ----------------
function previewText(p) {
  const b = p.blocks[0]; return (b?.text || '').replace(/\s+/g, ' ').slice(0, 140);
}
async function viewModule(id) {
  const mod = await getModule(id);
  const attempts = await store.allAttempts(PROFILE);
  const drafts = await Promise.all(mod.parents.map((p) => store.getDraft(PROFILE, p.id)));
  const done = mod.parents.filter((p) => attempts[p.id]).length;
  $app.innerHTML = `
  <div class="crumbs"><a href="#/">Dashboard</a> › ${esc(mod.title.split(':')[0])}</div>
  <section class="card"><h1>${esc(mod.title)}</h1>
    <div class="muted small">${done} of ${mod.parents.length} questions completed</div>
    <div class="bar"><i style="width:${(100 * done) / mod.parents.length}%"></i></div></section>
  <div class="plist">
  ${mod.parents.map((p, i) => {
    const a = attempts[p.id]; const s = a ? summarize(a.results) : null;
    const chip = a ? (s.pending ? '<span class="chip wait">Submitted</span>' : '<span class="chip done">Completed</span>')
      : (drafts[i] && Object.keys(drafts[i].values || {}).length ? '<span class="chip draft">In progress</span>' : '<span class="chip todo">Not attempted</span>');
    return `<a class="pitem" href="#/p/${encodeURIComponent(p.id)}"><span class="n">${p.n}</span><span class="t">${esc(previewText(p))}</span>${chip}</a>`;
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
    for (const b of parent.blocks) html += b.kind === 'prompt' ? `<p class="prompt">${esc(b.text)} ${marksFor(parent, b.uid)}</p>` : `<div class="qtext"><p>${esc(b.text)}</p></div>`;
    return html + visuals + lockedLayoutPanel(st) + lfsHtml(st.model.items, st);
  }
  let visualsShown = false;
  const showVisuals = () => { if (visualsShown) return ''; visualsShown = true; return visuals; };
  for (const b of parent.blocks) {
    if (b.kind === 'text') { html += `<div class="qtext"><p>${esc(b.text)} ${marksFor(parent, b.uid)}</p></div>${showVisuals()}${itemPanel(mod.items[b.uid], st)}${lfsHtml([mod.items[b.uid]], st)}`; }
    else if (b.kind === 'context') { html += `<div class="qtext"><p>${esc(b.text)}</p></div>${showVisuals()}`; }
    else if (b.kind === 'prompt') { html += `<p class="prompt">${esc(b.text)} ${marksFor(parent, b.uid)}</p>${itemPanel(mod.items[b.uid], st)}${lfsHtml([mod.items[b.uid]], st)}`; }
    else if (b.kind === 'block') {
      html += `<div class="qtext"><p>${esc(b.text)}</p></div>${showVisuals()}`;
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
  <div class="crumbs"><a href="#/">Dashboard</a> › <a href="#/m/${mod.id}">${esc(mod.title.split(':')[0])}</a> › Question ${parent.n}</div>
  <section class="card">
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><h2>Question ${parent.n} <span class="muted small">of ${mod.parents.length}</span></h2>
      ${st.attempt ? '<span class="chip done">Completed</span>' : '<span class="chip todo">One Check Answer</span>'}</div>
    ${s ? `<div class="summary">
      ${s.fin ? `<span class="chip ${s.finCorrect === s.fin ? 'done' : 'todo'}">Final answer ${s.finCorrect}/${s.fin}</span>` : ''}
      <span class="chip ${s.compCorrect === s.comp ? 'done' : 'todo'}">Components ${s.compCorrect}/${s.comp}</span>
      ${s.pending ? `<span class="chip wait">${s.pending} awaiting review</span>` : ''}</div>` : ''}
    <div id="qbody">${parentBody(st)}</div>
    <div class="navrow">${prev ? `<a class="btn" href="#/p/${encodeURIComponent(prev.id)}">‹ Previous</a>` : '<span></span>'}
      ${next ? `<a class="btn" href="#/p/${encodeURIComponent(next.id)}">Next ›</a>` : `<a class="btn" href="#/m/${mod.id}">Back to module</a>`}</div>
  </section>`;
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
  <div class="crumbs"><a href="#/">Dashboard</a> › About</div>
  <section class="card"><h2>Achievement badges</h2><p class="muted small">Badges follow the share of questions you have completed (not accuracy).</p>
    <div class="badgegrid">${BADGES.map((n, j) => `<div class="badgebox">${medal(j <= bi ? j : -1)}<b>${n}</b><span class="muted">${j === 0 ? '1–9' : j === 9 ? '90–100' : `${j * 10}–${j * 10 + 9}`}%</span></div>`).join('')}</div></section>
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
    const { done, byMod, tot, total } = await progressData();
    await cloud.writeProgress(session.matric, { classId: session.classId, name: session.name || '', done, total, byModule: byMod, ...tot, badge: badgeIndex(done, total), bank: man.bank_version });
    syncInfo = { at: Date.now(), pending: 0, error: null, running: false };
    if (r.conflicts || r.adopt.length || r.remove.length) { if (location.hash.startsWith('#/p/') && current) { const pid = current.parent.id; const a = await store.getAttempt(PROFILE, pid); if ((a?.attemptId) !== (current.attempt?.attemptId)) route(); } else if (!location.hash.startsWith('#/p/')) route(); }
  } catch (e) {
    console.warn('sync', e); const all = await store.allAttempts(PROFILE);
    syncInfo = { ...syncInfo, running: false, error: navigator.onLine ? 'will retry' : 'offline', pending: Object.values(all).filter((a) => !a.synced).length };
  }
  updateSyncText();
}
function updateSyncText() { const el = document.getElementById('syncstate'); if (el) el.textContent = syncText(); }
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

async function viewLogin(msg = '') {
  document.querySelector('.actionbar')?.remove();
  $app.innerHTML = `
  <section class="card hero" style="text-align:center"><h1>MAT112 Practice</h1><p style="color:#cfe0f2;margin:0">Business Mathematics · individual self-learning</p></section>
  <section class="card" style="max-width:420px;margin:0 auto 14px">
    <h2>Student sign in</h2>
    <form id="stuForm" class="fields" autocomplete="on">
      <div class="field full"><label for="matric">Matric number</label><input id="matric" type="text" inputmode="numeric" autocomplete="username" required></div>
      <div id="stuMsg" class="small" role="alert" style="color:var(--bad)">${esc(msg)}</div>
      <button class="btn primary" type="submit">Sign in</button>
    </form>
  </section>
  <details class="card" style="max-width:420px;margin:0 auto"><summary><b>Lecturer / admin</b></summary>
    <form id="staffForm" class="fields" style="margin-top:12px">
      <div class="field full"><label for="semail">Email</label><input id="semail" type="email" autocomplete="email" required></div>
      <div class="field full"><label for="spass">Password</label><input id="spass" type="password" autocomplete="current-password" required minlength="8"></div>
      <div id="staffMsg" class="small" role="alert"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" type="submit">Sign in</button>
        <button class="btn" type="button" id="signupBtn">Create staff account</button><button class="btn" type="button" id="forgotBtn">Forgot password</button></div>
      <p class="small muted">Staff accounts need a verified email and must be added by the admin.</p>
    </form></details>`;
  const busy = (form, on) => form.querySelectorAll('button').forEach((b) => { b.disabled = on; });
  document.getElementById('stuForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target; busy(f, true); const m = document.getElementById('stuMsg'); m.textContent = 'Signing in…'; m.style.color = 'var(--muted)';
    try { await cloud.studentLogin(document.getElementById('matric').value); m.textContent = ''; }
    catch (err) { m.style.color = 'var(--bad)'; m.textContent = err.message; busy(f, false); }
  });
  const staffMsg = (t, bad) => { const m = document.getElementById('staffMsg'); m.textContent = t; m.style.color = bad ? 'var(--bad)' : 'var(--ok)'; };
  document.getElementById('staffForm').addEventListener('submit', async (e) => {
    e.preventDefault(); busy(e.target, true);
    try { await cloud.staffLogin(document.getElementById('semail').value, document.getElementById('spass').value); }
    catch (err) { staffMsg(err.message, true); busy(e.target, false); }
  });
  document.getElementById('signupBtn').addEventListener('click', async () => {
    try { await cloud.staffSignup(document.getElementById('semail').value, document.getElementById('spass').value); staffMsg('Account created. Check your email and click the verification link, then sign in.'); }
    catch (err) { staffMsg(err.message, true); }
  });
  document.getElementById('forgotBtn').addEventListener('click', async () => {
    try { await cloud.resetStaffPassword(document.getElementById('semail').value); staffMsg('Password reset email sent (if the account exists).'); }
    catch (err) { staffMsg(err.message, true); }
  });
  document.title = 'MATIX · Sign in';
}

// ---------------- boot ----------------
netStatus();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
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
