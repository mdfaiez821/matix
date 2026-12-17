export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const BADGE_COLORS = ['#87909b', '#82995e', '#399a78', '#329bba', '#477bcd', '#8860c6', '#bd569b', '#d87537', '#bb9036', '#d4af37'];
export function medal(i, size = '') {
  return `<div class="medal ${i < 0 ? 'locked' : ''} ${size}" style="--medal:${BADGE_COLORS[Math.max(i, 0)]}" aria-hidden="true">${i < 0 ? '—' : i + 1}</div>`;
}
export function modal(html) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    root.innerHTML = `<div class="modal-back"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
    const done = (v) => { const vals = {}; root.querySelectorAll('[name]').forEach((i) => { vals[i.name] = i.value; }); root.innerHTML = ''; resolve(v === undefined ? null : { r: v, vals }); };
    root.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', () => done(b.dataset.r)));
    (root.querySelector('input,textarea') || root.querySelector('[data-r="ok"]'))?.focus();
  });
}
export function download(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
export function csv(rows) {
  const q = (v) => { const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '\ufeff' + rows.map((r) => r.map(q).join(',')).join('\r\n');
}
export const pct = (x, n) => (n ? `${Math.round((100 * x) / n)}%` : '—');

// Small status toast; errors stay until tapped.
export function toast(msg, kind = 'ok') {
  let root = document.getElementById('toasts');
  if (!root) { root = document.createElement('div'); root.id = 'toasts'; root.setAttribute('role', 'status'); root.setAttribute('aria-live', 'polite'); document.body.appendChild(root); }
  const el = document.createElement('div'); el.className = `toast ${kind}`; el.textContent = msg;
  el.addEventListener('click', () => el.remove()); root.appendChild(el);
  if (kind !== 'err') setTimeout(() => el.remove(), 3500);
}
// Run a button action with a busy state, a success message and a visible error.
export async function act(btn, fn, okMsg) {
  const label = btn?.textContent; if (btn) { btn.disabled = true; btn.textContent = 'Working…'; }
  const slow = setTimeout(() => toast('Still waiting for the server… check your internet connection (it will finish when the connection returns).', 'err'), 15000);
  try { const r = await fn(); clearTimeout(slow); if (okMsg) toast(okMsg, 'ok'); return r; }
  catch (e) { clearTimeout(slow); console.error(e); toast(`Not done: ${e?.code ? e.code + ' — ' : ''}${e?.message || e}`, 'err'); return undefined; }
  finally { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
}
window.addEventListener('unhandledrejection', (e) => { const m = e.reason?.message || String(e.reason); if (!/sync/i.test(m)) toast(`Error: ${m}`, 'err'); });

// App chrome (sidebar, top bar, mobile bottom nav) in the original MAT112 portal style.
export function setChrome({ guest = false, title = '', sub = '', nav = [], active = '', foot = '', actions = '' } = {}) {
  document.body.className = guest ? 'guest' : '';
  if (guest) return;
  const link = (h, l, ic, mobile) => `<a href="#${h}" class="${active === h ? 'active' : ''}">${mobile ? `<span aria-hidden="true">${ic || '•'}</span>` : ''}${esc(l)}</a>`;
  document.getElementById('sidenav').innerHTML = nav.map(([h, l]) => link(h, l)).join('');
  document.getElementById('mobilenav').innerHTML = nav.map(([h, l, ic, short]) => link(h, short || l, ic, true)).join('');
  document.getElementById('sidefoot').textContent = foot;
  document.getElementById('topbar').innerHTML = `<div><strong>${esc(title)}</strong><br><small>${esc(sub)}</small></div>
    <div class="controls"><span id="net" class="net" role="status" aria-live="polite"></span>${actions}</div>`;
}
