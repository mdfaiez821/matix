// Shared visuals: module grouping (learning path), accuracy colours and the two radars.
// Accuracy = components correct when checked ÷ components checked (theory awaiting review excluded).
// A module with nothing checked has NO value: it is shown as "—" and never plotted as zero.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const kindOf = (id) => (id.startsWith('C') ? 'c' : id.startsWith('FINAL') ? 'f' : 'a');
export const shortLabel = (id) => (id.startsWith('C') ? `Ch ${id.slice(1)}` : id.startsWith('FINAL') ? 'Final' : `A${id.slice(-1)}`);
export const longLabel = (id) => (id.startsWith('C') ? `Chapter ${id.slice(1)}` : id.startsWith('FINAL') ? 'Final Exam' : `Assessment ${id.slice(-1)}`);

// Splits the manifest order (C1 C2 A1 C3 C4 A2 C5 C6 C7 A3 C8 FINAL) into parts that end with an assessment.
export function groupParts(modules) {
  const parts = []; let cur = { chapters: [], end: null };
  for (const m of modules) {
    if (kindOf(m.id) === 'c') cur.chapters.push(m);
    else { cur.end = m; parts.push(cur); cur = { chapters: [], end: null }; }
  }
  if (cur.chapters.length) parts.push(cur);
  return parts.map((p, i) => {
    const nums = p.chapters.map((c) => c.id.slice(1));
    const range = nums.length > 1 ? `Chapters ${nums[0]}–${nums[nums.length - 1]}` : nums.length ? `Chapter ${nums[0]}` : '';
    const label = `Part ${i + 1} · ${range}${p.end && kindOf(p.end.id) === 'f' ? ' & final preparation' : ''}`;
    return { ...p, label, covers: p.end && kindOf(p.end.id) === 'f' ? ['Ch 1–8', 'All topics'] : p.chapters.map((c) => shortLabel(c.id)) };
  });
}

export const accPct = (a) => (a && a.n ? Math.round((100 * a.c) / a.n) : null);
export const bandColor = (v) => (v == null ? '#eef2f7' : v >= 85 ? '#0d7a55' : v >= 70 ? '#2f5bd3' : v >= 50 ? '#c27a0e' : '#b4232f');

