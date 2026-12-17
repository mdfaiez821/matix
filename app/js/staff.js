// Lecturer (view-only, own classes) and admin pages. All access is enforced again by Firestore rules.
import { esc, medal, modal, download, csv, pct, act, toast, setChrome } from './ui.js';
import { BADGES, badgeIndex, vkey } from './model.js';
import { expectedText } from './checker.js';
import { IS_PROD } from './firebase-config.js';
import { kindOf, longLabel, shortLabel, accPct, bandColor, twoRadars, accuracyBars } from './viz.js';

let ctx;
const nav = () => '';
function staffChrome(h) {
  const admin = ctx.session.role === 'admin';
  const items = [['/', admin ? 'Overview' : 'My Classes', '⌂', admin ? 'Overview' : 'Classes'], ['/performance', 'Performance Analysis', '◎', 'Analysis'], ['/results', 'Results by Module', '▤', 'Results']];
  if (admin) items.push(['/admin/students', 'Student Management', '☰', 'Students'], ['/admin/classes', 'Class Setup', '▦', 'Setup'],
    ['/admin/lecturers', 'Lecturers', '☺', 'Lecturers'], ['/admin/semester', 'Semester & Export', '⇩', 'Semester'], ['/admin/selftest', 'Rules Test', '✓', 'Rules']);
  const active = h.startsWith('/class/') || h.startsWith('/student/') ? '/' : h.split('?')[0];
  setChrome({ title: admin ? 'Admin Console' : 'Lecturer Console', sub: `${ctx.session.email} · ${admin ? 'Admin' : 'Lecturer (view only)'}`,
    nav: items.map((x, i) => [x[0], admin ? `${String(i + 1).padStart(2, '0')}  ${x[1]}` : x[1], x[2], x[3]]), active, foot: `MAT112 · MATIX · build 17B.5${IS_PROD ? '' : ' · TEST'}`,
    actions: '<button type="button" class="btn" id="soBtn">Logout</button>' });
}
const heading = (t, d = '', btn = '') => `<div class="sectionhead"><div><div class="eyebrow">${esc(d)}</div><h1>${esc(t)}</h1></div>${btn}</div>`;

export async function route(h, c) {
  ctx = c; const { $app, session } = c;
  document.querySelector('.actionbar')?.remove();
  staffChrome(h);
  document.getElementById('soBtn')?.addEventListener('click', ctx.logout);
  if (session.role === 'unverified') return msgPage('Verify your email', `We sent a verification link to <b>${esc(session.email)}</b>. Click it, then sign out and sign in again.`, true);
  if (session.role === 'none') return msgPage('No staff access', `<b>${esc(session.email)}</b> is not registered as a lecturer. Ask the admin to add this email.`);
  try {
    const [path, qs] = h.split('?'); const q = new URLSearchParams(qs || '');
    if (path === '/performance') await performancePage(q);
    else if (path === '/results') await resultsPage(q);
    else if (h.startsWith('/class/')) await classPage(h.slice(7));
    else if (h.startsWith('/student/')) { const [cls, m] = h.slice(9).split('/'); await studentPage(cls, m); }
    else if (session.role === 'admin' && h === '/admin/students') await adminStudents();
    else if (session.role === 'admin' && h === '/admin/classes') await adminClasses();
    else if (session.role === 'admin' && h === '/admin/lecturers') await adminLecturers();
    else if (session.role === 'admin' && h === '/admin/semester') await adminSemester();
    else if (session.role === 'admin' && h === '/admin/selftest') await adminSelfTest();
    else await home();
  } catch (e) {
    console.error(e);
    $app.innerHTML = nav(session.role) + `<div class="card"><h2>Could not load</h2><p class="muted">${esc(e.message)}</p></div>`;
  }
}
function msgPage(title, html, resend) {
  ctx.$app.innerHTML = `<section class="card"><h2>${title}</h2><p>${html}</p>${resend ? '<button class="btn" id="rs">Resend email</button> ' : ''}</section>`;
  document.getElementById('rs')?.addEventListener('click', async () => { await ctx.cloud.resendVerification(); document.getElementById('rs').textContent = 'Sent'; });
}
async function myClasses() {
  const all = await ctx.cloud.listClasses();
  return ctx.session.role === 'admin' ? all : all.filter((c) => (ctx.session.classIds || []).includes(c.id));
}

// ---------------- classes overview ----------------
async function home() {
  const classes = await myClasses();
  const man = await ctx.getManifest();
  const stats = await Promise.all(classes.map(async (c) => {
    const [roster, prog] = await Promise.all([ctx.cloud.classRoster(c.id), ctx.cloud.classProgress(c.id)]);
    const done = prog.reduce((s, p) => s + (p.done || 0), 0);
    return { c, n: roster.length, active: prog.filter((p) => p.done).length, avg: roster.length ? done / roster.length / man.total_parents : 0 };
  }));
  ctx.$app.innerHTML = nav(ctx.session.role) + `
  ${heading(ctx.session.role === 'admin' ? 'Semester Dashboard' : 'My Classes', ctx.session.role === 'admin' ? 'All classes' : 'Lecturer · view only')}
  <div class="grid">${stats.map(({ c, n, active, avg }) => `<div class="card chapter"><div class="row between"><span class="eyebrow">${esc(c.id)}</span><span class="pill blue">${n} students</span></div>
    <h3>${esc(c.name || c.id)}</h3><small>${active} started · average completion ${(avg * 100).toFixed(1)}%</small><div class="progress"><i style="width:${avg * 100}%"></i></div>
    <div><a class="btn primary" href="#/class/${encodeURIComponent(c.id)}">Open class</a></div></div>`).join('') || '<div class="card muted">No classes assigned yet.</div>'}</div>`;
}

