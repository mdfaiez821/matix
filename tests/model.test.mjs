import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parentModel, requiredFields, checkParent, validateParent, vkey, routeKey, itemFields, readonlyValue, summarize, badgeIndex } from '../app/js/model.js';
import { qFromKey, exactDecimalString, toFixed } from '../app/js/checker.js';

const dir = new URL('../app/data/modules/', import.meta.url);
const modules = readdirSync(dir).map((f) => JSON.parse(readFileSync(new URL(f, dir))));

function answer(f) {
  const k = f.key;
  if (!k) return f.type === 'free_text_or_formula' || f.type === 'manual_review' ? 'my explanation' : undefined;
  if (k.v !== undefined) { const q = qFromKey(k.v); const s = exactDecimalString(q, 40) ?? toFixed(q, Math.min(k.dp_limit || 8, 8)); return f.type === 'integer' ? s.split('.')[0] : s; }
  if (k.date) { const [y, m, d] = k.date.split('-'); return `${d}/${m}/${y}`; }
  if (k.choice) return k.choice;
  if (k.duration) return { y: String(k.duration.y), m: String(k.duration.m) };
}
function fill(model, route) {
  const values = {};
  for (const it of model.items) if (it.route?.kind === 'method_select') values[routeKey(it.uid)] = route;
  for (const { uid, f } of requiredFields(model, values)) values[vkey(uid, f.id)] = answer(f);
  return values;
}

test('every parent: blank submission is rejected without consuming the attempt', () => {
  for (const m of modules) for (const p of m.parents) {
    const r = checkParent(parentModel(m, p), {});
    assert.equal(r.ok, false, p.id);
  }
});

test('every parent: answering with the stored keys marks every auto-checked component correct', () => {
  let parents = 0, finals = 0, comps = 0, pending = 0; const bad = [];
  for (const m of modules) for (const p of m.parents) {
    const model = parentModel(m, p);
    const routes = model.items.some((it) => it.route?.kind === 'method_select') ? ['prospective', 'retrospective'] : [null];
    for (const route of routes) {
      const values = fill(model, route);
      const r = checkParent(model, values);
      if (!r.ok) { bad.push(`${p.id}: ${JSON.stringify(r.errors)}`); continue; }
      for (const [k, v] of Object.entries(r.results)) if (v.status !== 'correct' && v.status !== 'pending_review') bad.push(`${p.id} ${k} ${v.status}`);
      if (route !== 'retrospective') { parents++; const s = summarize(r.results); finals += s.fin; comps += s.comp; pending += s.pending; }
    }
  }
  console.log({ parents, finals, comps, pending });
  assert.deepEqual(bad.slice(0, 20), []);
  assert.equal(parents, 471);
});

test('one wrong component does not change any other component (independent checking, no ECF)', () => {
  const m = modules.find((x) => x.id === 'C1');
  const p = m.parents.find((x) => x.members.includes('C1::MAT112_3.pdf::A::1'));
  const model = parentModel(m, p);
  const values = fill(model, null);
  values[vkey('C1::MAT112_3.pdf::A::1', 'r')] = '0.07'; // wrong rate
  const r = checkParent(model, values);
  assert.equal(r.results[vkey('C1::MAT112_3.pdf::A::1', 'r')].status, 'incorrect');
  assert.equal(r.results[vkey('C1::MAT112_3.pdf::A::1', 'I')].status, 'correct'); // final judged on its own key only
});

test('read-only shared fields show the student own owner value and are never scored', () => {
  let n = 0;
  for (const m of modules) for (const p of m.parents) {
    const model = parentModel(m, p);
    for (const it of model.items) for (const { f } of itemFields(it, {})) if (f.role === 'shared_read_only') {
      n++;
      assert.equal(f.check, false);
      const vals = { [vkey(f.owner.uid, f.owner.field_id)]: '123.45' };
      assert.equal(readonlyValue(vals, f), '123.45');
    }
  }
  assert.equal(n > 400, true);
});

test('Rabiatul: method selector unscored, route-only fields, settlement checked once', () => {
  const m = modules.find((x) => x.id === 'ASSESSMENT2');
  const p = m.parents.find((x) => x.members.includes('ASSESSMENT2::NOV2025_SET2::CS2(b)(iii)'));
  const model = parentModel(m, p);
  assert.equal(validateParent(model, {})[routeKey('ASSESSMENT2::NOV2025_SET2::CS2(b)(iii)')], 'route');
  const pro = requiredFields(model, { [routeKey('ASSESSMENT2::NOV2025_SET2::CS2(b)(iii)')]: 'prospective' }).filter((x) => x.uid.endsWith('(iii)')).map((x) => x.f.id);
  const ret = requiredFields(model, { [routeKey('ASSESSMENT2::NOV2025_SET2::CS2(b)(iii)')]: 'retrospective' }).filter((x) => x.uid.endsWith('(iii)')).map((x) => x.f.id);
  assert.deepEqual(pro, ['formula_choice', 'n', 'B']);
  assert.deepEqual(ret, ['n_paid', 'B']);
});

test('badge follows QMT634 completion bands', () => {
  assert.equal(badgeIndex(0, 471), -1);
  assert.equal(badgeIndex(1, 471), 0);
  assert.equal(badgeIndex(48, 471), 1);   // 10.19%
  assert.equal(badgeIndex(471, 471), 9);
});

test('locked layouts and schedules show every answer box of their parent', () => {
  const miss = [];
  for (const m of modules) for (const p of m.parents) {
    if (p.layout) {
      const shown = new Set(p.layout.order.map((o) => vkey(o.uid, o.fid)));
      for (const { uid, f } of requiredFields(parentModel(m, p), {})) if (!shown.has(vkey(uid, f.id))) miss.push(`${p.id}: ${uid}/${f.id}`);
    }
    for (const s of p.schedule || []) {
      const ids = new Set(m.items[s.source_uid].fields.map((f) => f.id));
      for (const r of s.rows) for (const fid of r.field_ids) if (!ids.has(fid)) miss.push(`${p.id}: schedule ${fid}`);
    }
  }
  assert.deepEqual(miss, []);
});
