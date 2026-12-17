// Pure parent-question logic (no DOM): which fields a student must answer, read-only bindings,
// route handling and the single Check Answer. Shared by the app and the Node tests.
import { checkField, validate } from './checker.js';

export const vkey = (uid, fid) => `${uid}|${fid}`;
export const routeKey = (uid) => `${uid}|__route`;

export function subLabel(uid) {
  const last = uid.split('::').pop();
  return last.replace(/^None$/, '');
}

// Resolve what a read-only field shows: the student's OWN value from the owner field (never the key).
export function readonlyValue(values, field) {
  if (!field.owner) return undefined;
  return values[vkey(field.owner.uid, field.owner.field_id)];
}

// Fields shown for one item, honouring the selected route when the item has a method selector.
export function itemFields(item, values) {
  const r = item.route;
  if (!r || r.kind !== 'method_select') return item.fields.map((f) => ({ uid: item.uid, f }));
  const sel = values[routeKey(item.uid)];
  if (!sel) return [];
  const byId = Object.fromEntries(item.fields.map((f) => [f.id, f]));
  if (sel === 'prospective') return r.prospective.fields.map((id) => ({ uid: item.uid, f: byId[id] })).filter((x) => x.f);
  const out = [];
  for (const id of r.retrospective.fields) {
    const ref = r.retrospective.readonly_refs[id];
    if (ref) { out.push({ uid: item.uid, f: { id, label: `${id} (from earlier answer)`, unit: byId[id]?.unit || '', type: 'numeric', role: 'shared_read_only', check: false, final: false, policy: 'READONLY', owner: { uid: ref.uid, field_id: ref.field_id } } }); continue; }
    const rf = r.retrospective.route_fields.find((x) => x.id === id);
    if (rf) { out.push({ uid: item.uid, f: rf }); continue; }
    if (id === r.shared_final && byId[id]) { out.push({ uid: item.uid, f: { ...byId[id], key: r.retrospective.keys[id], alternates: undefined } }); continue; }
    if (byId[id]) out.push({ uid: item.uid, f: byId[id] });
  }
  return out;
}

export function parentModel(mod, parent) {
  const items = parent.members.map((u) => mod.items[u]);
  return { parent, items, module: mod };
}

// All fields the student must answer for this parent (read-only and inactive-route fields excluded).
export function requiredFields(model, values) {
  const out = [];
  for (const it of model.items) for (const x of itemFields(it, values)) if (x.f.check) out.push(x);
  return out;
}

export function missingRoutes(model, values) {
  return model.items.filter((it) => it.route?.kind === 'method_select' && !values[routeKey(it.uid)]).map((it) => it.uid);
}

// Validation only: malformed or incomplete input never consumes the attempt.
export function validateParent(model, values) {
  const errors = {};
  for (const u of missingRoutes(model, values)) errors[routeKey(u)] = 'route';
  for (const { uid, f } of requiredFields(model, values)) {
    const v = validate(f, values[vkey(uid, f.id)]);
    if (!v.ok) errors[vkey(uid, f.id)] = v.reason;
  }
  return errors;
}

// The one Check Answer: compares each component independently with its stored key.
export function checkParent(model, values) {
  const errors = validateParent(model, values);
  if (Object.keys(errors).length) return { ok: false, errors };
  const results = {};
  for (const { uid, f } of requiredFields(model, values)) {
    const r = checkField(f, values[vkey(uid, f.id)]);
    results[vkey(uid, f.id)] = r.via ? { status: r.status, final: !!f.final, via: r.via } : { status: r.status, final: !!f.final };
  }
  return { ok: true, results };
}

export function summarize(results) {
  const s = { comp: 0, compCorrect: 0, fin: 0, finCorrect: 0, pending: 0 };
  for (const r of Object.values(results || {})) {
    if (r.status === 'pending_review') { s.pending++; continue; }
    s.comp++; if (r.status === 'correct') s.compCorrect++;
    if (r.final) { s.fin++; if (r.status === 'correct') s.finCorrect++; }
  }
  return s;
}

// Per-module accuracy counts from checked attempts: {module: {c: correct, n: evaluated}}.
// Theory awaiting review is not counted. Modules with nothing evaluated are left out (never zero).
export function moduleAccuracy(attempts) {
  const out = {};
  for (const [pid, a] of Object.entries(attempts || {})) {
    const s = summarize(a.results); if (!s.comp) continue;
    const m = pid.split('::')[0]; const o = (out[m] ||= { c: 0, n: 0 });
    o.c += s.compCorrect; o.n += s.comp;
  }
  return out;
}

// QMT634 badge logic (D17-06): completion %, not accuracy.
export const BADGES = ['Noob', 'Rookie', 'Beginner', 'Apprentice', 'Explorer', 'Achiever', 'Advanced', 'Elite', 'Master', 'Legend'];
export function badgeIndex(done, total) {
  if (!done) return -1;
  return Math.min(9, Math.floor((100 * done) / total / 10));
}