// ---------------- class table ----------------
async function classPage(classId) {
  const man = await ctx.getManifest();
  const [roster, prog, classes] = await Promise.all([ctx.cloud.classRoster(classId), ctx.cloud.classProgress(classId), myClasses()]);
  const cls = classes.find((c) => c.id === classId) || { id: classId, name: classId };
  const pm = Object.fromEntries(prog.map((p) => [p.matric, p]));
  const rows = roster.sort((a, b) => a.name.localeCompare(b.name)).map((r) => ({ r, p: pm[r.matric] || {} }));
  const modTot = Object.fromEntries(man.modules.map((m) => [m.id, 0]));
  for (const { p } of rows) for (const [k, v] of Object.entries(p.byModule || {})) modTot[k] = (modTot[k] || 0) + v;
  ctx.$app.innerHTML = nav(ctx.session.role) + `
  <div class="crumbs"><a href="#/">Classes</a> › ${esc(cls.name)}</div>
  ${heading(cls.name, 'Class', '<button class="btn primary" id="exp">Export (Excel CSV)</button>')}<section class="card">
    <label class="small"><input type="checkbox" id="onlyIdle"> Show only students not started</label></section>
  <section class="card"><h2>Module completion (class average)</h2>
    ${man.modules.map((m) => { const v = rows.length ? modTot[m.id] / rows.length / m.parents : 0; return `<div class="small" style="display:grid;grid-template-columns:150px 1fr 50px;gap:8px;align-items:center;margin:4px 0"><span>${esc(m.title.split(':')[0])}</span><div class="bar" style="margin:0"><i style="width:${v * 100}%"></i></div><b>${Math.round(v * 100)}%</b></div>`; }).join('')}</section>
  <section class="card"><div class="tablewrap"><table class="src" id="tbl"><thead><tr><th>Name</th><th>Matric</th><th>Completed</th><th>Badge</th><th>Final acc.</th><th>Component acc.</th><th>Review</th><th>Last sync</th></tr></thead><tbody>
  ${rows.map(({ r, p }) => { const bi = badgeIndex(p.done || 0, man.total_parents); return `<tr data-idle="${p.done ? 0 : 1}">
    <td><a href="#/student/${encodeURIComponent(classId)}/${encodeURIComponent(r.matric)}">${esc(r.name)}</a>${r.active ? '' : ' <span class="chip todo">inactive</span>'}</td><td>${esc(r.matric)}</td>
    <td>${p.done || 0} / ${man.total_parents} (${((100 * (p.done || 0)) / man.total_parents).toFixed(1)}%)</td><td>${bi < 0 ? '—' : BADGES[bi]}</td>
    <td>${pct(p.finCorrect || 0, p.fin || 0)}</td><td>${pct(p.compCorrect || 0, p.comp || 0)}</td><td>${p.pending || 0}</td>
    <td class="small">${p.updatedAt?.toDate ? p.updatedAt.toDate().toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '—'}</td></tr>`; }).join('')}
  </tbody></table></div></section>`;
  document.getElementById('onlyIdle').addEventListener('change', (e) => { for (const tr of document.querySelectorAll('#tbl tbody tr')) tr.style.display = e.target.checked && tr.dataset.idle !== '1' ? 'none' : ''; });
  document.getElementById('exp').addEventListener('click', () => {
    const head = ['Name', 'Matric', 'Class', 'Completed', 'Total', 'Completion %', 'Badge', 'Final correct', 'Final evaluated', 'Components correct', 'Components evaluated', 'Awaiting review', ...man.modules.map((m) => m.id)];
    const body = rows.map(({ r, p }) => { const bi = badgeIndex(p.done || 0, man.total_parents); return [r.name, r.matric, cls.name, p.done || 0, man.total_parents, ((100 * (p.done || 0)) / man.total_parents).toFixed(2), bi < 0 ? '' : BADGES[bi], p.finCorrect || 0, p.fin || 0, p.compCorrect || 0, p.comp || 0, p.pending || 0, ...man.modules.map((m) => (p.byModule || {})[m.id] || 0)]; });
    download(`MATIX_${cls.name}_${new Date().toISOString().slice(0, 10)}.csv`, csv([head, ...body]), 'text/csv');
  });
}

