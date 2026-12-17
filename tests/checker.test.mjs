// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { checkField, validate, parseDate, toFixed, exactDecimalString, qFromKey, Q } from '../app/js/checker.js';

const st = (f, v) => checkField(f, v).status;

test('input grammar: numbers only (D17-03)', () => {
  const f = { type: 'numeric', policy: 'EXACT_NUMERIC', key: { v: '15500' } };
  assert.equal(st(f, '15500'), 'correct');
  assert.equal(st(f, '15500.00'), 'correct');      // exact value, trailing zeros ok
  assert.equal(st(f, ' 15500 '), 'correct');
  for (const bad of ['15,500', 'RM15500', '1.55e4', '15500/1', '15 500', '', '  ', '.', '-']) assert.equal(st(f, bad), 'invalid', bad);
  assert.equal(st(f, '15501'), 'incorrect');
});

test('EXACT_NUMERIC never rounds', () => {
  const f = { type: 'numeric', policy: 'EXACT_NUMERIC', key: { v: '13/200' } }; // 0.065
  assert.equal(st(f, '0.065'), 'correct');
  assert.equal(st(f, '.065'), 'correct');
  assert.equal(st(f, '0.0650'), 'correct');
  assert.equal(st(f, '0.07'), 'incorrect');
  assert.equal(st(f, '6.5'), 'incorrect');   // no automatic % conversion
});

test('MIN_DP final 2DP: round half away from zero or truncate, no tolerance', () => {
  const f = { type: 'numeric', policy: 'MIN_DP', min_dp: 2, key: { v: '98735/366' } }; // 269.76775956...
  for (const ok of ['269.77', '269.76', '269.768', '269.767', '269.7678', '269.7677', '269.770', '269.7700']) assert.equal(st(f, ok), 'correct', ok);
  for (const no of ['269.8', '270', '269.78', '269.75', '269.769', '269.7679', '269.766']) assert.equal(st(f, no), 'incorrect', no);
});

test('MIN_DP 4DP intermediate', () => {
  const f = { type: 'numeric', policy: 'MIN_DP', min_dp: 4, key: { v: '49/183' } }; // 0.267759562...
  for (const ok of ['0.2678', '0.2677', '0.26776', '0.26775', '0.267760']) assert.equal(st(f, ok), 'correct', ok);
  for (const no of ['0.268', '0.27', '0.2679', '0.26777']) assert.equal(st(f, no), 'incorrect', no);
  const g = { type: 'numeric', policy: 'MIN_DP', min_dp: 4, key: { v: '3/50' } };    // exact 0.06
  assert.equal(st(g, '0.06'), 'correct');
});

test('rounding tie is half away from zero; negative truncation toward zero', () => {
  const f = { type: 'numeric', policy: 'MIN_DP', min_dp: 2, key: { v: '125/8' } }; // 15.625
  assert.equal(st(f, '15.63'), 'correct');
  assert.equal(st(f, '15.62'), 'correct');
  const n = { type: 'numeric', policy: 'MIN_DP', min_dp: 2, key: { v: '-125/8' } };
  assert.equal(st(n, '-15.63'), 'correct');
  assert.equal(st(n, '-15.62'), 'correct');
  assert.equal(st(n, '-15.64'), 'incorrect');
  assert.equal(toFixed(Q(-5n, 2n), 0), '-3');
});

test('approximate stored key compares only within supported precision', () => {
  const f = { type: 'numeric', policy: 'MIN_DP', min_dp: 2, key: { v: '750000000000000000000000000000000000000000001/100000000000000000000000000000000000000000', approx: true, dp_limit: 39 } };
  assert.equal(st(f, '7500'), 'incorrect');      // 0 dp typed: below 2 DP minimum
  assert.equal(st(f, '7500.00'), 'correct');
  assert.equal(st(f, '7500.0000'), 'correct');
});

test('documented precision alternates only for the target field', () => {
  const f = { type: 'numeric', policy: 'MIN_DP', min_dp: 2, key: { v: '231220/111' }, alternates: [{ v: '1926821/925', printed_dp: null, ref: 'X' }] };
  assert.equal(st(f, '2083.06'), 'correct');   // primary
  assert.equal(st(f, '2083.05'), 'correct');   // documented path
  assert.equal(st(f, '2083.04'), 'correct');   // documented path truncated
  assert.equal(st(f, '2083.03'), 'incorrect');
  const p = { type: 'numeric', policy: 'MIN_DP', min_dp: 2, key: { v: '1/3' }, alternates: [{ v: '1234/100', printed_dp: 2, ref: 'Y' }] };
  assert.equal(st(p, '12.34'), 'correct');
  assert.equal(st(p, '12.340'), 'correct');
  assert.equal(st(p, '12.341'), 'incorrect');  // printed-only alternate: no extra digits invented
});