let gid = 0;
// ids: module ids for the axes; me / avg: {id: percent|null}. amber = assessment style.
export function radarSvg(ids, me, avg = null, amber = false) {
  const n = ids.length, W = 460, C = 230, R = n === 4 ? 122 : 132;
  const P = (k, v) => { const a = -Math.PI / 2 + (k * 2 * Math.PI) / n; return [C + (R * v / 100) * Math.cos(a), C + (R * v / 100) * Math.sin(a)]; };
  const accent = amber ? '#c27a0e' : '#2f5bd3', grid = amber ? '#f0dfbf' : '#e1e7ef', id = `rg${++gid}`;
  const shape = (vals, col, dash, fill) => {
    const pts = vals.map((v, k) => (v == null ? null : P(k, v))).filter(Boolean);
    if (pts.length < 2) return '';
    const d = pts.map((p) => p.map((x) => x.toFixed(1)).join(',')).join(' ');
    const st = `stroke="${col}" stroke-width="${dash ? 2 : 3}" ${dash ? 'stroke-dasharray="6 5"' : ''} stroke-linejoin="round"`;
    return pts.length > 2 ? `<polygon points="${d}" fill="${fill ? `url(#${id})` : 'none'}" ${st}/>` : `<polyline points="${d}" fill="none" ${st}/>`;
  };
  const mv = ids.map((x) => me[x] ?? null);
  const ring = (v) => ids.map((_, k) => P(k, v).map((x) => x.toFixed(1)).join(',')).join(' ');
  return `<svg class="radar" viewBox="0 0 ${W} ${W}" role="img" aria-label="Accuracy radar: ${ids.map((x, k) => `${shortLabel(x)} ${mv[k] ?? 'not started'}`).join(', ')}">
  <defs><radialGradient id="${id}"><stop offset="0" stop-color="${accent}" stop-opacity=".10"/><stop offset="1" stop-color="${accent}" stop-opacity=".38"/></radialGradient></defs>
  ${[25, 50, 75, 100].map((v) => `<polygon points="${ring(v)}" fill="${v === 100 ? (amber ? '#fffaf1' : '#f6f8fc') : 'none'}" stroke="${grid}" ${v < 100 ? 'stroke-dasharray="3 5"' : ''}/>`).join('')}
  ${ids.map((_, k) => { const [x, y] = P(k, 100); return `<line x1="${C}" y1="${C}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${grid}"/>`; }).join('')}
  ${[50, 100].map((v) => `<text x="${C + 5}" y="${C - (R * v) / 100 - 4}" font-size="10" fill="#9aabbe">${v}%</text>`).join('')}
  ${avg ? shape(ids.map((x) => avg[x] ?? null), '#8a9bb0', true, false) : ''}
  ${shape(mv, accent, false, true)}
  ${mv.map((v, k) => { if (v == null) return ''; const [x, y] = P(k, v); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6" fill="#fff" stroke="${accent}" stroke-width="3"/>`; }).join('')}
  ${ids.map((x, k) => { const [lx, ly] = P(k, n === 4 ? 146 : 128), v = mv[k], on = v != null;
    return `<g transform="translate(${lx.toFixed(1)},${ly.toFixed(1)})"><rect x="-42" y="-20" width="84" height="40" rx="11" fill="${on ? '#fff' : '#f1f4f8'}" stroke="${on ? (amber ? '#efcf96' : '#d5deea') : '#e6ebf2'}"/>
    <text y="-3" text-anchor="middle" font-size="13.5" font-weight="700" fill="${on ? '#14263b' : '#9aabbe'}">${esc(shortLabel(x))}</text>
    <text y="14" text-anchor="middle" font-size="13.5" font-weight="800" fill="${on ? accent : '#b3c0cf'}">${on ? v + '%' : '—'}</text></g>`; }).join('')}</svg>`;
}

const avgOf = (ids, v) => { const a = ids.map((x) => v[x]).filter((x) => x != null); return a.length ? `${Math.round(a.reduce((p, q) => p + q, 0) / a.length)}%` : '—'; };
// The two radars side by side: chapters 1–8, and assessments 1–3 + final.
export function twoRadars(modules, me, avg = null, who = 'Me') {
  const ch = modules.filter((m) => kindOf(m.id) === 'c').map((m) => m.id);
  const as = modules.filter((m) => kindOf(m.id) !== 'c').map((m) => m.id);
  const has = (ids) => ids.filter((x) => me[x] != null).length;
  return `<div class="rad2">
  <div class="card rc"><div class="eyebrow">Chapters 1–8</div><h3>Chapter performance</h3>${radarSvg(ch, me, avg)}
    <div class="chips"><div class="chip2"><b>${avgOf(ch, me)}</b>average accuracy</div><div class="chip2"><b>${has(ch)} / ${ch.length}</b>chapters with results</div></div></div>
  <div class="card rc am"><div class="eyebrow">Assessments &amp; Final</div><h3>Assessment 1–3 · Final Exam Exercise</h3>${radarSvg(as, me, avg, true)}
    <div class="chips"><div class="chip2"><b>${avgOf(as, me)}</b>average accuracy</div><div class="chip2"><b>${has(as)} / ${as.length}</b>with results</div></div></div></div>
  <div class="legend"><span><i style="background:#2f5bd3"></i>${esc(who)} · chapters</span><span><i style="background:#c27a0e"></i>${esc(who)} · assessments</span>${avg ? '<span><i style="background:#8a9bb0"></i>Class average (dashed)</span>' : ''}<span>“—” = not started (not counted as zero)</span></div>`;
}

// Bars by module with an optional class-average tick.
export function accuracyBars(modules, me, avg = null) {
  return `<div class="abars">${modules.map((m) => { const k = kindOf(m.id), v = me[m.id], a = avg ? avg[m.id] : null;
    return `<div class="abar ${k}"><b>${esc(longLabel(m.id))}</b><div class="t"><i style="width:${v ?? 0}%;background:${bandColor(v)}"></i>${a != null ? `<em style="left:${a}%"></em>` : ''}</div>
    <span class="v">${v == null ? 'not started' : `${v}%`}${a != null ? ` · avg ${a}%` : ''}</span></div>`; }).join('')}</div>`;
}