// ---------------- one student (read-only) ----------------
async function studentPage(classId, matric) {
  const man = await ctx.getManifest();
  const [r, attempts] = await Promise.all([ctx.cloud.getRoster(matric), ctx.cloud.studentAttempts(matric, classId)]);
  const byMod = {};
  for (const [pid, a] of Object.entries(attempts)) (byMod[pid.split('::')[0]] ||= []).push([pid, a]);
  const mods = await Promise.all(man.modules.map((m) => ctx.getModule(m.id)));
  ctx.$app.innerHTML = nav(ctx.session.role) + `
  <div class="crumbs"><a href="#/">Classes</a> › <a href="#/class/${encodeURIComponent(classId)}">${esc(classId)}</a> › ${esc(r?.name || matric)}</div>
  ${heading(r?.name || matric, 'Student')}<section class="card"><p class="small muted">${esc(matric)} · ${Object.keys(attempts).length} / ${man.total_parents} questions checked</p></section>
  ${mods.map((mod) => { const list = (byMod[mod.id] || []).sort((a, b) => (mod.parents.findIndex((p) => p.id === a[0]) - mod.parents.findIndex((p) => p.id === b[0])));
    return `<details class="card"><summary><b>${esc(mod.title)}</b> — ${list.length}/${mod.parents.length}</summary>
    ${list.map(([pid, a]) => { const p = mod.parents.find((x) => x.id === pid); if (!p) return '';
      const comps = Object.entries(a.results || {});
      return `<div class="panel"><h3><span>Question ${p.n}</span><span class="small muted">${a.at ? new Date(a.at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : ''}</span></h3>
      <div class="tablewrap"><table class="src"><thead><tr><th>Box</th><th>Answer given</th><th>Result</th><th>Stored answer</th></tr></thead><tbody>
      ${comps.map(([k, res]) => { const [uid, fid] = k.split('|'); const f = mod.items[uid]?.fields.find((x) => x.id === fid) || (mod.items[uid]?.route?.retrospective?.route_fields || []).find((x) => x.id === fid);
        const v = a.values?.[k]; return `<tr><td>${esc(uid.split('::').pop())} · ${esc(fid)}</td><td>${esc(typeof v === 'object' ? `${v?.y}y ${v?.m}m` : v)}</td>
        <td>${res.status === 'correct' ? '<span class="chip done">correct</span>' : res.status === 'pending_review' ? '<span class="chip wait">review</span>' : '<span class="chip" style="background:var(--bad-soft);color:var(--bad)">incorrect</span>'}</td>
        <td class="small">${f ? esc(expectedText(f)).slice(0, 160) : ''}</td></tr>`; }).join('')}</tbody></table></div>
      </div>`; }).join('') || '<p class="small muted">Nothing checked yet.</p>'}</details>`; }).join('')}`;
}


// ---------------- shared: class picker + per-student module numbers ----------------
async function classData(classId) {
  const [roster, prog] = await Promise.all([ctx.cloud.classRoster(classId), ctx.cloud.classProgress(classId)]);
  const pm = Object.fromEntries(prog.map((p) => [p.matric, p]));
  return roster.filter((r) => r.active !== false).sort((a, b) => a.name.localeCompare(b.name)).map((r) => ({ r, p: pm[r.matric] || {} }));
}
const accRow = (p, modules) => Object.fromEntries(modules.map((m) => [m.id, accPct((p.accByModule || {})[m.id])]));
const compRow = (p, modules) => Object.fromEntries(modules.map((m) => { const d = (p.byModule || {})[m.id] || 0; return [m.id, d ? Math.round((100 * d) / m.parents) : null]; }));
function classAvg(rows, modules) {
  return Object.fromEntries(modules.map((m) => { const v = rows.map((x) => x[m.id]).filter((x) => x != null); return [m.id, v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null]; }));
}
const go = (path, params) => { location.hash = `#${path}?${new URLSearchParams(params)}`; };
const fmtTime = (t) => (t?.toDate ? t.toDate().toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '—');

// ---------------- picker: two rows of buttons; results appear only after both are chosen ----------------
const sortedClasses = (cs) => cs.slice().sort((x, y) => x.id.localeCompare(y.id));
function pickRow(n, label, done, key, items, cur) {
  return `<div class="prow"><div class="plab ${done ? 'done' : ''}"><i>${done ? '✓' : n}</i>${esc(label)}</div><div class="pchips">
    ${items.map((it) => `<button type="button" class="pch ${it.cls || ''} ${cur === it.v ? 'on' : ''}" data-pk="${key}" data-v="${esc(it.v)}" title="${esc(it.title || it.t)}">${esc(it.t)}</button>`).join('')}</div></div>`;
}
function pickerEmpty(missing, chosen) {
  return `<div class="pempty"><b>Choose ${esc(missing.join(' and '))} above</b><span>Results appear after both rows are selected.</span>
    <div class="psteps">${chosen.map(([ok, t]) => `<span class="${ok ? 'ok' : ''}">${esc(t)}</span>`).join('')}</div></div>`;
}
function bindPicker(path, state) {
  for (const b of document.querySelectorAll('[data-pk]')) b.addEventListener('click', () => {
    const next = { ...state }; next[b.dataset.pk] = state[b.dataset.pk] === b.dataset.v ? '' : b.dataset.v;
    const params = Object.fromEntries(Object.entries(next).filter(([, v]) => v)); go(path, params);
  });
}
const modChip = (m) => ({ v: m.id, t: shortLabel(m.id), cls: kindOf(m.id) === 'c' ? '' : kindOf(m.id), title: `${longLabel(m.id)} · ${m.title.split(': ').slice(1).join(': ') || m.title}` });