test('integer, date, choice, duration', () => {
  const i = { type: 'integer', policy: 'EXACT_INTEGER', key: { v: '98' } };
  assert.equal(st(i, '98'), 'correct'); assert.equal(st(i, '98.0'), 'invalid'); assert.equal(st(i, '97'), 'incorrect');
  const d = { type: 'date', policy: 'EXACT_DATE', key: { date: '2024-03-24' } };
  for (const ok of ['24/03/2024', '24/3/2024', '24-03-2024', '24-3-2024']) assert.equal(st(d, ok), 'correct', ok);
  assert.equal(st(d, '25/03/2024'), 'incorrect');
  assert.equal(st(d, '30/02/2024'), 'invalid');
  assert.equal(parseDate('29/02/2024'), '2024-02-29');
  assert.equal(parseDate('29/02/2023'), null);
  assert.equal(parseDate('29/02/1900'), null);
  assert.equal(parseDate('29/02/2000'), '2000-02-29');
  const c = { type: 'choice', policy: 'EXACT_CHOICE', options: [{ id: 'A' }, { id: 'S' }], key: { choice: 'S' } };
  assert.equal(st(c, 'S'), 'correct'); assert.equal(st(c, 'A'), 'incorrect'); assert.equal(st(c, 's'), 'invalid');
  const du = { type: 'duration_exact', policy: 'EXACT_DURATION', key: { duration: { y: 4, m: 5 } } };
  assert.equal(st(du, { y: '4', m: '5' }), 'correct'); assert.equal(st(du, { y: '4', m: '6' }), 'incorrect'); assert.equal(st(du, { y: '4', m: '' }), 'invalid');
});

test('theory and manual reason go to lecturer review, never auto-graded', () => {
  assert.equal(st({ type: 'free_text_or_formula', policy: 'THEORY_REVIEW' }, 'Interest on interest'), 'pending_review');
  assert.equal(st({ type: 'manual_review', policy: 'MANUAL_REVIEW' }, 'Higher interest'), 'pending_review');
  assert.equal(validate({ type: 'free_text_or_formula' }, '').ok, false);
});

// ---------- full-bundle fixtures: every compiled key ----------
const dir = new URL('../app/data/modules/', import.meta.url);
const modules = readdirSync(dir).map((f) => JSON.parse(readFileSync(new URL(f, dir))));
const fields = [];
for (const m of modules) for (const it of Object.values(m.items)) for (const f of it.fields) fields.push({ uid: it.uid, f });
const typedKey = (q, f) => {
  const ex = exactDecimalString(q, 40);
  if (ex !== null) return ex;
  return toFixed(q, Math.min(f.key.dp_limit || 10, 10));
};

test('every EXACT numeric key is typeable as a finite decimal', () => {
  const bad = fields.filter(({ f }) => ['EXACT_NUMERIC', 'EXACT_INTEGER'].includes(f.policy) && f.check && exactDecimalString(qFromKey(f.key.v), 40) === null && !f.key.approx);
  assert.deepEqual(bad.map((x) => `${x.uid}/${x.f.id}`), []);
});

test('fixture: stored key accepted, perturbed value rejected, for all checked fields', () => {
  let n = 0; const fails = [];
  for (const { uid, f } of fields) {
    if (!f.check || f.policy === 'THEORY_REVIEW' || f.policy === 'MANUAL_REVIEW') continue;
    const k = f.key; let good, bads = [];
    if (k.v !== undefined) {
      const q = qFromKey(k.v);
      if (f.policy === 'MIN_DP') {
        const d = f.min_dp;
        good = [toFixed(q, d), toFixed(q, d + 2), typedKey(q, f)];
        const step = Q(2n, 10n ** BigInt(d));
        bads = [toFixed(Q(q.n * step.d + step.n * q.d, q.d * step.d), d)];
        if (exactDecimalString(q, d) === null) bads.push(toFixed(q, Math.max(d - 1, 0)));
      } else {
        good = [typedKey(q, f)];
        bads = [toFixed(Q(q.n + q.d, q.d), exactDecimalString(q, 40)?.split('.')[1]?.length || 0)];
      }
      if (f.type === 'integer') { good = good.map((g) => g.split('.')[0]); bads = bads.map((b) => b.split('.')[0]); }
    } else if (k.date) {
      const [y, mo, d] = k.date.split('-'); good = [`${d}/${mo}/${y}`, `${+d}/${+mo}/${y}`, `${d}-${mo}-${y}`];
      const dt = new Date(Date.UTC(+y, +mo - 1, +d + 1)); bads = [`${dt.getUTCDate()}/${dt.getUTCMonth() + 1}/${dt.getUTCFullYear()}`];
    } else if (k.choice) { good = [k.choice]; bads = f.options.filter((o) => o.id !== k.choice).map((o) => o.id); }
    else if (k.duration) { good = [{ y: String(k.duration.y), m: String(k.duration.m) }]; bads = [{ y: String(k.duration.y), m: String((k.duration.m + 1) % 12) }]; }
    for (const g of good) { n++; const s = st(f, g); if (s !== 'correct') fails.push(`${uid}/${f.id} expected correct for ${JSON.stringify(g)} got ${s}`); }
    const altTyped = new Set((f.alternates || []).flatMap((a) => { const aq = qFromKey(a.v); return [toFixed(aq, f.min_dp || 2), exactDecimalString(aq, 10)]; }));
    bads = bads.filter((b) => !altTyped.has(b)); // a perturbation that lands on a documented alternate is legitimately correct
    for (const b of bads) { n++; const s = st(f, b); if (s !== 'incorrect') fails.push(`${uid}/${f.id} expected incorrect for ${JSON.stringify(b)} got ${s}`); }
    for (const a of f.alternates || []) {
      n++; const aq = qFromKey(a.v);
      const t = a.printed_dp != null ? exactDecimalString(aq, 10) : toFixed(aq, f.min_dp);
      if (st(f, t) !== 'correct') fails.push(`${uid}/${f.id} alternate ${a.ref} ${t} not accepted`);
    }
  }
  console.log(`fixture assertions: ${n}`);
  assert.deepEqual(fails.slice(0, 30), []);
});

test('baseline counts in bundle', () => {
  const finals = fields.filter(({ f }) => f.final);
  assert.equal(fields.length, 4223);
  assert.equal(finals.length, 875);
  assert.equal(fields.filter(({ f }) => f.check).length, 3735);
});