// ---------------- performance analysis: class heatmap + two radars + bars ----------------
async function performancePage(q) {
  const [classes, man] = await Promise.all([myClasses(), ctx.getManifest()]);
  const sub = ctx.session.role === 'admin' ? 'Admin' : 'Lecturer · view only';
  if (!classes.length) { ctx.$app.innerHTML = heading('Performance Analysis', sub) + '<div class="card muted">No classes assigned yet.</div>'; return; }
  const classId = classes.some((c) => c.id === q.get('class')) ? q.get('class') : '';
  const metric = ['accuracy', 'completion'].includes(q.get('show')) ? q.get('show') : '';
  const pick = `<div class="card picker">${pickRow(1, 'Class', !!classId, 'class', sortedClasses(classes).map((c) => ({ v: c.id, t: c.id, title: c.name || c.id })), classId)}
    <div class="pdiv"></div>${pickRow(2, 'Show', !!metric, 'show', [{ v: 'accuracy', t: 'Accuracy %' }, { v: 'completion', t: 'Completion %' }], metric)}</div>`;
  if (!classId || !metric) {
    ctx.$app.innerHTML = heading('Performance Analysis', sub) + pick + pickerEmpty([!classId && 'a class', !metric && 'what to show'].filter(Boolean),
      [[!!classId, classId ? `✓ ${classId}` : '1 · Class'], [!!metric, metric ? `✓ ${metric === 'accuracy' ? 'Accuracy' : 'Completion'}` : '2 · Show']]);
    bindPicker('/performance', { class: classId, show: metric }); return;
  }
  const data = await classData(classId); const mods = man.modules;
  const rows = data.map(({ r, p }) => ({ r, v: metric === 'accuracy' ? accRow(p, mods) : compRow(p, mods), acc: accRow(p, mods) }));
  const avg = classAvg(rows.map((x) => x.v), mods), avgAcc = classAvg(rows.map((x) => x.acc), mods);
  const sel = rows.find((x) => x.r.matric === q.get('s')) || rows[0];
  ctx.$app.innerHTML = heading('Performance Analysis', sub) + pick + `
  <div class="pchosen">Showing <b>${esc(classId)}</b> · <b>${metric === 'accuracy' ? 'Accuracy %' : 'Completion %'}</b> · ${rows.length} students <button class="btn" id="pexp">Export CSV</button></div>
  <div class="lg2"><span><i style="background:#0d7a55"></i>≥85%</span><span><i style="background:#2f5bd3"></i>70–84%</span><span><i style="background:#c27a0e"></i>50–69%</span><span><i style="background:#b4232f"></i>&lt;50%</span><span><i style="background:#eef2f7;border:1px solid #dfe6ef"></i>Not started</span><span>· Click a name to see that student below</span></div>
  ${rows.length ? `<div class="hm"><table><thead><tr><th class="n">Student (${rows.length})</th>${mods.map((m) => `<th class="${kindOf(m.id)}">${esc(shortLabel(m.id))}</th>`).join('')}</tr></thead><tbody>
  ${rows.map((x) => `<tr class="${x === sel ? 'sel' : ''}"><td class="n" data-s="${esc(x.r.matric)}">${esc(x.r.name)}</td>${mods.map((m) => { const v = x.v[m.id]; return `<td class="c"><span class="${v == null ? 'e' : ''}" style="background:${bandColor(v)}">${v == null ? '·' : v}</span></td>`; }).join('')}</tr>`).join('')}
  <tr class="avg"><td class="n">Class average</td>${mods.map((m) => { const v = avg[m.id]; return `<td class="c"><span class="${v == null ? 'e' : ''}" style="background:${bandColor(v)}">${v ?? '·'}</span></td>`; }).join('')}</tr></tbody></table></div>` : '<div class="card muted">No students in this class yet.</div>'}
  <p class="small muted">Numbers update when each student's app syncs. Accuracy = answers correct when checked ÷ answers checked (theory awaiting review not counted).</p>
  ${sel ? `<div class="sectionhead"><div><div class="eyebrow">Selected student · ${esc(sel.r.matric)}</div><h2>${esc(sel.r.name)}</h2></div><a class="btn" href="#/student/${encodeURIComponent(classId)}/${encodeURIComponent(sel.r.matric)}">View answers</a></div>
    ${twoRadars(mods, sel.acc, avgAcc, sel.r.name.split(' ')[0])}
    <div class="card stack"><h3>Accuracy by module <small class="muted" style="font-weight:500">(grey tick = class average)</small></h3>${accuracyBars(mods, sel.acc, avgAcc)}</div>` : ''}`;
  bindPicker('/performance', { class: classId, show: metric });
  for (const td of document.querySelectorAll('td[data-s]')) td.addEventListener('click', () => go('/performance', { class: classId, show: metric, s: td.dataset.s }));
  document.getElementById('pexp').addEventListener('click', () => {
    const head = ['Matric', 'Name', 'Class', ...mods.map((m) => `${m.id} ${metric}%`)];
    download(`MATIX_${classId}_${metric}_${new Date().toISOString().slice(0, 10)}.csv`, csv([head, ...rows.map((x) => [x.r.matric, x.r.name, classId, ...mods.map((m) => x.v[m.id] ?? '')]), ['', 'Class average', classId, ...mods.map((m) => avg[m.id] ?? '')]]), 'text/csv');
  });
}

// ---------------- results by module (+ admin reset of one module for one student) ----------------
async function resultsPage(q) {
  const [classes, man] = await Promise.all([myClasses(), ctx.getManifest()]);
  const admin = ctx.session.role === 'admin'; const sub = admin ? 'Admin' : 'Lecturer · view only';
  if (!classes.length) { ctx.$app.innerHTML = heading('Results by Module', sub) + '<div class="card muted">No classes assigned yet.</div>'; return; }
  const classId = classes.some((c) => c.id === q.get('class')) ? q.get('class') : '';
  const mod = man.modules.find((m) => m.id === q.get('module'));
  const pick = `<div class="card picker">${pickRow(1, 'Class', !!classId, 'class', sortedClasses(classes).map((c) => ({ v: c.id, t: c.id, title: c.name || c.id })), classId)}
    <div class="pdiv"></div>${pickRow(2, 'Module', !!mod, 'module', man.modules.map(modChip), mod?.id)}</div>`;
  if (!classId || !mod) {
    ctx.$app.innerHTML = heading('Results by Module', sub) + pick + pickerEmpty([!classId && 'a class', !mod && 'a module'].filter(Boolean),
      [[!!classId, classId ? `✓ ${classId}` : '1 · Class'], [!!mod, mod ? `✓ ${shortLabel(mod.id)}` : '2 · Module']]);
    bindPicker('/results', { class: classId, module: mod?.id || '' }); return;
  }
  const [data, resets] = await Promise.all([classData(classId), admin ? ctx.cloud.listResets(classId).catch(() => []) : []]);
  const hist = resets.filter((x) => x.module === mod.id).sort((a, b) => (b.at?.seconds || 0) - (a.at?.seconds || 0));
  ctx.$app.innerHTML = heading('Results by Module', sub) + pick + `
  <div class="pchosen">Showing <b>${esc(classId)}</b> · <b>${esc(longLabel(mod.id))}</b> · ${data.length} students <button class="btn" id="rexp">Export CSV</button></div>
  ${admin ? `<div class="notice">Reset clears <b>one module for one student</b> so they can answer it again. Their checked answers are <b>kept in the reset history</b> (status RESET) and recorded in the audit log.</div>` : ''}
  <div class="card tablewrap"><table><thead><tr><th class="hide-sm">Matric</th><th>Name</th><th>Done</th><th>Accuracy</th><th class="hide-sm">Last sync</th>${admin ? '<th>Action</th>' : ''}</tr></thead><tbody>
  ${data.map(({ r, p }) => { const d = (p.byModule || {})[mod.id] || 0, a = accPct((p.accByModule || {})[mod.id]);
    return `<tr><td class="hide-sm">${esc(r.matric)}</td><td><a href="#/student/${encodeURIComponent(classId)}/${encodeURIComponent(r.matric)}">${esc(r.name)}</a></td><td>${d}&nbsp;/&nbsp;${mod.parents}</td>
    <td>${a == null ? '—' : `<span class="pill" style="background:${bandColor(a)};color:#fff">${a}%</span>`}</td><td class="small hide-sm">${fmtTime(p.updatedAt)}</td>
    ${admin ? `<td>${d ? `<button class="btn sm danger" data-reset="${esc(r.matric)}" data-name="${esc(r.name)}" data-n="${d}">Reset</button>` : '<span class="pill">No answers</span>'}</td>` : ''}</tr>`; }).join('') || `<tr><td colspan="6" class="muted">No students in this class.</td></tr>`}
  </tbody></table></div>
  ${admin ? `<div class="card stack"><h3>Reset history · ${esc(longLabel(mod.id))}</h3>${hist.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>Student</th><th>Answers kept</th><th>By</th></tr></thead><tbody>
    ${hist.map((x) => `<tr><td class="small">${fmtTime(x.at)}</td><td>${esc(x.matric)}</td><td>${x.count}</td><td class="small">${esc(x.actor)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small muted">No resets for this module in this class.</p>'}</div>` : ''}`;
  bindPicker('/results', { class: classId, module: mod.id });
  document.getElementById('rexp').addEventListener('click', () => {
    const head = ['Matric', 'Name', 'Class', 'Module', 'Done', 'Total', 'Accuracy %', 'Last sync'];
    download(`MATIX_${classId}_${mod.id}_${new Date().toISOString().slice(0, 10)}.csv`, csv([head, ...data.map(({ r, p }) => [r.matric, r.name, classId, mod.id, (p.byModule || {})[mod.id] || 0, mod.parents, accPct((p.accByModule || {})[mod.id]) ?? '', p.updatedAt?.toDate ? p.updatedAt.toDate().toISOString() : ''])]), 'text/csv');
  });
  for (const b of document.querySelectorAll('[data-reset]')) b.addEventListener('click', async () => {
    const res = await modal(`<h2>Reset ${esc(longLabel(mod.id))} for ${esc(b.dataset.name)}?</h2>
      <p>${b.dataset.n} checked question(s) will be moved to the reset history (status RESET). The original answers are kept, not deleted. The student can answer ${esc(longLabel(mod.id))} again after their app syncs.</p>
      <div class="row"><button class="btn" data-r="no">Cancel</button><button class="btn danger" data-r="ok">OK, reset</button></div>`);
    if (res?.r !== 'ok') return;
    if (await act(b, () => ctx.cloud.resetModule(b.dataset.reset, classId, mod.id, 'Admin reset'), `${longLabel(mod.id)} reset for ${b.dataset.name}`) !== undefined) resultsPage(q);
  });
}

// ---------------- admin: students ----------------
function parseRows(text, classes) {
  const rows = [], errors = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const cells = line.split(/\t|,|;/).map((x) => x.trim());
    if (i === 0 && /matri/i.test(cells[0])) continue; // header
    const [matric, name, cls] = cells;
    if (!/^[A-Za-z0-9]{6,20}$/.test(matric || '') || !name || !cls) { errors.push(`Line ${i + 1}: "${line}"`); continue; }
    rows.push({ matric: matric.toLowerCase(), name, classId: cls.replace(/[^A-Za-z0-9_-]/g, '').toUpperCase() });
  }
  return { rows, errors, newClasses: [...new Set(rows.map((r) => r.classId))].filter((c) => !classes.some((x) => x.id === c)) };
}
async function adminStudents() {
  const [roster, classes, cfg] = await Promise.all([ctx.cloud.listRoster(), ctx.cloud.listClasses(), ctx.cloud.getConfig()]);
  ctx.$app.innerHTML = nav('admin') + `
  ${heading('Student Management', 'Admin')}<section class="card"><p class="small muted">Semester: <b>${esc(cfg.semester || '(not set — set it under Semester)')}</b> · ${roster.length} students registered</p></section>
  <section class="card"><h2>Import list</h2>
    <p class="small">Paste one student per line: <code>matric, name, class</code> (from Excel you can copy three columns directly). Password is the matric number. Students are active immediately.</p>
    <textarea id="imp" style="width:100%;min-height:140px;border:1px solid #c9d2de;border-radius:10px;padding:10px" placeholder="2025123456, NUR AISYAH BINTI ALI, CS1102A"></textarea>
    <div style="margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn primary" id="impBtn">Check & import</button><span id="impMsg" class="small"></span></div></section>
  <section class="card"><h2>Registered</h2><input id="flt" type="text" placeholder="Search name / matric / class" style="width:100%;min-height:40px;border:1px solid #c9d2de;border-radius:10px;padding:8px;margin-bottom:8px">
    <div class="tablewrap"><table class="src" id="rt"><thead><tr><th>Matric</th><th>Name</th><th>Class</th><th>Status</th><th></th></tr></thead><tbody>
    ${roster.sort((a, b) => (a.classId + a.name).localeCompare(b.classId + b.name)).map((r) => `<tr><td>${esc(r.matric)}</td><td>${esc(r.name)}</td><td>${esc(r.classId)}</td>
      <td>${r.active ? '<span class="chip done">active</span>' : '<span class="chip todo">inactive</span>'}</td>
      <td><button class="btn" data-act="${esc(r.matric)}" data-on="${r.active ? 0 : 1}">${r.active ? 'Deactivate' : 'Activate'}</button> <button class="btn danger" data-del="${esc(r.matric)}">Delete</button></td></tr>`).join('')}
    </tbody></table></div></section>`;
  document.getElementById('flt').addEventListener('input', (e) => { const q = e.target.value.toLowerCase(); for (const tr of document.querySelectorAll('#rt tbody tr')) tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none'; });
  document.getElementById('impBtn').addEventListener('click', async () => {
    const { rows, errors, newClasses } = parseRows(document.getElementById('imp').value, classes);
    const msg = document.getElementById('impMsg');
    if (!cfg.semester) { msg.textContent = 'Set the semester name first (Semester page).'; msg.style.color = 'var(--bad)'; return; }
    if (!rows.length) { msg.textContent = errors.length ? `Nothing valid. ${errors.slice(0, 3).join(' ')}` : 'Paste the list first.'; msg.style.color = 'var(--bad)'; return; }
    const ok = await modal(`<h2>Import ${rows.length} students?</h2>${errors.length ? `<p class="small" style="color:var(--bad)">${errors.length} line(s) skipped: ${esc(errors.slice(0, 3).join(' '))}</p>` : ''}
      ${newClasses.length ? `<p class="small">New classes will be created: <b>${esc(newClasses.join(', '))}</b></p>` : ''}
      <p class="small muted">Accounts are created now (about 100 per hour per network). Any not created yet are created automatically at the student's first sign in.</p>
      <div class="row"><button class="btn" data-r="no">Cancel</button><button class="btn primary" data-r="ok">Import</button></div>`);
    if (ok?.r !== 'ok') return;
    const res = await act(document.getElementById('impBtn'), async () => {
      for (const c of newClasses) await ctx.cloud.saveClass(c, { name: c, semester: cfg.semester });
      msg.style.color = 'var(--muted)';
      return ctx.cloud.importStudents(rows, cfg.semester, (p) => { msg.textContent = p.phase === 'roster' ? `Saving list ${p.done}/${p.total}…` : `Creating accounts ${p.done}/${p.total}…`; });
    });
    if (!res) { msg.textContent = 'Import stopped — see the red message.'; msg.style.color = 'var(--bad)'; return; }
    msg.style.color = 'var(--ok)'; msg.textContent = `Done: ${rows.length} registered · ${res.created} accounts created · ${res.existed} already existed · ${res.deferred} will be created at first sign in.`;
    setTimeout(adminStudents, 3000);
  });
  for (const b of document.querySelectorAll('[data-act]')) b.addEventListener('click', async () => { if (await act(b, () => ctx.cloud.setStudentActive(b.dataset.act, b.dataset.on === '1').then(() => true), 'Updated')) adminStudents(); });
  for (const b of document.querySelectorAll('[data-del]')) b.addEventListener('click', async () => {
    const ok = await modal(`<h2>Delete ${esc(b.dataset.del)}?</h2><p>Removes the student, their progress and all checked answers from the database. This cannot be undone.</p><div class="row"><button class="btn" data-r="no">Cancel</button><button class="btn danger" data-r="ok">Delete</button></div>`);
    if (ok?.r !== 'ok') return;
    if (await act(b, async () => { await ctx.cloud.deleteStudent(b.dataset.del, (await ctx.getManifest()).modules.map((m) => m.id)); return true; }, 'Student deleted')) adminStudents();
  });
}

// ---------------- admin: classes & lecturers ----------------
async function adminClasses() {
  const [classes, cfg] = await Promise.all([ctx.cloud.listClasses(), ctx.cloud.getConfig()]);
  ctx.$app.innerHTML = nav('admin') + heading('Class Setup', 'Admin') + `<section class="card stack">
    <div class="fields"><div class="field"><label for="cid">Class code</label><input id="cid" type="text" placeholder="CS1102A"></div>
    <div class="field"><label for="cname">Display name</label><input id="cname" type="text" placeholder="CS110 2A"></div></div>
    <button class="btn primary" id="add" style="margin-top:8px">Save class</button></section>
    <section class="card"><table class="src"><thead><tr><th>Code</th><th>Name</th><th></th></tr></thead><tbody>
    ${classes.map((c) => `<tr><td>${esc(c.id)}</td><td>${esc(c.name)}</td><td><button class="btn danger" data-del="${esc(c.id)}">Delete</button></td></tr>`).join('')}</tbody></table></section>`;
  document.getElementById('add').addEventListener('click', async (e) => {
    const id = document.getElementById('cid').value.replace(/[^A-Za-z0-9_-]/g, '').toUpperCase(); if (!id) { toast('Enter a class code', 'err'); return; }
    const ok = await act(e.currentTarget, () => ctx.cloud.saveClass(id, { name: document.getElementById('cname').value.trim() || id, semester: cfg.semester || '' }).then(() => true), `Class ${id} saved`);
    if (ok) adminClasses();
  });
  for (const b of document.querySelectorAll('[data-del]')) b.addEventListener('click', async () => {
    const ok = await modal(`<h2>Delete class ${esc(b.dataset.del)}?</h2><p class="small">Students stay registered; move them first if needed.</p><div class="row"><button class="btn" data-r="no">Cancel</button><button class="btn danger" data-r="ok">Delete</button></div>`);
    if (ok?.r === 'ok' && await act(b, () => ctx.cloud.deleteClass(b.dataset.del).then(() => true), 'Class deleted')) adminClasses();
  });
}
async function adminLecturers() {
  const [lects, classes] = await Promise.all([ctx.cloud.listLecturers(), ctx.cloud.listClasses()]);
  ctx.$app.innerHTML = nav('admin') + heading('Lecturers', 'Admin') + `<section class="card stack">
    <p class="small muted">Lecturers can only view their own classes. They create their own password with "Create staff account" on the sign-in page using this exact email, then verify it.</p>
    <div class="fields"><div class="field"><label for="le">Email</label><input id="le" type="email"></div><div class="field"><label for="ln">Name</label><input id="ln" type="text"></div>
    <div class="field"><span class="lab">Classes</span><div class="choices">${classes.map((c) => `<label><input type="checkbox" value="${esc(c.id)}" class="lc"> ${esc(c.name)}</label>`).join('') || '<span class="small muted">Create classes first</span>'}</div></div></div>
    <button class="btn primary" id="add" style="margin-top:8px">Save lecturer</button></section>
    <section class="card"><table class="src"><thead><tr><th>Email</th><th>Name</th><th>Classes</th><th></th></tr></thead><tbody>
    ${lects.map((l) => `<tr><td>${esc(l.email)}</td><td>${esc(l.name)}</td><td>${esc((l.classIds || []).join(', '))}</td><td><button class="btn" data-edit="${esc(l.email)}">Edit</button> <button class="btn danger" data-del="${esc(l.email)}">Remove</button></td></tr>`).join('')}</tbody></table></section>`;
  document.getElementById('add').addEventListener('click', async (ev) => {
    const e = document.getElementById('le').value.trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(e)) { toast('Enter a valid email', 'err'); return; }
    const ok = await act(ev.currentTarget, () => ctx.cloud.saveLecturer(e, { name: document.getElementById('ln').value.trim(), classIds: [...document.querySelectorAll('.lc:checked')].map((x) => x.value), active: true }).then(() => true), `Lecturer ${e} saved`);
    if (ok) adminLecturers();
  });
  for (const b of document.querySelectorAll('[data-edit]')) b.addEventListener('click', () => {
    const l = lects.find((x) => x.email === b.dataset.edit); document.getElementById('le').value = l.email; document.getElementById('ln').value = l.name || '';
    for (const c of document.querySelectorAll('.lc')) c.checked = (l.classIds || []).includes(c.value); window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  for (const b of document.querySelectorAll('[data-del]')) b.addEventListener('click', async () => { if (await act(b, () => ctx.cloud.deleteLecturer(b.dataset.del).then(() => true), 'Lecturer removed')) adminLecturers(); });
}

// ---------------- admin: semester (D17-11) ----------------
let exportedThisSession = false;
async function adminSemester() {
  const cfg = await ctx.cloud.getConfig();
  ctx.$app.innerHTML = nav('admin') + heading('Semester & Export', 'Admin') + `<section class="card stack">
    <div class="fields"><div class="field"><label for="sem">Current semester name</label><input id="sem" type="text" value="${esc(cfg.semester || '')}" placeholder="MAC2027"></div></div>
    <button class="btn primary" id="saveSem" style="margin-top:8px">Save</button></section>
  <section class="card"><h2>1. Download archive</h2><p class="small">Downloads everything for this semester: an Excel-readable CSV summary and a complete JSON backup.</p>
    <button class="btn" id="exp">Download archive</button> <span id="expMsg" class="small"></span></section>
  <section class="card"><h2>2. Close semester</h2><p class="small">Deletes all students, progress, checked answers and reset history. Classes, lecturers, your admin account and the question bank stay. Only possible after step 1 in this session.</p>
    <button class="btn danger" id="close" ${exportedThisSession ? '' : 'disabled'}>Close semester…</button> <span id="closeMsg" class="small"></span></section>`;
  document.getElementById('saveSem').addEventListener('click', async (e) => {
    const v = document.getElementById('sem').value.trim(); if (!v) { toast('Enter a semester name first', 'err'); return; }
    const ok = await act(e.currentTarget, () => ctx.cloud.saveConfig({ semester: v }).then(() => true), `Semester saved: ${v}`);
    if (ok) adminSemester();
  });
  document.getElementById('exp').addEventListener('click', (ev) => act(ev.currentTarget, async () => {
    const m = document.getElementById('expMsg'); m.textContent = 'Preparing…';
    const data = await ctx.cloud.exportAll(); const man = await ctx.getManifest(); const sem = cfg.semester || 'semester';
    const ser = (o) => JSON.stringify(o, (k, v) => (v && typeof v === 'object' && typeof v.toDate === 'function' ? v.toDate().toISOString() : v), 1);
    download(`MATIX_${sem}_full_backup.json`, ser(data));
    const pm = Object.fromEntries(data.progress.map((p) => [p.id, p]));
    const head = ['Matric', 'Name', 'Class', 'Active', 'Completed', 'Total', 'Completion %', 'Badge', 'Final correct', 'Final evaluated', 'Components correct', 'Components evaluated', 'Awaiting review', ...man.modules.map((x) => x.id)];
    const rows = data.roster.map((r) => { const p = pm[r.id] || {}; const bi = badgeIndex(p.done || 0, man.total_parents);
      return [r.id, r.name, r.classId, r.active, p.done || 0, man.total_parents, ((100 * (p.done || 0)) / man.total_parents).toFixed(2), bi < 0 ? '' : BADGES[bi], p.finCorrect || 0, p.fin || 0, p.compCorrect || 0, p.comp || 0, p.pending || 0, ...man.modules.map((x) => (p.byModule || {})[x.id] || 0)]; });
    download(`MATIX_${sem}_summary.csv`, csv([head, ...rows]), 'text/csv');
    const comp = [['Matric', 'Module', 'Question', 'Item', 'Box', 'Answer', 'Result', 'Checked at']];
    for (const a of data.attempts) for (const [pid, at] of Object.entries(a.parents || {})) for (const [k, r] of Object.entries(at.results || {})) {
      const [uid, fid] = k.split('|'); comp.push([a.matric, a.module, pid, uid, fid, at.values?.[k], r.status, at.at ? new Date(at.at).toISOString() : '']);
    }
    download(`MATIX_${sem}_answers.csv`, csv(comp), 'text/csv');
    if (data.resets?.length) {
      const rs = [['Matric', 'Class', 'Module', 'Question', 'Item', 'Box', 'Answer', 'Result', 'Reset reason', 'Reset by', 'Reset at']];
      for (const x of data.resets) for (const [pid, at] of Object.entries(x.parents || {})) for (const [k, r] of Object.entries(at.results || {})) {
        const [uid, fid] = k.split('|'); rs.push([x.matric, x.classId, x.module, pid, uid, fid, at.values?.[k], r.status, x.reason, x.actor, x.at?.toDate ? x.at.toDate().toISOString() : '']);
      }
      download(`MATIX_${sem}_reset_history.csv`, csv(rs), 'text/csv');
    }
    exportedThisSession = true; m.textContent = `Downloaded: ${data.roster.length} students, ${comp.length - 1} answer rows. Keep these files safe.`;
    document.getElementById('close').disabled = false;
  }));
  document.getElementById('close').addEventListener('click', async () => {
    const sem = cfg.semester || '';
    const r = await modal(`<h2>Close semester ${esc(sem)}?</h2><p>All students, progress and checked answers will be permanently deleted. Type <b>${esc(sem)}</b> to confirm.</p>
      <div class="field full"><input type="text" name="confirm" autocomplete="off"></div><div class="row"><button class="btn" data-r="no">Cancel</button><button class="btn danger" data-r="ok">Delete all</button></div>`);
    if (r?.r !== 'ok' || r.vals.confirm !== sem || !sem) { if (r?.r === 'ok') document.getElementById('closeMsg').textContent = 'Name did not match — nothing deleted.'; return; }
    const n = await act(document.getElementById('close'), () => ctx.cloud.closeSemester((k) => { document.getElementById('closeMsg').textContent = `Deleting… ${k}`; }));
    if (n === undefined) return;
    document.getElementById('closeMsg').textContent = `Semester closed (${n} records deleted). Set the new semester name above, then import the new list.`;
  });
}

// ---------------- admin: rules self-test ----------------
async function adminSelfTest() {
  ctx.$app.innerHTML = nav('admin') + heading('Security Rules Self-test', 'Admin') + `<section class="card stack">
    <p class="small"><b>Build 17B.5 — expect 15 checks.</b> Creates two temporary test students (zztest000001/2) in a temporary class, tries allowed and forbidden actions against the live rules, then deletes the test data. Needs about 2 new accounts the first time.</p>
    <button class="btn primary" id="run">Run test</button></section><section class="card"><table class="src"><thead><tr><th>Check</th><th>Got</th><th></th></tr></thead><tbody id="out"></tbody></table></section>`;
  document.getElementById('run').addEventListener('click', async (e) => {
    e.target.disabled = true; const out = document.getElementById('out'); out.innerHTML = '';
    try {
      const res = await ctx.cloud.rulesSelfTest((r) => { out.insertAdjacentHTML('beforeend', `<tr><td>${esc(r.name)}</td><td class="small">${esc(r.got)}</td><td>${r.ok ? '<span class="chip done">PASS</span>' : '<span class="chip" style="background:var(--bad-soft);color:var(--bad)">FAIL</span>'}</td></tr>`); });
      out.insertAdjacentHTML('beforeend', `<tr><td colspan="3"><b>${res.filter((r) => r.ok).length} / ${res.length} passed</b></td></tr>`);
    } catch (err) { out.insertAdjacentHTML('beforeend', `<tr><td colspan="3" style="color:var(--bad)">Test could not run: ${esc(err.message)}</td></tr>`); }
    e.target.disabled = false;
  });
}
